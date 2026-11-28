// @vitest-environment jsdom
//
// P11-6 (WO-3513): DXF/DWG honesty.
// 1. A .dwg file gets a plain 'export DXF or STEP from your CAD' message and
//    nothing is imported, instead of being treated as a 2D format.
// 2. Every LienCAM DXF exporter (drawing sheet, sketch, nest sheet, toolpath)
//    opens cleanly in an independent strict R2000 (AC1015) DXF reader.
// 3. An over-limit DXF (size or entity count, including expanded INSERT arrays)
//    is refused with the limit named and nothing is imported.

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { typedMock } from '../support/typedMock'
import type { ImportedGeometry, ToolpathMove } from '../../types'
import type { SheetScene } from '../../lib/drawing/scene'
import type { Sketch } from '../../lib/sketch/types'

const mem = new Map<string, string>()
const memStorage: Storage = {
  get length() { return mem.size },
  clear: () => mem.clear(),
  getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
  key: (i: number) => Array.from(mem.keys())[i] ?? null,
  removeItem: (k: string) => { mem.delete(k) },
  setItem: (k: string, v: string) => { mem.set(k, String(v)) },
}
Object.defineProperty(globalThis, 'localStorage', { value: memStorage, configurable: true })

vi.mock('../../lib/geometry2dCache', () => typedMock<typeof import('../../lib/geometry2dCache')>({
  cache2DGeometry: vi.fn(async () => {}),
}))
vi.mock('../../lib/stlCache', () => typedMock<typeof import('../../lib/stlCache')>({
  cacheSTL: vi.fn(async () => {}),
}))

const { useCamStore } = await import('../../store')
const { importGeometryFile } = await import('../../lib/import/importGeometryFile')
const { importDXF } = await import('../../lib/import/dxfImporter')
const { isFlatRow } = await import('../../lib/project/flatParts')
const { solidPartId } = await import('../../ui2/setup/placement')
const { bindSketcherDocument, importFileIntoSketch } = await import('../../lib/sketch/sketcher/toolController')
const { exportDrawingDxf } = await import('../../lib/drawing/exportDxf')
const { exportSketchDxf } = await import('../../lib/sketch/exportDxf')
const { sheetToDxf } = await import('../../lib/cam/nesting/sheetExport')
const { toolpathDxf } = await import('../../lib/cam/toolpathExport')

const SIZE_LIMIT_BYTES = 25 * 1024 * 1024
const ENTITY_LIMIT = 50_000

// ---------------------------------------------------------------------------
// Independent strict R2000 (AC1015) DXF reader (shares zero code with writers)
// ---------------------------------------------------------------------------

interface StrictDxfEntity {
  type: string
  handle: string
  owner: string
  layer: string
  subclasses: string[]
  pairs: Array<[number, string]>
}

interface StrictDxfDocument {
  acadVer: string
  codepage: string
  insUnits: number
  handSeed: number
  sections: string[]
  tables: string[]
  layers: Set<string>
  ltypes: Set<string>
  appids: Set<string>
  blocks: Set<string>
  entities: StrictDxfEntity[]
  handles: Set<string>
}

function isFloatCode(code: number): boolean {
  return (code >= 10 && code <= 59) || (code >= 140 && code <= 149) || (code >= 210 && code <= 239) || (code >= 1010 && code <= 1059)
}

function isIntCode(code: number): boolean {
  return (code >= 60 && code <= 99) || (code >= 170 && code <= 179) || (code >= 270 && code <= 299) || (code >= 370 && code <= 389)
}

function parseHexHandle(raw: string, ctx: string): number {
  if (!/^[0-9A-Fa-f]+$/.test(raw)) throw new Error(`${ctx}: invalid hex handle "${raw}"`)
  const n = Number.parseInt(raw, 16)
  if (!Number.isSafeInteger(n) || n <= 0) throw new Error(`${ctx}: non-positive handle "${raw}"`)
  return n
}

