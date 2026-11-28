/* Shared geometry-import path (ADR 0010 inline import). Extracted from the
 * DesignTree `handleImportGeometry` closure (P4.1) so the New Nest modal can add
 * a part inline WITHOUT reimplementing the STEP / STL / SVG / DXF branches. The
 * behaviour is byte-identical to the original DesignTree handler; it is now a
 * single function both call sites share.
 *
 * Side effects (unchanged from the original): pushes the geometry to the
 * viewport via the global __cncViewport handle, caches the payload, and calls
 * the store's addGeometry / importBrepGeometry. Not pure — UI-side glue.
 */

import type { ImportedGeometry } from '../../types'
import { importSVG } from './svgImporter'
import { importDXF } from './dxfImporter'
import { assertDxfSizeWithinLimit } from './dxfLimits'
import { importIGES } from './igesImporter'
import { objToBinaryStl } from './objImporter'
import { stlUnreadableReason } from './stlReadable'
import type { DxfImport2DResult, DxfImportReport } from './dxfImporter'
import type { JoinReport } from '../geometry/path2d'
import { assignStableLoopIds } from '../geometry/loopId'
import { cacheSTL } from '../stlCache'
import { cache2DGeometry } from '../geometry2dCache'
import { originalFileFromBytes } from './originalFile'
import { readStepExporterUp, type StepExporterUp } from './stepAttributes'
import { decideStandUp, flatAreaBuckets, standUpPose, type StandUpDecision } from './standUpOffer'
import { isModelOriginGeometry } from '../cam/modelOrigin'
// WO UI-11B IMPORT lane: this module has no store deps injected (only the two
// narrow ones below), and BOTH call sites (DesignTree, NestModal) already sit
// behind the store, so importing it directly here (no store->this cycle
// exists — verified) is the minimal way to land import success/failure +
// cache-path warning events at every caller without widening ImportGeometryDeps.
import { useCamStore } from '../../store'
// WO-3360: the stand-up console lines live in the operator-message catalog;
// operatorText is the same reader lib/machine and lib/post use, with this
// catalog's English as the fallback before the i18n boot has run.
import { operatorText } from '../../i18n/locales/en/console-and-operator-messages'
import { textFor } from '../../i18n'

const igesText = textFor('iges-import.wo3400')
const hostileText = textFor('hostile-input.p11-1')

/** Store actions the import path needs (subset of the Zustand store). */
export interface ImportGeometryDeps {
  importBrepGeometry: (file: File) => void | Promise<void>
  addGeometry: (geo: ImportedGeometry) => void
}

/** WO-1904: import choices the caller may pass through. Today only the DXF
 *  drawing-origin choice; STEP/STL/SVG ignore it. Absent/false is the default
 *  re-centring, byte-identical to main. */
export interface ImportGeometryOptions {
  keepOrigin?: boolean
}

type Vec3 = { x: number; y: number; z: number }

type VpAdd = {
  collectWorldPositions?: (id: string) => Float32Array | null
  setPartTransform?: (id: string, position: Vec3, rotation: Vec3) => void
  addSTL?: (
    b: ArrayBuffer, id: string, n: string,
  ) => Promise<
    { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } } | void
  >
  add2DGeometry?: (
    id: string,
    loops: ImportedGeometry['loops'],
    layers: ImportedGeometry['layers2d'],
    pos: { x: number; y: number; z: number },
    rot: { x: number; y: number; z: number },
  ) => void
}

/**
 * WO-1840: one line for the import console event naming what joinSegments
 * closed/left open and which entity types the DXF parser dropped - never
 * silent, even on a clean file. Kept here (not in dxfImporter.ts) so this
 * console-message concern stays with the console writer, not the parser.
 */