function parseStrictR2000Dxf(text: string): StrictDxfDocument {
  // eslint-disable-next-line no-control-regex -- the strict R2000 check names the allowed control characters on purpose
  if (/[^\x09\x0A\x0D\x20-\x7E]/.test(text)) {
    throw new Error('DXF contains non-ASCII or disallowed control characters')
  }
  const trimmed = text.endsWith('\r\n') ? text.slice(0, -2) : text.endsWith('\n') ? text.slice(0, -1) : text
  const rawLines = trimmed.split(/\r?\n/)
  if (rawLines.length === 0 || rawLines.length % 2 !== 0) {
    throw new Error(`DXF must contain an even number of lines (got ${rawLines.length})`)
  }
  const pairs: Array<[number, string]> = []
  for (let i = 0; i < rawLines.length; i += 2) {
    const codeStr = rawLines[i].trim()
    if (!/^-?\d+$/.test(codeStr)) throw new Error(`line ${i + 1}: invalid group code "${rawLines[i]}"`)
    const code = Number.parseInt(codeStr, 10)
    const value = rawLines[i + 1]
    if (isFloatCode(code)) {
      const n = Number(value)
      if (value.trim() === '' || !Number.isFinite(n)) throw new Error(`line ${i + 2}: non-finite float for code ${code}: "${value}"`)
    } else if (isIntCode(code)) {
      if (!/^-?\d+$/.test(value.trim())) throw new Error(`line ${i + 2}: invalid integer for code ${code}: "${value}"`)
    }
    pairs.push([code, value])
  }

  const last = pairs.at(-1)
  if (!last || last[0] !== 0 || last[1] !== 'EOF') {
    throw new Error('DXF does not terminate with (0, EOF)')
  }

  const knownSections = new Set(['HEADER', 'CLASSES', 'TABLES', 'BLOCKS', 'ENTITIES', 'OBJECTS'])
  const sections: string[] = []
  const header = new Map<string, Array<[number, string]>>()
  const handles = new Set<string>()
  const handleValues: number[] = []
  const ownerRefs: Array<{ ctx: string; ref: string }> = []
  const objectRefs: Array<{ ctx: string; ref: string }> = []
  const tables: string[] = []
  const layers = new Set<string>()
  const ltypes = new Set<string>()
  const appids = new Set<string>()
  const styles = new Set<string>()
  const blockRecords = new Map<string, string>()
  const blocks = new Set<string>()
  const classes = new Set<string>()
  const entities: StrictDxfEntity[] = []
  const objects: Array<{ type: string; handle: string; owner: string; pairs: Array<[number, string]> }> = []
  const layerLtypeRefs: Array<{ layer: string; ltype: string }> = []

  const registerHandle = (raw: string | undefined, ctx: string): string => {
    if (!raw) throw new Error(`${ctx}: missing handle (group 5)`)
    const n = parseHexHandle(raw, ctx)
    const key = n.toString(16).toUpperCase()
    if (handles.has(key)) throw new Error(`${ctx}: duplicate handle ${key}`)
    handles.add(key)
    handleValues.push(n)
    return key
  }

  let idx = 0
  while (idx < pairs.length - 1) {
    const [c0, v0] = pairs[idx]
    if (c0 !== 0 || v0 !== 'SECTION') throw new Error(`pair ${idx}: expected (0, SECTION), got (${c0}, ${v0})`)
    const [c2, secName] = pairs[idx + 1] ?? [-1, '']
    if (c2 !== 2 || !knownSections.has(secName)) throw new Error(`pair ${idx + 1}: invalid section name "${secName}"`)
    if (sections.includes(secName)) throw new Error(`duplicate section ${secName}`)
    sections.push(secName)
    idx += 2

    const secStart = idx
    while (idx < pairs.length && !(pairs[idx][0] === 0 && pairs[idx][1] === 'ENDSEC')) idx++
    if (idx >= pairs.length) throw new Error(`section ${secName} missing ENDSEC`)
    const secPairs = pairs.slice(secStart, idx)
    idx++ // consume ENDSEC

    if (secName === 'HEADER') {
      let curVar: string | null = null
      for (const [c, v] of secPairs) {
        if (c === 9) { curVar = v; header.set(v, []) }
        else if (curVar) header.get(curVar)!.push([c, v])
        else throw new Error(`HEADER pair (${c}, ${v}) before variable name`)
      }
    } else if (secName === 'CLASSES') {
      for (const [c, v] of secPairs) if (c === 1) classes.add(v)
    } else if (secName === 'TABLES') {
      let t = 0
      while (t < secPairs.length) {
        if (secPairs[t][0] !== 0 || secPairs[t][1] !== 'TABLE') throw new Error(`TABLES: expected TABLE at offset ${t}`)
        t++
        const tableHeader: Array<[number, string]> = []
        while (t < secPairs.length && secPairs[t][0] !== 0) { tableHeader.push(secPairs[t]); t++ }
        const tName = tableHeader.find(([c]) => c === 2)?.[1]
        if (!tName) throw new Error('TABLES: TABLE missing group 2 name')
        const tHandle = registerHandle(tableHeader.find(([c]) => c === 5)?.[1], `TABLE ${tName}`)
        const tOwner = tableHeader.find(([c]) => c === 330)?.[1]
        if (tOwner !== '0') throw new Error(`TABLE ${tName}: expected owner 330=0, got "${tOwner}"`)
        if (!tableHeader.some(([c, v]) => c === 100 && v === 'AcDbSymbolTable')) {
          throw new Error(`TABLE ${tName}: missing 100/AcDbSymbolTable`)
        }
        if (tName === 'DIMSTYLE' && !tableHeader.some(([c, v]) => c === 100 && v === 'AcDbDimStyleTable')) {
          throw new Error('TABLE DIMSTYLE: missing 100/AcDbDimStyleTable')
        }
        const declaredCount = Number.parseInt(tableHeader.find(([c]) => c === 70)?.[1] ?? '-1', 10)
        tables.push(tName)

        let recCount = 0
        while (t < secPairs.length && !(secPairs[t][0] === 0 && secPairs[t][1] === 'ENDTAB')) {
          const [rc, rType] = secPairs[t++]
          if (rc !== 0) throw new Error(`TABLE ${tName}: expected record start`)
          const rPairs: Array<[number, string]> = []
          while (t < secPairs.length && secPairs[t][0] !== 0) { rPairs.push(secPairs[t]); t++ }
          recCount++
          const handleCode = tName === 'DIMSTYLE' ? 105 : 5
          const rHandle = registerHandle(rPairs.find(([c]) => c === handleCode)?.[1], `${tName} record #${recCount}`)
          const rOwner = rPairs.find(([c]) => c === 330)?.[1]
          if (!rOwner || rOwner.toUpperCase() !== tHandle) {
            throw new Error(`${tName} record ${rHandle}: owner 330="${rOwner}" does not match TABLE handle ${tHandle}`)
          }
          if (!rPairs.some(([c, v]) => c === 100 && v === 'AcDbSymbolTableRecord')) {
            throw new Error(`${tName} record ${rHandle}: missing 100/AcDbSymbolTableRecord`)
          }
          const recName = rPairs.find(([c]) => c === 2)?.[1] ?? ''
          if (rType === 'LAYER') {
            layers.add(recName)
            const lt = rPairs.find(([c]) => c === 6)?.[1]
            if (lt) layerLtypeRefs.push({ layer: recName, ltype: lt })
          } else if (rType === 'LTYPE') ltypes.add(recName.toUpperCase())
          else if (rType === 'APPID') appids.add(recName)
          else if (rType === 'STYLE') styles.add(recName)
          else if (rType === 'BLOCK_RECORD') blockRecords.set(recName, rHandle)
        }
        if (t >= secPairs.length || secPairs[t][1] !== 'ENDTAB') throw new Error(`TABLE ${tName}: missing ENDTAB`)
        if (declaredCount < recCount) throw new Error(`TABLE ${tName}: group 70 (${declaredCount}) < actual records (${recCount})`)
        t++ // consume ENDTAB
      }
    } else if (secName === 'BLOCKS') {
      let b = 0
      while (b < secPairs.length) {
        if (secPairs[b][0] !== 0 || secPairs[b][1] !== 'BLOCK') throw new Error(`BLOCKS: expected BLOCK at offset ${b}`)
        b++
        const bPairs: Array<[number, string]> = []
        while (b < secPairs.length && secPairs[b][0] !== 0) { bPairs.push(secPairs[b]); b++ }
        const bName = bPairs.find(([c]) => c === 2)?.[1] ?? ''
        const bHandle = registerHandle(bPairs.find(([c]) => c === 5)?.[1], `BLOCK ${bName}`)
        const bOwner = bPairs.find(([c]) => c === 330)?.[1]
        if (!bOwner) throw new Error(`BLOCK ${bName} (${bHandle}): missing 330 owner`)
        ownerRefs.push({ ctx: `BLOCK ${bName}`, ref: bOwner })
        blocks.add(bName)

        // Advance to matching ENDBLK
        while (b < secPairs.length && !(secPairs[b][0] === 0 && secPairs[b][1] === 'ENDBLK')) b++
        if (b >= secPairs.length) throw new Error(`BLOCK ${bName}: missing ENDBLK`)
        b++
        const ePairs: Array<[number, string]> = []
        while (b < secPairs.length && secPairs[b][0] !== 0) { ePairs.push(secPairs[b]); b++ }
        registerHandle(ePairs.find(([c]) => c === 5)?.[1], `ENDBLK ${bName}`)
        const eOwner = ePairs.find(([c]) => c === 330)?.[1]
        if (!eOwner) throw new Error(`ENDBLK ${bName}: missing 330 owner`)
        ownerRefs.push({ ctx: `ENDBLK ${bName}`, ref: eOwner })
      }
    } else if (secName === 'ENTITIES') {
      let e = 0
      while (e < secPairs.length) {
        const [ec, eType] = secPairs[e++]
        if (ec !== 0) throw new Error(`ENTITIES: expected entity type at offset ${e - 1}`)
        const ePairs: Array<[number, string]> = []
        while (e < secPairs.length && secPairs[e][0] !== 0) { ePairs.push(secPairs[e]); e++ }
        const eHandle = registerHandle(ePairs.find(([c]) => c === 5)?.[1], `ENTITY ${eType}`)
        const eOwner = ePairs.find(([c]) => c === 330)?.[1]
        if (!eOwner) throw new Error(`ENTITY ${eType} (${eHandle}): missing 330 owner`)
        ownerRefs.push({ ctx: `ENTITY ${eType} (${eHandle})`, ref: eOwner })
        const subclasses = ePairs.filter(([c]) => c === 100).map(([, v]) => v)
        if (subclasses[0] !== 'AcDbEntity') throw new Error(`ENTITY ${eType} (${eHandle}): first 100 subclass must be AcDbEntity`)
        const layer = ePairs.find(([c]) => c === 8)?.[1]
        if (!layer) throw new Error(`ENTITY ${eType} (${eHandle}): missing layer (group 8)`)
        entities.push({ type: eType, handle: eHandle, owner: eOwner.toUpperCase(), layer, subclasses, pairs: ePairs })
      }
    } else if (secName === 'OBJECTS') {
      let o = 0
      while (o < secPairs.length) {
        const [oc, oType] = secPairs[o++]
        if (oc !== 0) throw new Error(`OBJECTS: expected object type at offset ${o - 1}`)
        const oPairs: Array<[number, string]> = []
        while (o < secPairs.length && secPairs[o][0] !== 0) { oPairs.push(secPairs[o]); o++ }
        const oHandle = registerHandle(oPairs.find(([c]) => c === 5)?.[1], `OBJECT ${oType}`)
        const oOwner = oPairs.find(([c]) => c === 330)?.[1]
        if (oOwner === undefined) throw new Error(`OBJECT ${oType} (${oHandle}): missing 330 owner`)
        if (oOwner !== '0') ownerRefs.push({ ctx: `OBJECT ${oType} (${oHandle})`, ref: oOwner })
        for (const [c, v] of oPairs) {
          if (c === 350 || c === 340 || c === 360) objectRefs.push({ ctx: `OBJECT ${oType} (${oHandle}) code ${c}`, ref: v })
        }
        objects.push({ type: oType, handle: oHandle, owner: oOwner.toUpperCase(), pairs: oPairs })
      }
    }
  }

  // Required R2000 sections in order
  const requiredSections = ['HEADER', 'TABLES', 'BLOCKS', 'ENTITIES', 'OBJECTS']
  for (const s of requiredSections) {
    if (!sections.includes(s)) throw new Error(`missing required R2000 section ${s}`)
  }
  const order = sections.filter(s => requiredSections.includes(s))
  if (order.join(',') !== requiredSections.join(',')) {
    throw new Error(`sections out of canonical order: ${sections.join(', ')}`)
  }

  // HEADER checks
  const acadVer = header.get('$ACADVER')?.find(([c]) => c === 1)?.[1] ?? ''
  if (acadVer !== 'AC1015') throw new Error(`expected $ACADVER AC1015, got "${acadVer}"`)
  const codepage = header.get('$DWGCODEPAGE')?.find(([c]) => c === 3)?.[1] ?? ''
  if (!codepage) throw new Error('HEADER missing $DWGCODEPAGE')
  const insUnitsRaw = header.get('$INSUNITS')?.find(([c]) => c === 70)?.[1]
  if (insUnitsRaw === undefined) throw new Error('HEADER missing $INSUNITS')
  const insUnits = Number.parseInt(insUnitsRaw, 10)
  const handSeedRaw = header.get('$HANDSEED')?.find(([c]) => c === 5)?.[1]
  if (!handSeedRaw) throw new Error('HEADER missing $HANDSEED')
  const handSeed = parseHexHandle(handSeedRaw, '$HANDSEED')
  const maxUsedHandle = Math.max(0, ...handleValues)
  if (handSeed <= maxUsedHandle) {
    throw new Error(`$HANDSEED (${handSeed.toString(16)}) must exceed highest used handle (${maxUsedHandle.toString(16)})`)
  }

  // Required tables & entries
  for (const reqTable of ['VPORT', 'LTYPE', 'LAYER', 'STYLE', 'VIEW', 'UCS', 'APPID', 'DIMSTYLE', 'BLOCK_RECORD']) {
    if (!tables.includes(reqTable)) throw new Error(`TABLES missing required table ${reqTable}`)
  }
  if (!layers.has('0')) throw new Error('LAYER table missing mandatory layer "0"')
  if (!styles.has('Standard')) throw new Error('STYLE table missing "Standard"')
  if (!appids.has('ACAD')) throw new Error('APPID table missing "ACAD"')
  for (const lt of ['BYBLOCK', 'BYLAYER', 'CONTINUOUS']) {
    if (!ltypes.has(lt)) throw new Error(`LTYPE table missing "${lt}"`)
  }
  for (const { layer, ltype } of layerLtypeRefs) {
    if (!ltypes.has(ltype.toUpperCase())) throw new Error(`LAYER "${layer}" references undefined linetype "${ltype}"`)
  }
  for (const space of ['*Model_Space', '*Paper_Space']) {
    if (!blockRecords.has(space)) throw new Error(`BLOCK_RECORD table missing ${space}`)
    if (!blocks.has(space)) throw new Error(`BLOCKS section missing ${space}`)
  }
  const msHandle = blockRecords.get('*Model_Space')!

  // Validate entity rules and layer/appid/object cross-references
  let openPolyHandle: string | null = null
  for (const ent of entities) {
    if (!layers.has(ent.layer)) throw new Error(`ENTITY ${ent.type} (${ent.handle}) references undefined layer "${ent.layer}"`)
    for (const [c, v] of ent.pairs) {
      if (c === 1001 && !appids.has(v)) throw new Error(`ENTITY ${ent.type} (${ent.handle}) uses unregistered XDATA APPID "${v}"`)
      if (c === 340 || c === 360) objectRefs.push({ ctx: `ENTITY ${ent.type} (${ent.handle}) code ${c}`, ref: v })
    }
    if (ent.type === 'VERTEX') {
      if (!openPolyHandle) throw new Error(`VERTEX (${ent.handle}) outside POLYLINE`)
      if (ent.owner !== openPolyHandle) throw new Error(`VERTEX (${ent.handle}) owner ${ent.owner} != POLYLINE ${openPolyHandle}`)
      if (!ent.subclasses.includes('AcDbVertex') || !ent.subclasses.includes('AcDb3dPolylineVertex')) {
        throw new Error(`VERTEX (${ent.handle}) missing 3D vertex subclass markers`)
      }
    } else if (ent.type === 'SEQEND') {
      if (!openPolyHandle) throw new Error(`SEQEND (${ent.handle}) without open POLYLINE`)
      if (ent.owner !== openPolyHandle) throw new Error(`SEQEND (${ent.handle}) owner ${ent.owner} != POLYLINE ${openPolyHandle}`)
      openPolyHandle = null
    } else {
      if (openPolyHandle) throw new Error(`POLYLINE (${openPolyHandle}) not closed by SEQEND before ${ent.type}`)
      if (ent.owner !== msHandle) throw new Error(`ENTITY ${ent.type} (${ent.handle}) owner ${ent.owner} != *Model_Space ${msHandle}`)
      if (ent.type === 'POLYLINE') {
        if (!ent.subclasses.includes('AcDb3dPolyline')) throw new Error(`POLYLINE (${ent.handle}) missing AcDb3dPolyline`)
        openPolyHandle = ent.handle
      } else if (ent.type === 'LINE') {
        if (!ent.subclasses.includes('AcDbLine')) throw new Error(`LINE (${ent.handle}) missing AcDbLine`)
      } else if (ent.type === 'CIRCLE') {
        if (!ent.subclasses.includes('AcDbCircle')) throw new Error(`CIRCLE (${ent.handle}) missing AcDbCircle`)
        const r = Number(ent.pairs.find(([c]) => c === 40)?.[1])
        if (!(r > 0)) throw new Error(`CIRCLE (${ent.handle}) invalid radius`)
      } else if (ent.type === 'ARC') {
        if (!ent.subclasses.includes('AcDbCircle') || !ent.subclasses.includes('AcDbArc')) {
          throw new Error(`ARC (${ent.handle}) missing AcDbCircle/AcDbArc`)
        }
      } else if (ent.type === 'LWPOLYLINE') {
        if (!ent.subclasses.includes('AcDbPolyline')) throw new Error(`LWPOLYLINE (${ent.handle}) missing AcDbPolyline`)
        const nVerts = Number.parseInt(ent.pairs.find(([c]) => c === 90)?.[1] ?? '0', 10)
        const xs = ent.pairs.filter(([c]) => c === 10).length
        const ys = ent.pairs.filter(([c]) => c === 20).length
        if (nVerts < 2 || xs !== nVerts || ys !== nVerts) {
          throw new Error(`LWPOLYLINE (${ent.handle}) vertex count mismatch: 90=${nVerts}, x=${xs}, y=${ys}`)
        }
      } else if (ent.type === 'TEXT') {
        const textMarkers = ent.subclasses.filter(s => s === 'AcDbText').length
        if (textMarkers < 2) throw new Error(`TEXT (${ent.handle}) requires opening and closing 100/AcDbText markers (got ${textMarkers})`)
      } else if (ent.type === 'IMAGE') {
        if (!classes.has('IMAGE') || !classes.has('IMAGEDEF') || !classes.has('IMAGEDEF_REACTOR')) {
          throw new Error('IMAGE entity present without required CLASSES declarations')
        }
      }
    }
  }
  if (openPolyHandle) throw new Error(`POLYLINE (${openPolyHandle}) left unclosed at ENDSEC`)

  // OBJECTS root dictionary and all handle references resolve
  if (!objects.some(o => o.type === 'DICTIONARY' && o.owner === '0')) {
    throw new Error('OBJECTS section missing root DICTIONARY (owner 0)')
  }
  for (const { ctx, ref } of [...ownerRefs, ...objectRefs]) {
    const key = parseHexHandle(ref, ctx).toString(16).toUpperCase()
    if (!handles.has(key)) throw new Error(`${ctx}: dangling handle reference ${key}`)
  }

  return { acadVer, codepage, insUnits, handSeed, sections, tables, layers, ltypes, appids, blocks, entities, handles }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

function makeDeps() {
  return { importBrepGeometry: vi.fn(async () => {}), addGeometry: vi.fn() }
}

beforeEach(() => {
  useCamStore.getState().newProject()
  useCamStore.setState({ consoleEvents: [], consoleReadThroughId: 0 })
  bindSketcherDocument(null)
})

describe('P11-6 (1/3): .dwg gets plain export DXF or STEP message and is not treated as 2D', () => {
  it('importGeometryFile refuses .dwg (any case) with plain message and imports nothing', async () => {
    for (const filename of ['bracket.dwg', 'PLATE.DWG']) {
      useCamStore.setState({ consoleEvents: [], consoleReadThroughId: 0 })
      const deps = makeDeps()
      const file = new File([new Uint8Array([0x41, 0x43, 0x31, 0x30, 0x33, 0x32, 0x00, 0x00])], filename)

      await expect(importGeometryFile(file, deps)).resolves.toBeUndefined()

      expect(deps.addGeometry).not.toHaveBeenCalled()
      expect(deps.importBrepGeometry).not.toHaveBeenCalled()
      const events = useCamStore.getState().consoleEvents
      expect(events).toHaveLength(1)
      expect(events[0].severity).toBe('error')
      expect(events[0].source).toBe('import')
      expect(events[0].message).toContain(filename)
      expect(events[0].message).toContain('export DXF or STEP from your CAD')
    }
  })

  it('importFileIntoSketch refuses .dwg with the same plain message and appends nothing', async () => {
    const notices: Array<{ text: string; severity?: string }> = []
    const append = vi.fn()
    bindSketcherDocument({
      notice: (text: string, severity?: string) => { notices.push({ text, severity }) },
      ensureSketch: vi.fn(),
      beginStep: vi.fn(),
      append,
    } as unknown as Parameters<typeof bindSketcherDocument>[0])

    await importFileIntoSketch(new File(['AC1032'], 'part.dwg'))

    expect(append).not.toHaveBeenCalled()
    expect(notices).toHaveLength(1)
    expect(notices[0].severity).toBe('error')
    expect(notices[0].text).toContain('export DXF or STEP from your CAD')
  })

  it('does not classify dwg as a 2D flat format while keeping dxf and svg as 2D', () => {
    const project = useCamStore.getState().project
    const row = (format: string) => ({ format: format as ImportedGeometry['format'] })
    expect(isFlatRow(project, row('dwg'))).toBe(false)
    expect(isFlatRow(project, row('dxf'))).toBe(true)
    expect(isFlatRow(project, row('svg'))).toBe(true)

    const geo = (id: string, format: string): ImportedGeometry => ({
      id, name: id, filename: `${id}.${format}`, type: 'curves_2d',
      format: format as ImportedGeometry['format'], loaded: true,
      position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
      boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 10, z: 0 }, size: { x: 10, y: 10, z: 0 }, center: { x: 5, y: 5, z: 0 } },
    })
    useCamStore.getState().addGeometry(geo('g-dxf', 'dxf'))
    useCamStore.getState().addGeometry(geo('g-svg', 'svg'))
    useCamStore.getState().addGeometry(geo('g-dwg', 'dwg'))
    useCamStore.getState().setSelectedGeometry('g-dxf')
    expect(solidPartId()).toBeNull()
    useCamStore.getState().setSelectedGeometry('g-svg')
    expect(solidPartId()).toBeNull()
    useCamStore.getState().setSelectedGeometry('g-dwg')
    expect(solidPartId()).toBe('g-dwg')
  })
})