export function formatDxfImportReport(report: DxfImportReport): string {
  const parts: string[] = []
  if (report.gapsClosed > 0) {
    const largest = Number(report.largestGapMM.toFixed(3))
    // A-30: a largest gap that rounds to 0 read as '(largest 0mm)'. Say what it was.
    parts.push(largest === 0
      ? `${report.gapsClosed} tiny gap${report.gapsClosed === 1 ? '' : 's'} closed (all under 0.001 mm)`
      : `${report.gapsClosed} gap${report.gapsClosed === 1 ? '' : 's'} closed (largest ${largest}mm)`)
  }
  if (report.openChains > 0) {
    parts.push(`${report.openChains} chain${report.openChains === 1 ? '' : 's'} left open`)
  }
  if (report.skipped.length > 0) {
    parts.push(`${report.skipped.map(s => `${s.type} x${s.count}`).join(', ')} not imported`)
  }
  // WO-1900: only the non-default origin is news - a re-centred import is
  // today's silence, so its console line stays byte-identical.
  if (report.origin === 'drawing') {
    parts.push('drawing origin kept')
  }
  return parts.length > 0 ? parts.join(', ') : 'no gaps closed, nothing skipped'
}

/**
 * WO-3276: the SVG counterpart. An SVG import was silent about joining; now it
 * says what it closed, and stays silent on a file where nothing needed joining
 * (that console line is unchanged). Returns '' when there is nothing to say.
 */
export function formatSvgImportReport(report: JoinReport | undefined): string {
  if (!report) return ''
  const parts: string[] = []
  if (report.gapsClosed > 0) {
    const largest = Number(report.largestGapMM.toFixed(3))
    // A-30: a largest gap that rounds to 0 read as '(largest 0mm)'. Say what it was.
    parts.push(largest === 0
      ? `${report.gapsClosed} tiny gap${report.gapsClosed === 1 ? '' : 's'} closed (all under 0.001 mm)`
      : `${report.gapsClosed} gap${report.gapsClosed === 1 ? '' : 's'} closed (largest ${largest}mm)`)
  }
  const tJunctions = report.tJunctionsSplit ?? 0
  if (tJunctions > 0) {
    parts.push(`${tJunctions} place${tJunctions === 1 ? '' : 's'} where a line ends on another line joined`)
  }
  const faces = report.facesClosed ?? 0
  if (faces > 0) {
    parts.push(`${faces} closed shape${faces === 1 ? '' : 's'} found`)
  }
  if (parts.length > 0 && report.openChains > 0) {
    parts.push(`${report.openChains} chain${report.openChains === 1 ? '' : 's'} left open`)
  }
  return parts.join(', ')
}

/**
 * Import a single geometry file (STEP/STP, IGS/IGES, STL, SVG, DXF) into the project.
 * STEP routes through the model worker pipeline (importBrepGeometry); STL/SVG/DXF
 * read the file, build an ImportedGeometry, push it to the viewport, cache it, and
 * call addGeometry. Mirrors the original DesignTree.handleImportGeometry exactly.
 */
export async function importGeometryFile(
  file: File,
  deps: ImportGeometryDeps,
  options: ImportGeometryOptions = {},
): Promise<void> {
  const ext = file.name.split('.').pop()?.toLowerCase()

  // P11-6 (WO-3513): LienCAM cannot read .dwg files. Refuse with a plain
  // message and import nothing, instead of falling through to curves_2d.
  if (ext === 'dwg') {
    useCamStore.getState().addConsoleEvent({
      severity: 'error', source: 'import',
      message: operatorText('dwgUnsupported', { name: file.name }),
    })
    return
  }

  // STEP -> model worker pipeline (ADR 0018). Its own error surfacing
  // (setBrepImportError) is a separate, already-wired path — untouched here.
  if (ext === 'step' || ext === 'stp') {
    // WO-3348: the header says which way up the exporting program draws. Read
    // before the import (readStep transfers its own copy of the bytes).
    const exporter = readStepExporterUp(await file.arrayBuffer())
    const existingIds = new Set(useCamStore.getState().project.geometry.map(geo => geo.id))
    await deps.importBrepGeometry(file)
    const added = useCamStore.getState().project.geometry
      .filter(geo => !existingIds.has(geo.id) && geo.filename === file.name)
    // A-29: a good STEP import says so, like every other format (a failure keeps its own path).
    if (added.length > 0) {
      useCamStore.getState().addConsoleEvent({
        severity: 'success', source: 'import',
        message: igesText(added.length === 1 ? 'stepImportedOne' : 'stepImportedMany', { name: file.name.replace(/\.[^.]+$/, ''), count: added.length }),
      })
    }
    for (const geo of added) offerStandUp(geo.id, exporter)
    return
  }

  // WO-1824: IGES -> the SAME B-rep pipeline, one step further back. The kernel
  // reads the .igs/.iges (patches/occt-wasm-3.6.1-iges-import.patch binds
  // IGESControl_Reader) and re-emits what it read as STEP, which then goes
  // through importBrepGeometry unchanged. That is deliberate and is NOT a
  // "silent STEP retry guess": nothing re-parses the original bytes as STEP, and
  // a file the IGES reader cannot read is refused by name below rather than
  // being handed to the STEP reader to fail differently. Routing it through the
  // one B-rep path is what gives an IGES part the same tessellation, offline
  // cache, naming, seating and downstream CAM behaviour a STEP part has.
  if (ext === 'igs' || ext === 'iges') {
    const importId = crypto.randomUUID()
    const sourceBytes = await file.arrayBuffer()
    // The kernel may transfer the buffer; preserve the picked source first.
    const originalFile = originalFileFromBytes(file, sourceBytes)
    let result: Awaited<ReturnType<typeof importIGES>>
    try {
      result = await importIGES(sourceBytes, importId)
    } catch (err) {
      // WO-3400 (A-09): a damaged file is reported in one sentence and the
      // import is over - nothing is rethrown, because both pickers (DesignTree,
      // NestModal) await this without a catch and a rejection there is an
      // unhandled page error. Matched by name, not instanceof: the importer
      // module is replaced wholesale in the dispatch tests.
      if (err instanceof Error && err.name === 'IgesUnreadableError') {
        useCamStore.getState().addConsoleEvent({
          severity: 'error', source: 'import',
          message: igesText('importFailed', { name: file.name, reason: err.message }),
        })
        return
      }
      useCamStore.getState().addConsoleEvent({
        severity: 'error', source: 'import',
        message: operatorText('importUnreadable', { name: file.name, reason: err instanceof Error ? err.message : String(err) }),
      })
      throw markReported(err)
    }
    // The File keeps its own name (the operator's file is what it is); only its
    // BYTES are the kernel's STEP re-emission, which is what readStep consumes.
    const existingIds = new Set(useCamStore.getState().project.geometry.map(geo => geo.id))
    await deps.importBrepGeometry(
      new File([result.stepBytes], file.name, { type: 'application/octet-stream' }),
    )
    // importBrepGeometry owns row creation and returns no id. Attach the source
    // only to this import's new rows, keeping the STEP cache for display/CAM.
    useCamStore.setState(state => ({
      project: { ...state.project, geometry: state.project.geometry.map(geo =>
        !existingIds.has(geo.id) && geo.filename === file.name && geo.format === 'step'
          ? { ...geo, originalFile } : geo,
      ) },
    }))
    // Say what the file actually held. A surface-only or wireframe IGES is
    // imported, never refused (LIENCAM.md rule 11) -- but it is LABELLED, so the
    // operator is never shown surfaces presented as a solid.
    useCamStore.getState().addConsoleEvent({
      severity: result.content.solids > 0 ? 'success' : 'warning', source: 'import',
      message: `Imported "${file.name.replace(/\.[^.]+$/, '')}" (IGES -- ${result.label})`,
    })
    return
  }

  // WO UI-11B IMPORT lane: success/failure events for the STL/SVG/DXF path
  // below. Behavior is unchanged for every existing caller — this only adds
  // console events around the same steps that ran before.
  try {
    if (ext === 'dxf') assertDxfSizeWithinLimit(file.size)
    const text = ext === 'stl'
      ? await file.arrayBuffer()
      : await file.text()

    const vp = (window as unknown as Record<string, unknown>).__cncViewport as VpAdd | undefined
    let unitNote = ''

    const geo: ImportedGeometry = {
      id: crypto.randomUUID(),
      name: file.name.replace(/\.[^.]+$/, ''),
      filename: file.name,
      type: ext === 'stl' || ext === 'obj' ? 'mesh' : 'curves_2d',
      format: ext as ImportedGeometry['format'],
      boundingBox: {
        min: { x: 0, y: 0, z: 0 }, max: { x: 0, y: 0, z: 0 },
        size: { x: 0, y: 0, z: 0 }, center: { x: 0, y: 0, z: 0 },
      },
      position: { x: 0, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0 },
      loaded: false,
    }

    // DXF/SVG parsing discards spelling, comments, units and source formatting;
    // OBJ cache bytes are converted STL. Keep the actual picked file as well.
    if (ext === 'svg' || ext === 'dxf' || ext === 'obj') {
      geo.originalFile = originalFileFromBytes(file, await file.arrayBuffer())
    }

    if (ext === 'stl' && text instanceof ArrayBuffer && vp?.addSTL) {
      // P11-1: the viewport's STL reader never refuses (an empty or cut-short
      // file throws a raw DataView error, NaN corners import as a NaN part).
      const unreadable = stlUnreadableReason(text)
      if (unreadable) throw new Error(unreadable)
      const bb = await vp.addSTL(text, geo.id, geo.name)
      if (bb) {
        geo.boundingBox = {
          min: bb.min, max: bb.max,
          size: { x: bb.max.x - bb.min.x, y: bb.max.y - bb.min.y, z: bb.max.z - bb.min.z },
          center: {
            x: (bb.min.x + bb.max.x) / 2,
            y: (bb.min.y + bb.max.y) / 2,
            z: (bb.min.z + bb.max.z) / 2,
          },
        }
      }
      geo.loaded = true
      // The named silent catch (cache write): now a warning event instead of
      // a swallowed rejection. The import itself already succeeded (the part
      // is in the scene) — only the offline-reload cache write failed.
      cacheSTL(geo.id, text).catch((err) => {
        useCamStore.getState().addConsoleEvent({
          severity: 'warning', source: 'import',
          message: `"${geo.name}" imported, but its offline cache copy could not be written` +
            `${err instanceof Error ? ` (${err.message})` : ''} — it will need re-import after a full reload.`,
          entityRef: { kind: 'geometry', id: geo.id },
        })
      })
    } else if (ext === 'obj' && typeof text === 'string' && vp?.addSTL) {
      // WO-1927: an OBJ is parsed to the same binary mesh buffer an STL is and
      // then takes the identical addSTL / cacheSTL path. The parser already
      // fan-triangulated polygonal faces; a malformed OBJ is refused by name +
      // 1-based line and lands in this try's catch, never a partial/garbled
      // mesh accepted silently.
      const parsed = objToBinaryStl(text, file.name)
      geo.faceCount = parsed.triangleCount
      const bb = await vp.addSTL(parsed.bytes, geo.id, geo.name)
      if (bb) {
        geo.boundingBox = {
          min: bb.min, max: bb.max,
          size: { x: bb.max.x - bb.min.x, y: bb.max.y - bb.min.y, z: bb.max.z - bb.min.z },
          center: {
            x: (bb.min.x + bb.max.x) / 2,
            y: (bb.min.y + bb.max.y) / 2,
            z: (bb.min.z + bb.max.z) / 2,
          },
        }
      }
      geo.loaded = true
      cacheSTL(geo.id, parsed.bytes).catch((err) => {
        useCamStore.getState().addConsoleEvent({
          severity: 'warning', source: 'import',
          message: `"${geo.name}" imported, but its offline cache copy could not be written` +
            `${err instanceof Error ? ` (${err.message})` : ''} — it will need re-import after a full reload.`,
          entityRef: { kind: 'geometry', id: geo.id },
        })
      })
    } else if ((ext === 'svg' || ext === 'dxf') && typeof text === 'string') {
      // WO-1904: the DXF drawing-origin choice (absent on every SVG import and
      // on the unset default) reaches the importer here.
      const result = ext === 'svg' ? importSVG(text) : importDXF(text, { keepOrigin: options.keepOrigin })
      // P11-1: an empty, garbage or cut-short drawing read as no loops and was
      // added as an empty part with a success line. Say why instead (the
      // sketch import already refuses the same file).
      if (result.loops.length === 0) {
        const skipped = ext === 'dxf' ? (result as DxfImport2DResult).report.skipped : []
        throw new Error(skipped.length > 0
          ? hostileText('drawingEmptySkipped', { skipped: skipped.map(item => `${item.type} x${item.count}`).join(', ') })
          : hostileText('drawingEmpty'))
      }
      geo.loops = assignStableLoopIds(result.loops, geo.id)
      geo.layers2d = result.layers
      geo.boundingBox = result.boundingBox
      geo.loaded = true

      // ADR-0022: the DXF importer converts a non-mm drawing to millimetres and
      // reports the unit it read. Say it in the existing success event -- no
      // second dialog, no prompt.
      // WO-1840: same event also says what joinSegments closed/left open and
      // which entity types it dropped -- never silent, even on a clean file.
      if (ext === 'svg') {
        const svgNote = formatSvgImportReport(result.report)
        if (svgNote) unitNote = ` -- ${svgNote}`
      }
      if (ext === 'dxf') {
        const dxfResult = result as DxfImport2DResult
        const noteParts: string[] = []
        if (dxfResult.unitScale !== 1) {
          noteParts.push(`${dxfResult.unitLabel} converted to mm (x${dxfResult.unitScale})`)
        }
        noteParts.push(formatDxfImportReport(dxfResult.report))
        unitNote = ` -- ${noteParts.join('; ')}`
      }

      vp?.add2DGeometry?.(geo.id, geo.loops, geo.layers2d, geo.position, geo.rotation)
      // The named silent catch (cache write) — same warning treatment as STL.
      cache2DGeometry(geo.id, geo.loops, result.layers).catch((err) => {
        useCamStore.getState().addConsoleEvent({
          severity: 'warning', source: 'import',
          message: `"${geo.name}" imported, but its offline cache copy could not be written` +
            `${err instanceof Error ? ` (${err.message})` : ''} — it will need re-import after a full reload.`,
          entityRef: { kind: 'geometry', id: geo.id },
        })
      })
    }

    deps.addGeometry(geo)
    useCamStore.getState().addConsoleEvent({
      severity: 'success', source: 'import',
      message: `Imported "${geo.name}" (${(ext ?? '').toUpperCase()}${unitNote})`,
      entityRef: { kind: 'geometry', id: geo.id },
    })
    // WO-3348: a mesh carries no exporter header - the shape test alone, so at
    // most a note (never the button).
    if (geo.type === 'mesh') offerStandUp(geo.id, { up: 'unknown' })

    // IMPORT-STOCK-PROMPT: ask which stock this new part joins. A no-op (returns
    // immediately, no modal) when the ONLY stock is the lone catch-all auto
    // stock (no explicit stocks AND no named derived stocks) -- that catch-all
    // is the one obvious destination and the historical auto-assign-by-
    // containment behavior is preserved unchanged. Opens whenever at least one
    // assignable named stock exists. The prompt persists the user's pick through
    // the existing stock-binding source of truth (setStockMembership /
    // setGeometryNoStock); a stale stock id is refused by name, never a silent
    // fallback.
    await useCamStore.getState().promptAndApplyImportStockChoice(geo.id, geo.name)
  } catch (err) {
    useCamStore.getState().addConsoleEvent({
      severity: 'error', source: 'import',
      message: `Import failed for "${file.name}": ${err instanceof Error ? err.message : String(err)}`,
    })
    throw markReported(err)
  }
}