describe('P11-6 (2/3): every LienCAM DXF exporter opens cleanly in an independent strict R2000 reader', () => {
  it('validates exportDrawingDxf (vector-only and companion logo), exportSketchDxf, sheetToDxf, and toolpathDxf', () => {
    // 1. Drawing sheet DXF (vector-only and companion branding)
    const scene: SheetScene = {
      documentId: 'dwg-1',
      documentName: 'Mounting plate',
      revision: 'dwg-1@a1b2c3d4',
      sheetId: 'sheet-1',
      sizeMm: [297, 210],
      marginsMm: 10,
      unit: 'mm',
      precision: 2,
      items: [
        { kind: 'polyline', layer: 'FRAME', points: [[10, 10], [287, 10], [287, 200], [10, 200]], closed: true },
        { kind: 'polyline', layer: 'VISIBLE', points: [[50, 50], [150, 50]], closed: false },
        { kind: 'circle', layer: 'VISIBLE', center: [100, 100], radiusMm: 12 },
        { kind: 'arc', layer: 'CENTER', center: [100, 100], radiusMm: 20, startDeg: 0, endDeg: 180 },
      ],
      images: [{
        id: 'logo-1', name: 'Shop Logo.png', kind: 'png', contentType: 'image/png',
        bytes: new Uint8Array([137, 80, 78, 71]), widthPx: 64, heightPx: 32, rectMm: [220, 170, 40, 20],
      }],
      issues: [],
      maxChordErrorMm: 0,
    }
    const drawingVector = parseStrictR2000Dxf(exportDrawingDxf(scene, { branding: 'vector-only' }).dxf)
    expect(drawingVector.entities.some(e => e.type === 'CIRCLE' && e.layer === 'VISIBLE')).toBe(true)
    expect(drawingVector.entities.some(e => e.type === 'ARC' && e.layer === 'CENTER')).toBe(true)

    const drawingCompanion = parseStrictR2000Dxf(exportDrawingDxf(scene, { branding: 'companion', fileStem: 'plate' }).dxf)
    expect(drawingCompanion.entities.some(e => e.type === 'IMAGE' && e.layer === 'FRAME')).toBe(true)

    // 2. Sketch DXF
    const sketch: Sketch = {
      id: 'sk-1',
      layers: [{ id: 'layer-1', name: 'Layer 1', color: '#4ac3ff', lineLook: 'solid', visible: true, locked: false }],
      currentLayerId: 'layer-1',
      entities: [
        { id: 'l1', kind: 'line', construction: false, start: { x: 0, y: 0 }, end: { x: 40, y: 0 } },
        { id: 'a1', kind: 'arc', construction: false, center: { x: 20, y: 20 }, radius: 10, startAngle: 0, endAngle: Math.PI },
        { id: 'c1', kind: 'circle', construction: false, center: { x: 60, y: 20 }, radius: 5 },
      ],
      constraints: [],
      dimensions: [],
      solveStatus: null,
    }
    const sketchDoc = parseStrictR2000Dxf(exportSketchDxf(sketch))
    expect(sketchDoc.entities.map(e => e.type).sort()).toEqual(['ARC', 'CIRCLE', 'LINE'])

    // 3. Nest sheet DXF (including non-ASCII part label)
    const sheetDoc = parseStrictR2000Dxf(sheetToDxf({
      name: 'Sheet 1',
      width: 200,
      height: 100,
      parts: [{
        instanceId: 'p1',
        label: 'Plate \u00d86',
        x: 10,
        y: 10,
        rotationDeg: 0,
        outer: [{ x: 10, y: 10 }, { x: 60, y: 10 }, { x: 60, y: 50 }, { x: 10, y: 50 }],
        holes: [[{ x: 20, y: 20 }, { x: 30, y: 20 }, { x: 30, y: 30 }, { x: 20, y: 30 }]],
      }],
    }))
    expect(sheetDoc.entities.filter(e => e.type === 'LWPOLYLINE')).toHaveLength(3)
    expect(sheetDoc.entities.filter(e => e.type === 'TEXT')).toHaveLength(1)

    // 4. Toolpath DXF (3D rapid + cut)
    const moves: ToolpathMove[] = [
      { type: 'rapid', x: 0, y: 0, z: 10 },
      { type: 'feed', x: 0, y: 0, z: -2 },
      { type: 'feed', x: 50, y: 0, z: -2 },
      { type: 'rapid', x: 50, y: 0, z: 10 },
    ]
    const tpDoc = parseStrictR2000Dxf(toolpathDxf(moves))
    expect(tpDoc.entities.filter(e => e.type === 'POLYLINE')).toHaveLength(3)
    expect(tpDoc.entities.filter(e => e.type === 'SEQEND')).toHaveLength(3)
  })
})