/** Review A-09: import errors this module has already put in the console, so a caller that only
 *  needs the import to stop (a file picker) does not say it a second time, rawer. */
const reported = new WeakSet<object>()
function markReported(err: unknown): unknown {
  if (typeof err === 'object' && err !== null) reported.add(err)
  return err
}
/** Whether the import already told the operator about `err` in the console. */
export function importErrorReported(err: unknown): boolean {
  return typeof err === 'object' && err !== null && reported.has(err)
}

/** WO-3348: an offer made at import, keyed by geometry id, with the pose the
 *  part was imported in. In memory only: a reopened project never re-offers. */
interface PendingStandUp {
  decision: Extract<StandUpDecision, { kind: 'offer' }>
  position: Vec3
  rotation: Vec3
}
const pendingStandUps = new Map<string, PendingStandUp>()

/** The open stand-up offer for a part (message + button label), if any. */
export function standUpOfferFor(geoId: string): Extract<StandUpDecision, { kind: 'offer' }> | undefined {
  return pendingStandUps.get(geoId)?.decision
}

/**
 * WO-3348: look at a just-imported part and, when it seems to lie on its side,
 * SAY so on the import console line - a note, or an offer when the STEP header
 * and the shape agree. Never turns the part, never blocks, never asks.
 */
export function offerStandUp(geoId: string, exporter: StepExporterUp): StandUpDecision {
  const geo = useCamStore.getState().project.geometry.find(g => g.id === geoId)
  // A Model Item body moves through its placement, not this row - nothing to offer.
  if (!geo || isModelOriginGeometry(geo)) return { kind: 'none' }
  const vp = (window as unknown as Record<string, unknown>).__cncViewport as VpAdd | undefined
  const positions = vp?.collectWorldPositions?.(geoId) ?? null
  const decision = decideStandUp(geo.name, exporter, positions ? flatAreaBuckets(positions) : null)
  if (decision.kind === 'none') return decision
  if (decision.kind === 'offer') {
    pendingStandUps.set(geoId, { decision, position: { ...geo.position }, rotation: { ...geo.rotation } })
  }
  useCamStore.getState().addConsoleEvent({
    severity: 'info', source: 'import',
    message: decision.message,
    entityRef: { kind: 'geometry', id: geoId },
    // The offer's button rides on its own line (BottomConsole renders it while
    // the offer is open); a note carries none.
    ...(decision.kind === 'offer'
      ? { action: { kind: 'stand-up' as const, label: decision.buttonLabel, geometryId: geoId } }
      : {}),
  })
  return decision
}

/**
 * WO-3348: the offer's button. Turns the part up (rotate about X, rest on Z 0)
 * through updateGeometryTransform - the same one-undo-step write a manual
 * rotate commits, so work zero and stock follow exactly as they do for it.
 * Returns false (and says why) when there is no open offer or the part has
 * been moved since import, because then the offer's premise no longer holds.
 */
export function applyStandUp(geoId: string): boolean {
  const pending = pendingStandUps.get(geoId)
  if (!pending) return false
  pendingStandUps.delete(geoId)
  const store = useCamStore.getState()
  const geo = store.project.geometry.find(g => g.id === geoId)
  const same = (a: Vec3, b: Vec3) => a.x === b.x && a.y === b.y && a.z === b.z
  const vp = (window as unknown as Record<string, unknown>).__cncViewport as VpAdd | undefined
  const positions = vp?.collectWorldPositions?.(geoId) ?? null
  if (!geo || !positions || !same(geo.position, pending.position) || !same(geo.rotation, pending.rotation)) {
    store.addConsoleEvent({
      severity: 'info', source: 'import',
      message: geo
        ? operatorText('standUpMovedAfterImport', { name: geo.name })
        : operatorText('standUpPartGone'),
      ...(geo ? { entityRef: { kind: 'geometry' as const, id: geoId } } : {}),
    })
    return false
  }
  const pose = standUpPose(positions, geo.position, geo.rotation, pending.decision.rotateXDeg)
  store.updateGeometryTransform(geoId, pose.position, pose.rotation)
  vp?.setPartTransform?.(geoId, pose.position, pose.rotation)
  store.addConsoleEvent({
    severity: 'success', source: 'import',
    message: operatorText('standUpDone', { name: geo.name }),
    entityRef: { kind: 'geometry', id: geoId },
  })
  return true
}