describe('P11-6 (3/3): over-limit DXF is refused with the limit named', () => {
  it('counts skipped INSERT records toward the 50,000 entity limit', () => {
    // All three early exits share the same budget: missing block, paper-space
    // placement, and reserved layout block. Together these are 50,001 records.
    const skippedInserts = (
      '0\nINSERT\n2\nMISSING\n' +
      '0\nINSERT\n2\nPART\n67\n1\n' +
      '0\nINSERT\n2\n*Model_Space\n'
    ).repeat((ENTITY_LIMIT + 1) / 3)
    const dxf = '0\nSECTION\n2\nENTITIES\n' + skippedInserts + '0\nENDSEC\n0\nEOF\n'

    expect(() => importDXF(dxf)).toThrowError(expect.objectContaining({
      name: 'DxfLimitError',
      limitKind: 'entities',
      actual: ENTITY_LIMIT + 1,
      message: expect.stringContaining('50,000'),
    }))
  })

  it('refuses a DXF over the size limit through importGeometryFile and names the MB limit', async () => {
    const deps = makeDeps()
    const oversized = new File(['x'], 'huge.dxf', { type: 'application/dxf' })
    Object.defineProperty(oversized, 'size', { value: SIZE_LIMIT_BYTES + 1024 })

    await expect(importGeometryFile(oversized, deps)).rejects.toThrow(/25 MB/i)

    expect(deps.addGeometry).not.toHaveBeenCalled()
    const events = useCamStore.getState().consoleEvents
    expect(events).toHaveLength(1)
    expect(events[0].severity).toBe('error')
    expect(events[0].message).toContain('huge.dxf')
    expect(events[0].message).toContain('25 MB')

    // Direct importer enforces the same size ceiling
    expect(() => importDXF(' '.repeat(SIZE_LIMIT_BYTES + 1))).toThrow(/25 MB/i)
  })

  it('refuses a DXF over the entity limit (including an INSERT array explosion) and names the entity limit', async () => {
    // Compact 250-byte DXF whose 300x200 INSERT array expands to 60,000 entities (> 50,000 limit)
    const explodingInsertDxf = [
      '0', 'SECTION', '2', 'BLOCKS',
      '0', 'BLOCK', '2', 'B1', '10', '0', '20', '0',
      '0', 'LINE', '8', '0', '10', '0', '20', '0', '11', '5', '21', '0',
      '0', 'ENDBLK',
      '0', 'ENDSEC',
      '0', 'SECTION', '2', 'ENTITIES',
      '0', 'INSERT', '8', 'Cut', '2', 'B1', '10', '0', '20', '0',
      '70', '300', '71', '200', '44', '10', '45', '10',
      '0', 'ENDSEC',
      '0', 'EOF',
    ].join('\n') + '\n'

    const deps = makeDeps()
    const file = new File([explodingInsertDxf], 'grid.dxf', { type: 'application/dxf' })
    const limitLabel = ENTITY_LIMIT.toLocaleString('en-US')

    await expect(importGeometryFile(file, deps)).rejects.toThrow(new RegExp(limitLabel))

    expect(deps.addGeometry).not.toHaveBeenCalled()
    const events = useCamStore.getState().consoleEvents
    expect(events).toHaveLength(1)
    expect(events[0].severity).toBe('error')
    expect(events[0].message).toContain('grid.dxf')
    expect(events[0].message).toContain(limitLabel)

    // Control: a valid DXF under the limit still imports normally
    const okDxf = '0\nSECTION\n2\nENTITIES\n0\nCIRCLE\n8\nCut\n10\n0\n20\n0\n40\n5\n0\nENDSEC\n0\nEOF\n'
    const okDeps = makeDeps()
    await importGeometryFile(new File([okDxf], 'ok.dxf', { type: 'application/dxf' }), okDeps)
    expect(okDeps.addGeometry).toHaveBeenCalledTimes(1)
  })
})
