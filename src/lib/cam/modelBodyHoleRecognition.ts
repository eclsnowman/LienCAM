// CAM-DRILL-ADAPTER: seam that obtains FeatureVerdict[] from the LIVE Model
// kernel for a CAM model-body entry. Lives outside modelBodyDerive so the
// pure derive mapper never imports window / store / workbench types.
//
// Prefers a test-injectable recognizer (setModelBodyHoleRecognizer). Falls
// back to window.__solidsWorkbenchHooks when the Model workbench happens to
// already be mounted (client.recognizeFeatures + getBodyHandle -- the SAME
// path resize-hole uses). WO-335: when neither is available -- the ordinary
// case for a user who opens Setup without ever visiting the Model tab -- this
// module mounts its OWN transient kernel and replays the document's feature
// history headlessly (see regenerateModelBodyHeadless below) rather than
// asking the operator to visit a tab first. Only a genuine failure to
// reconstruct the body (an unsupported feature kind, a lost reference, a
// kernel refusal) still refuses by name (ADR-0003).
//
// WO-3202 (WO-3170 Slice B): both reads below go through ONE revision-bound
// recognition result (src/lib/geometry/partFeatureBinding.ts). The open
// model's result lives in its ModelSession's memo -- the same result Resize
// Hole picked from; a closed model's result lives in documentHolder's memo for
// the exact archived bytes, replayed at most once per archive (or carried over
// from the session when the Model tab closed). The window hooks stay as a
// one-off fallback for a harness that installs them without a session, and
// are ignored when they belong to a different Model Item (two items may share
// a raw body id).
//
// WO-3344: a Tapped Model hole carries its thread on the hole feature's payload
// (HoleDialog `thread`). A selected hole face names the hole feature that cut it
// (`<featureId>:HOL:i<n>:<role>`, also inside pattern/move ids), so the face
// binding reads the thread from the same document and CAM can propose spot,
// pilot drill and thread mill. A hole that is not Tapped binds exactly as before.

import type { BodyHandle, Diag, FeatureVerdict, TessBuffers, TessQuality } from '../../geom/geom-service'
import type { BodyResolution } from './modelReferenceResolution'
import { createGeomService, type GeomClient } from '../../geom'
import type { GeometrySnapshot } from '../../geom'
import { makeParameterAwareExecutor } from '../../doc/params/executor'
import { RegenScheduler, applyConfiguration, type DagNodeSnapshot, type DocumentConfiguration, type ElementMap, type FeatureDag, type FeatureOp } from '../../doc'
import { loadDocumentArchive } from '../../doc/persist'
import {
  archiveFeatureResultScope,
  collectDocumentArchive,
  getModelSession,
  LEGACY_MODEL_ITEM_ID,
} from '../../doc/documentHolder'
import {
  bindModelBodyFeatures,
  featuresOnFace,
  FeatureSourceUnavailableError,
  MODEL_FEATURE_BINDER_VERSION,
  produceModelBodyFeatures,
  readLiveModelBodyFeatures,
  verdictForFeature,
  type ModelBodyFeatureResult,
  type ModelBodySourceToken,
} from '../geometry/partFeatureBinding'
// Read the feature shape from the recognition seam that supplies it.
type PartFeature = ModelBodyFeatureResult['features']['features'][number]
import { isDatumPlanePayload, type DatumPlanePayload } from '../../sketch3d/datumPlane'
import { makeSketch3dExecutor, sketch3dIdFromNodeId } from '../../sketch3d/regen'
import { createSketch3dSolveService, type Sketch3dSolveService } from '../../sketch3d/solveService'
import type { PlaneFrame } from '../../sketch3d'
import { extractSketchProfile } from '../../components/model3d/workbench/sketchProfile'
import { resolveSketchNodeParameters } from '../../components/model3d/workbench/sketchParameters'
import { isNamedDimension } from '../sketch/sketchParameters'
import { createGcsWrapper } from '../planegcs/planegcsLoader'
import type { GcsWrapper } from '@salusoft89/planegcs'
import { expandSweepPathSelection } from '../../geom/sweep-path'
import { expandBlocksForGeometry } from '../sketch/blocks'
import type { Sketch as CamSketch } from '../../lib/sketch/sketcher'
import { liveBodyFeatureIds } from '../../components/model3d/bodyLineage'
import {
  kernelOpFailure,
  runHeadlessDatum,
  runHeadlessFeature,
  runHeadlessMeshImport,
  type HeadlessReplayWorld,
} from './headlessFeatureReplay'
import { loadCachedStep } from '../stepCache'
import { findTappedThread, type TappedThreadSeries } from './threadPresets'

export type ModelBodyHoleRecognizer = (bodyId: string) => Promise<FeatureVerdict[]>
export type ModelBodyFaceSnapshotReader = (
  bodyId: string,
  faceStableId: string,
) => Promise<GeometrySnapshot | undefined>

let injectedRecognizer: ModelBodyHoleRecognizer | null = null
let injectedSnapshotReader: ModelBodyFaceSnapshotReader | null = null

/** Test / harness injection. Pass null to clear. */
export function setModelBodyHoleRecognizer(fn: ModelBodyHoleRecognizer | null): void {
  injectedRecognizer = fn
}

/** Test / harness injection. Pass null to clear. */
export function setModelBodyFaceSnapshotReader(fn: ModelBodyFaceSnapshotReader | null): void {
  injectedSnapshotReader = fn
}

type WorkbenchHoleHooks = {
  /** WO-3202: the item the mounted page holds; absent on a harness fake. */
  modelItemId?: string
  getBodyHandle?: (featureId: string) => unknown
  client?: {
    recognizeFeatures?: (h: unknown) => Promise<FeatureVerdict[]>
    snapshotsFor?: (h: unknown) => Promise<Record<string, GeometrySnapshot>>
  }
}

function workbenchHooks(modelItemId: string): WorkbenchHoleHooks | undefined {
  if (typeof window === 'undefined') return undefined
  const hooks = (window as unknown as { __solidsWorkbenchHooks?: WorkbenchHoleHooks }).__solidsWorkbenchHooks
  // WO-3202: a mounted page's hooks reach ITS item's bodies only.
  if (hooks?.modelItemId !== undefined && hooks.modelItemId !== modelItemId) return undefined
  return hooks
}

// ---------------------------------------------------------------------------
// WO-335: headless kernel mount. Mirrors src/store/headlessModelBodyReplay.ts's
// precedent (transient GeomClient, torn down in `finally`) but replays the
// document's FULL feature history rather than just its 'import' nodes, since
// a Setup bore pick can land on a body built from sketches/extrudes that were
// never imported. Reuses the SAME pure, kernel-untouched builders the Model
// workbench's own regen executor uses (makeDatumPlaneExecutor, makeSketch3dExecutor,
// buildExtrudeRequest, extractSketchProfile, resolveDrivenField) -- this is a
// second CALLER of that shared logic, never a second implementation of it.
// WO-2857: every body feature kind the Model tab builds replays through
// headlessFeatureReplay.ts, branch for branch with the live executor.

/** Test / harness injection for the transient kernel client (mirrors
 *  headlessModelBodyReplay's __setHeadlessReplayClientFactoryForTests). Pass
 *  null to restore the production Web-Worker-backed client. */
let clientFactory: () => GeomClient = createGeomService
export function __setModelBodyHeadlessClientFactoryForTests(factory: (() => GeomClient) | null): void {
  clientFactory = factory ?? createGeomService
}

/** A `PlaneFrame` with a NaN/zero-length axis is unusable for profile
 *  extraction -- mirrors SolidsWorkbenchPage.tsx's own isFinitePlaneFrame
 *  guard (a tiny, self-contained check, not worth threading through an
 *  export just for this one caller). */
function isFiniteFrame(frame: PlaneFrame | undefined): frame is PlaneFrame {
  if (frame === undefined) return false
  for (const v of [frame.origin, frame.normal, frame.xDir]) {
    if (!Number.isFinite(v.x) || !Number.isFinite(v.y) || !Number.isFinite(v.z)) return false
  }
  return Math.hypot(frame.normal.x, frame.normal.y, frame.normal.z) > 1e-9
}

/** True when one of the sketch's own lines or arcs expands, through the ONE
 *  sweep-path authority (WO-3228), into an open chain a Sweep can follow. */
function drawsSweepPath(dag: FeatureDag, nodeId: string, sketch: CamSketch): boolean {
  const lookup = (id: string) => dag.getNode(id)
  const flat = expandBlocksForGeometry(sketch.entities ?? [], sketch.constraints ?? [], sketch.blockDefs)
  return flat.entities.some((e) => (e.kind === 'line' || e.kind === 'arc' || e.kind === 'elliptical-arc' || (e.kind === 'spline' && !e.closed)) && e.construction !== true &&
    expandSweepPathSelection(nodeId, e.id, lookup).ok)
}

/** Recompute a "package sketch" node's `profile`/`regions` from its plane's
 *  current frame -- the headless counterpart of SolidsWorkbenchPage's
 *  recomputeSketchProfileInDag, minus the concurrent-session stale-result
 *  guard (nothing else can touch this transient dag while this single pass
 *  runs, so there is nothing to race). */
async function recomputePackageSketchProfile(
  dag: FeatureDag,
  nodeId: string,
  getWrapper: () => Promise<GcsWrapper | null>,
): Promise<Awaited<ReturnType<FeatureOp>>> {
  const initial = dag.getNode(nodeId)
  if (initial === undefined) return { ok: true, diagnostics: [] }
  const initialPayload = initial.payload as { sketch?: CamSketch; planeNodeId?: string }
  if (initialPayload.sketch === undefined || initialPayload.sketch === null) return { ok: true, diagnostics: [] }

  const planeNode = initialPayload.planeNodeId !== undefined ? dag.getNode(initialPayload.planeNodeId) : undefined
  const frame = planeNode !== undefined && isDatumPlanePayload(planeNode.payload)
    ? (planeNode.payload as DatumPlanePayload).lastGoodFrame
    : undefined
  if (!isFiniteFrame(frame)) {
    return kernelOpFailure(nodeId, 'the sketch plane has no resolved frame')
  }

  // B-04 slice 2: the SAME re-solve the live replay runs (workbench/sketchParameters.ts). A sketch
  // with no named dimension returns at once and never loads the solver.
  const paramDiagnostics: Diag[] = []
  if (hasNamedDimension(initialPayload.sketch)) {
    const params = resolveSketchNodeParameters(dag, nodeId, frame, await getWrapper())
    if (!params.ok) return { ok: false, diagnostics: params.diagnostics }
    paramDiagnostics.push(...params.diagnostics)
  }
  const node = dag.getNode(nodeId) ?? initial
  const sketch = (node.payload as { sketch: CamSketch }).sketch

  const rawId = sketch3dIdFromNodeId(nodeId) ?? nodeId
  const result = await extractSketchProfile(sketch, frame, rawId)
  if (!result.ok) {
    // WO-3231: a sketch that encloses nothing but draws an open line/arc chain
    // is a sweep PATH, as the live recompute treats it: the node stays ok with
    // no regions (a downstream profile consumer still refuses by name), so a
    // Sweep that follows it can replay. Every other refusal stays a failure.
    const enclosesNothing = result.refusal.code === 'open-loop' || result.refusal.code === 'no-geometry'
    if (enclosesNothing && drawsSweepPath(dag, nodeId, sketch)) {
      const next = { ...node.payload }
      delete next.regions
      dag.setPayload(nodeId, next)
      return { ok: true, diagnostics: [] }
    }
    return kernelOpFailure(nodeId, result.refusal.message)
  }

  dag.setPayload(nodeId, { ...node.payload, regions: result.regions })
  return { ok: true, diagnostics: paramDiagnostics }
}

function hasNamedDimension(sketch: CamSketch): boolean {
  return (sketch.dimensions ?? []).some(isNamedDimension)
}

/** Replay one 'import' node (a STEP-imported body) against the transient
 *  kernel -- the same replay the LIVE executor's node.kind === 'import'
 *  branch runs (SolidsWorkbenchPage.tsx): cached STEP bytes via
 *  loadCachedStep -> client.importStep -> own the returned handle, refusing
 *  BY NAME (ADR-0003) when the cache is missing, the import reports a fatal
 *  diagnostic, or it yields zero bodies. WO-1412: this case was previously
 *  absent, so a warm reopen's Regen All hit an import node in the document's
 *  history and refused by name ("background reconstruction does not support
 *  a 'import' node yet") instead of replaying it. */
async function runHeadlessImport(
  client: GeomClient,
  bodyHandles: Map<string, BodyHandle>,
  node: DagNodeSnapshot,
): Promise<Awaited<ReturnType<FeatureOp>>> {
  const fileName = typeof node.payload.fileName === 'string' ? node.payload.fileName : node.id
  const cacheKey = typeof node.payload.cacheKey === 'string' ? node.payload.cacheKey : node.id
  const bytes = await loadCachedStep(cacheKey)
  if (bytes === null) {
    return kernelOpFailure(node.id, `cached STEP bytes for "${fileName}" are missing from IndexedDB. Re-import the file.`)
  }
  const imported = await client.importStep(bytes, node.id)
  const fatal = imported.diagnostics.find((d) => d.severity === 'error')
  if (fatal !== undefined) {
    await Promise.all(imported.bodies.map((b) => client.dispose(b.handle).catch(() => undefined)))
    const reason = (fatal.params as { reason?: unknown } | undefined)?.reason
    return kernelOpFailure(node.id, typeof reason === 'string' ? reason : `"${fileName}" failed to import`)
  }
  if (imported.bodies.length === 0) {
    return kernelOpFailure(node.id, `"${fileName}" contains no solid bodies`)
  }
  const bodyIndex = typeof node.payload.bodyIndex === 'number' ? node.payload.bodyIndex : undefined
  if (bodyIndex === undefined) {
    if (imported.bodies.length > 1) {
      await Promise.all(imported.bodies.map((b) => client.dispose(b.handle).catch(() => undefined)))
      return kernelOpFailure(
        node.id,
        `"${fileName}" contains ${imported.bodies.length} bodies -- the workbench imports one body per action; import each separately`,
      )
    }
    const body = imported.bodies[0]
    bodyHandles.set(node.id, body.handle)
    return { ok: true, body: body.handle, elementMap: body.elementMap, diagnostics: imported.diagnostics }
  }
  if (bodyIndex < 0 || bodyIndex >= imported.bodies.length) {
    await Promise.all(imported.bodies.map((b) => client.dispose(b.handle).catch(() => undefined)))
    return kernelOpFailure(
      node.id,
      `"${fileName}" solid ${bodyIndex + 1} is missing -- the file now contains ${imported.bodies.length} solid(s). Re-import the file.`,
    )
  }
  const selected = imported.bodies[bodyIndex]
  await Promise.all(
    imported.bodies.filter((_, i) => i !== bodyIndex).map((b) => client.dispose(b.handle).catch(() => undefined)),
  )
  bodyHandles.set(node.id, selected.handle)
  return { ok: true, body: selected.handle, elementMap: selected.elementMap, diagnostics: imported.diagnostics }
}

/** The one FeatureOp this module drives its own RegenScheduler pass with.
 *  Dispatches by node kind/opType onto the shared, kernel-op-owning builders
 *  above; anything this headless path does not yet know how to replay
 *  refuses BY NAME (ADR-0003) rather than guessing or silently skipping. */
function makeHeadlessExecutor(
  dag: FeatureDag,
  map: ElementMap,
  scheduler: RegenScheduler,
  client: GeomClient,
  bodyHandles: Map<string, BodyHandle>,
  modelItemId: string,
): FeatureOp {
  let solveServicePromise: Promise<Sketch3dSolveService> | null = null
  const getSolveService = (): Promise<Sketch3dSolveService> => {
    if (solveServicePromise === null) solveServicePromise = createSketch3dSolveService()
    return solveServicePromise
  }

  // B-04 slice 2: one planegcs wrapper per headless replay, loaded only when a named dimension
  // needs it. A wasm load failure leaves the sketch at its last solved shape, with a warning.
  let wrapperPromise: Promise<GcsWrapper | null> | null = null
  const getWrapper = (): Promise<GcsWrapper | null> => {
    if (wrapperPromise === null) wrapperPromise = createGcsWrapper().catch(() => null)
    return wrapperPromise
  }

  const world: HeadlessReplayWorld = { dag, map, scheduler, client, bodyHandles, modelItemId }
  return async (node) => {
    if (node.kind === 'datum') return runHeadlessDatum(world, node)

    if (node.kind === 'sketch') {
      const payload = node.payload as { sketch?: unknown; document?: unknown }
      if (payload.sketch !== undefined && payload.sketch !== null) {
        return recomputePackageSketchProfile(dag, node.id, getWrapper)
      }
      if (payload.document !== undefined && payload.document !== null) {
        const solveService = await getSolveService()
        return makeSketch3dExecutor(dag, solveService, scheduler, map)(node)
      }
      // A legacy static-profile sketch carries no live geometry to recompute.
      return { ok: true, diagnostics: [] }
    }

    if (node.kind === 'import') {
      return runHeadlessImport(client, bodyHandles, node)
    }

    if (node.kind === 'meshImport') {
      return runHeadlessMeshImport(world, node)
    }

    if (node.kind === 'feature') {
      // WO-2857: every opType the Model tab builds (headlessFeatureReplay.ts).
      const replayed = await runHeadlessFeature(world, node)
      if (replayed !== undefined) return replayed
    }

    const what = node.kind === 'feature' ? `a '${String(node.payload.opType)}' feature` : `a '${node.kind}' node`
    return kernelOpFailure(node.id, `background reconstruction does not support ${what} yet`)
  }
}

/** Why `bodyId` (or one of its upstream dependencies) failed to regenerate,
 *  in one sentence -- the first failed node in dag order, with its own
 *  recorded reason if one was given. Never names an internal component to
 *  visit; it states the fact and lets the caller decide the consequence. */
export function describeHeadlessFailure(dag: FeatureDag, scheduler: RegenScheduler): string {
  for (const id of dag.nodeIds()) {
    if (scheduler.statusOf(id) !== 'failed') continue
    const reason = scheduler.diagnosticsOf(id).find((d) => typeof d.params?.reason === 'string')?.params?.reason
    return typeof reason === 'string' ? `feature "${id}" ${reason}` : `feature "${id}" could not be rebuilt`
  }
  return 'its geometry could not be rebuilt'
}

export interface HeadlessReplay {
  client: GeomClient
  scheduler: RegenScheduler
  bodyHandles: Map<string, BodyHandle>
}

/** Mount a transient kernel and replay every node of `dag` through it. The
 *  caller owns the returned client (must terminate() it); on a throw this
 *  terminates it itself. B-05 slice 3b: exported for the configuration body
 *  maker (store/configurationBodies), the one other caller. */
export async function replayDocumentHeadless(
  dag: FeatureDag,
  map: ElementMap,
  modelItemId: string,
  configuration?: DocumentConfiguration,
): Promise<HeadlessReplay> {
  // B-05 slice 1: a configuration is put into this working copy of the document (never the open
  // one), then the ordinary replay below builds it. A refusal names the configuration and the reason.
  if (configuration !== undefined) {
    const applied = applyConfiguration(dag, configuration)
    if (!applied.ok) throw new Error(applied.text)
  }
  const scheduler = new RegenScheduler(dag, map)
  for (const id of dag.nodeIds()) scheduler.markDirty(id)
  const client = clientFactory()
  try {
    await client.init()
    const bodyHandles = new Map<string, BodyHandle>()
    // B-05 slice 3b: parameter nodes evaluate exactly as the live parameter table runs them
    // (ParameterTable.executor), so a part with parameters - or a configuration of one - rebuilds here
    await scheduler.run(makeParameterAwareExecutor(dag, makeHeadlessExecutor(dag, map, scheduler, client, bodyHandles, modelItemId)))
    return { client, scheduler, bodyHandles }
  } catch (err) {
    await client.terminate().catch(() => undefined)
    throw err
  }
}

/** A non-Error kernel rejection, named for `subject`. */
function kernelFailure(err: unknown, subject: string): Error {
  return err instanceof Error ? err : new Error(`${subject}: the modeling kernel failed (${String(err)}).`)
}

/**
 * WO-2332: re-resolve CAM ModelReferences for ONE Model Item without the
 * Model tab. Replays that item's held document through a transient kernel
 * (the same replay `recognizeModelBodyHoles` uses), then asks the kernel's
 * resolve() for every requested stable id -- the same gather the workbench's
 * reresolveCamModelRefs does (SolidsWorkbenchPage.tsx): a body that no longer
 * exists, or survives only as a consumed ancestor, comes back all-`lost`.
 *
 * `changed` is false for every body: this replays the saved document itself,
 * so nothing regenerated relative to what the ops were computed against; any
 * drift in the ids is the resolver's own `fallback`/`lost` verdict.
 *
 * Throws (and resolves nothing) when the document is not held or a referenced
 * body that still exists could not be rebuilt here -- a background-replay
 * limitation is not evidence that a face was lost, so the caller leaves those
 * references unchecked instead of degrading them.
 */
export async function resolveModelReferencesHeadless(
  modelItemId: string,
  stableIdsByBody: ReadonlyMap<string, readonly string[]>,
  configuration?: DocumentConfiguration,
): Promise<BodyResolution[]> {
  const bytes = collectDocumentArchive(modelItemId)
  if (bytes === undefined) {
    throw new Error(`Model Item "${modelItemId}" has no document held for it here.`)
  }
  const loaded = loadDocumentArchive(bytes)
  const dag = loaded.dag
  const { client, scheduler, bodyHandles } = await replayDocumentHeadless(dag, loaded.elementMap, modelItemId, configuration)
    .catch((err: unknown) => { throw kernelFailure(err, `Model Item "${modelItemId}"`) })
  try {
    for (const bodyId of stableIdsByBody.keys()) {
      if (dag.has(bodyId) && scheduler.statusOf(bodyId) !== 'ok') {
        throw new Error(`body "${bodyId}": ${describeHeadlessFailure(dag, scheduler)}.`)
      }
    }
    const liveBodyIds = new Set(liveBodyFeatureIds(dag, (id) => bodyHandles.has(id)))
    const bodies: BodyResolution[] = []
    for (const [bodyId, stableIds] of stableIdsByBody) {
      const handle = bodyHandles.get(bodyId)
      if (handle === undefined || !liveBodyIds.has(bodyId)) {
        bodies.push({ bodyId, changed: false, resolutions: stableIds.map((id) => ({ id, status: 'lost' })) })
        continue
      }
      const resolved = await client.resolve(handle, [...stableIds])
      bodies.push({
        bodyId,
        changed: false,
        resolutions: resolved.map((r) => ({ id: r.id, status: r.status, localIndex: r.localIndex, type: r.type })),
      })
    }
    return bodies
  } finally {
    await client.terminate().catch(() => undefined)
  }
}

/**
 * Mount a transient kernel, replay the current document's full feature
 * history through it, and return the live handle for `bodyId`. The caller
 * owns the returned client's lifetime (must terminate() it once done) -- on
 * any failure this function terminates it itself before throwing, so a
 * caller never has to clean up a client it never received.
 *
 * `modelItemId` (defaults to the legacy item, mirroring every other consumer
 * of `collectDocumentArchive`): each Model Item's document is stashed under
 * its OWN id (`replaceLoadedDocumentArchives`), so a body owned by a
 * non-legacy item (created via the design tree's "New model" button) must
 * name that item here or this reads the wrong (or no) archive.
 */
async function regenerateModelBodyHeadless(
  bodyId: string,
  modelItemId: string = LEGACY_MODEL_ITEM_ID,
  configuration?: DocumentConfiguration,
): Promise<{ client: GeomClient; handle: BodyHandle }> {
  const bytes = collectDocumentArchive(modelItemId)
  if (bytes === undefined) {
    // WO-355 Finding 2: a resolved, NON-legacy owner (a real "New model" item
    // named by the geometry row itself, not the legacy-id fallback) whose
    // document was never captured is a DIFFERENT condition from "no model at
    // all" -- the model IS loaded, just not the one this body claims to
    // belong to. Reusing the legacy-id message here is exactly the silent
    // substitution the WO named: it reads as "there is no 3D model", which is
    // false and unactionable when one is plainly on screen. Name the item.
    if (modelItemId !== LEGACY_MODEL_ITEM_ID) {
      throw new Error(
        `body "${bodyId}": its owning Model Item ("${modelItemId}") has no document held for it here - ` +
          'open that model in the Model tab (or re-save the project) so its geometry can be read, then try again.',
      )
    }
    throw new Error(`body "${bodyId}": this project has no 3D model to read.`)
  }
  const loaded = loadDocumentArchive(bytes)
  const dag = loaded.dag
  if (!dag.has(bodyId)) {
    throw new Error(`body "${bodyId}" no longer exists in this project's model.`)
  }
  const { client, scheduler, bodyHandles } = await replayDocumentHeadless(dag, loaded.elementMap, modelItemId, configuration)
    .catch((err: unknown) => { throw kernelFailure(err, `body "${bodyId}"`) })
  try {
    if (scheduler.statusOf(bodyId) !== 'ok') {
      // WO-1412: name what actually failed to rebuild and stop there -- the
      // prior wording tacked on "Save Setup stays disabled..." unconditionally,
      // which is an unrelated guard's message and does not help the operator
      // recover from THIS refusal (e.g. a missing STEP cache entry).
      throw new Error(`body "${bodyId}": ${describeHeadlessFailure(dag, scheduler)}.`)
    }
    const handle = bodyHandles.get(bodyId)
    if (handle === undefined) {
      throw new Error(`body "${bodyId}" produced no live geometry.`)
    }
    return { client, handle }
  } catch (err) {
    await client.terminate().catch(() => undefined)
    throw kernelFailure(err, `body "${bodyId}"`)
  }
}

/** Read machining triangles from the held model, without requiring a Model
 * workspace mount or changing its display tessellation. */
export async function tessellateModelBodyHeadless(
  bodyId: string,
  modelItemId: string,
  quality: TessQuality,
  configuration?: DocumentConfiguration,
): Promise<TessBuffers> {
  const { client, handle } = await regenerateModelBodyHeadless(bodyId, modelItemId, configuration)
  try {
    return await client.tessellate(handle, quality)
  } finally {
    await client.terminate().catch(() => undefined)
  }
}

/** A one-off token: nothing shares or memoizes a result made under it. */
function transientToken(bodyId: string, modelItemId: string): ModelBodySourceToken {
  return { binderVersion: MODEL_FEATURE_BINDER_VERSION, route: 'transient', modelItemId, bodyId, revision: 0 }
}

/** Replay the held document headlessly and read `token.bodyId`'s result,
 *  terminating the transient kernel whatever happens. */
async function replayModelBodyFeatures(token: ModelBodySourceToken): Promise<ModelBodyFeatureResult> {
  const { client, handle } = await regenerateModelBodyHeadless(token.bodyId, token.modelItemId)
  try {
    return await produceModelBodyFeatures(token, client, handle)
  } finally {
    await client.terminate().catch(() => undefined)
  }
}

const ARCHIVE_SUPERSEDED_RETRIES = 3

/** WO-3202: the closed model's result, one replay per archived document.
 *  Concurrent readers share the replay; a result whose archive was replaced
 *  while it ran is not handed out (the read retries against the new bytes). */
async function readArchivedModelBodyFeatures(bodyId: string, modelItemId: string): Promise<ModelBodyFeatureResult> {
  for (let attempt = 0; attempt < ARCHIVE_SUPERSEDED_RETRIES; attempt++) {
    const scope = archiveFeatureResultScope(modelItemId)
    if (scope === undefined) return replayModelBodyFeatures(transientToken(bodyId, modelItemId))
    const token: ModelBodySourceToken = {
      binderVersion: MODEL_FEATURE_BINDER_VERSION, route: 'archive', modelItemId, bodyId, revision: scope.serial,
    }
    const result = await scope.memo.read(token, () => replayModelBodyFeatures(token))
    if (archiveFeatureResultScope(modelItemId)?.serial === scope.serial) return result
  }
  throw new Error(`body "${bodyId}": the project's model kept changing while its features were read; try again.`)
}

/**
 * WO-3202: the ONE recognition result for a Model-kernel body -- the open
 * model's session memo when the workbench holds that body, else the archived
 * document's memo. Throws a named Error when recognition cannot run.
 */
export async function readModelBodyFeatureResult(
  bodyId: string,
  modelItemId: string = LEGACY_MODEL_ITEM_ID,
): Promise<ModelBodyFeatureResult> {
  if (typeof bodyId !== 'string' || bodyId.length === 0) {
    throw new Error('readModelBodyFeatureResult: bodyId is required.')
  }
  const session = getModelSession(modelItemId)
  if (session !== undefined && session.liveBodySource()?.handleOf(bodyId) !== undefined) {
    try {
      return await readLiveModelBodyFeatures(session, bodyId)
    } catch (err) {
      // The body left the open model while it was read: the document decides.
      if (!(err instanceof FeatureSourceUnavailableError)) throw err
    }
  }
  return readArchivedModelBodyFeatures(bodyId, modelItemId)
}

/** The live session for `modelItemId` when it holds `bodyId` right now. */
function liveSessionHolding(bodyId: string, modelItemId: string): boolean {
  return getModelSession(modelItemId)?.liveBodySource()?.handleOf(bodyId) !== undefined
}

/**
 * Recognize holes on a Model-kernel body id (DAG feature id / bodyId).
 * Throws a named Error when recognition cannot run.
 *
 * `modelItemId` (optional, defaults to the legacy item): the Model Item that
 * owns `bodyId` -- pass `resolveOwningModelItemId(geo)` from the CAM geometry
 * row so the headless fallback (below) replays that item's OWN document
 * rather than assuming the legacy one.
 */
export async function recognizeModelBodyHoles(bodyId: string, modelItemId?: string): Promise<FeatureVerdict[]> {
  if (typeof bodyId !== 'string' || bodyId.length === 0) {
    throw new Error('recognizeModelBodyHoles: bodyId is required.')
  }
  if (injectedRecognizer) {
    return injectedRecognizer(bodyId)
  }
  const owner = modelItemId ?? LEGACY_MODEL_ITEM_ID
  if (!liveSessionHolding(bodyId, owner)) {
    const hooks = workbenchHooks(owner)
    const handle = hooks?.getBodyHandle?.(bodyId)
    const recognize = hooks?.client?.recognizeFeatures
    if (handle !== undefined && recognize !== undefined) {
      return recognize(handle)
    }
  }
  return [...(await readModelBodyFeatureResult(bodyId, owner)).verdicts]
}

export interface ModelBodyFaceFacts {
  snapshot: GeometrySnapshot
  verdicts: FeatureVerdict[]
}

/** WO-3202: the face facts with the shared result they were read from and
 *  the common feature on that face (the snapshot read API above stays the
 *  plain pair its callers compare). */
export interface ModelBodyFaceBinding {
  facts: ModelBodyFaceFacts
  /** absent on the injected test seams, which bypass recognition entirely */
  result?: ModelBodyFeatureResult
  /** the common feature on the selected face whose verdict is a hole -- the
   *  same feature Resize Hole selects for that face */
  feature?: PartFeature
  /** WO-3344: present only when the face belongs to a Tapped Model hole */
  thread?: TappedHoleSpec
}

type FaceFactsObserver = (binding: ModelBodyFaceBinding, bodyId: string, faceStableId: string) => void
let faceFactsObserver: FaceFactsObserver | null = null

/** Test / harness observation of every bound face read (WO-3202's journey
 *  test captures the Bore adapter's token and feature here). Pass null to clear. */
export function __observeModelBodyFaceFactsForTests(observer: FaceFactsObserver | null): void {
  faceFactsObserver = observer
}

const HOLE_FEATURE_CLASSES = new Set(['throughHole', 'blindHole', 'counterboreStack'])

function holeFeatureOnFace(result: ModelBodyFeatureResult, faceStableId: string): PartFeature | undefined {
  return featuresOnFace(result, faceStableId).find((feature) => {
    const verdict = verdictForFeature(result, feature)
    return verdict !== undefined && HOLE_FEATURE_CLASSES.has(verdict.featureClass)
  })
}

function unavailableFace(bodyId: string, faceStableId: string): Error {
  return new Error(
    `Selected Model face "${faceStableId}" is unavailable on body "${bodyId}". ` +
      'Re-sync the model and pick the face again.',
  )
}

/** Read one selected face's analytic kernel snapshot and the body's recognition
 * verdicts. Both facts belong to the same live body identity; no mesh inference
 * or imported-STEP worker is involved. WO-3202: both come from the one shared
 * result (readModelBodyFeatureResult), so a Bore pick right after a Resize
 * Hole reads the result Resize Hole already holds.
 *
 * `modelItemId` (optional, defaults to the legacy item): see
 * `recognizeModelBodyHoles`'s doc comment -- same reason, same fallback. */
export async function readModelBodyFaceFacts(
  bodyId: string,
  faceStableId: string,
  modelItemId?: string,
): Promise<ModelBodyFaceFacts> {
  return (await readModelBodyFaceBinding(bodyId, faceStableId, modelItemId)).facts
}

/** WO-3202: readModelBodyFaceFacts plus the shared result and common feature. */
export async function readModelBodyFaceBinding(
  bodyId: string,
  faceStableId: string,
  modelItemId?: string,
): Promise<ModelBodyFaceBinding> {
  if (typeof bodyId !== 'string' || bodyId.length === 0) {
    throw new Error('readModelBodyFaceFacts: bodyId is required.')
  }
  if (typeof faceStableId !== 'string' || faceStableId.length === 0) {
    throw new Error('readModelBodyFaceFacts: faceStableId is required.')
  }

  if (injectedSnapshotReader) {
    const [snapshot, verdicts] = await Promise.all([
      injectedSnapshotReader(bodyId, faceStableId),
      recognizeModelBodyHoles(bodyId, modelItemId),
    ])
    if (!snapshot) throw unavailableFace(bodyId, faceStableId)
    return { facts: { snapshot, verdicts } }
  }

  const owner = modelItemId ?? LEGACY_MODEL_ITEM_ID
  let result: ModelBodyFeatureResult | undefined
  if (!liveSessionHolding(bodyId, owner)) {
    const hooks = workbenchHooks(owner)
    const handle = hooks?.getBodyHandle?.(bodyId)
    const recognize = hooks?.client?.recognizeFeatures
    const snapshotsFor = hooks?.client?.snapshotsFor
    if (handle !== undefined && recognize !== undefined && snapshotsFor !== undefined) {
      const [verdicts, snapshots] = await Promise.all([recognize(handle), snapshotsFor(handle)])
      result = bindModelBodyFeatures(transientToken(bodyId, owner), verdicts, snapshots)
    }
  }
  result ??= await readModelBodyFeatureResult(bodyId, owner)
  const snapshot = result.snapshots[faceStableId]
  if (!snapshot) throw unavailableFace(bodyId, faceStableId)
  const feature = holeFeatureOnFace(result, faceStableId)
  const thread = readTappedHoleSpec(owner, faceStableId)
  const binding: ModelBodyFaceBinding = {
    facts: { snapshot, verdicts: [...result.verdicts] },
    result,
    ...(feature !== undefined ? { feature } : {}),
    ...(thread !== undefined ? { thread } : {}),
  }
  faceFactsObserver?.(binding, bodyId, faceStableId)
  return binding
}


/** Read one body result for a Bore selection. Production reuses the shared
 * session/archive memo. Injected readers remain test seams, not a second cache. */
export async function readModelBodyBoreFeatureResult(
  bodyId: string, modelItemId: string = LEGACY_MODEL_ITEM_ID,
): Promise<ModelBodyFeatureResult> {
  if (injectedSnapshotReader) {
    const verdicts = await recognizeModelBodyHoles(bodyId, modelItemId)
    const snapshots: Record<string, GeometrySnapshot> = {}
    for (const face of new Set(verdicts.flatMap(v => v.faceIds.map(String)))) {
      const snapshot = await injectedSnapshotReader(bodyId, face)
      if (snapshot) snapshots[face] = snapshot
    }
    return bindModelBodyFeatures(transientToken(bodyId, modelItemId), verdicts, snapshots)
  }
  if (!liveSessionHolding(bodyId, modelItemId)) {
    const hooks = workbenchHooks(modelItemId)
    const handle = hooks?.getBodyHandle?.(bodyId)
    if (handle !== undefined && hooks?.client?.recognizeFeatures && hooks.client.snapshotsFor) {
      return produceModelBodyFeatures(transientToken(bodyId, modelItemId), hooks.client as import('../geometry/partFeatureBinding').ModelBodyKernel, handle as BodyHandle)
    }
  }
  return readModelBodyFeatureResult(bodyId, modelItemId)
}

// ---------------------------------------------------------------------------
// WO-3344: tapped holes.

/** The thread a Tapped Model hole carries, resolved against the thread list. */
export interface TappedHoleSpec {
  /** the hole feature (DAG node) that holds the thread */
  holeFeatureId: string
  designation: string
  label: string
  series: TappedThreadSeries
  majorDiameter: number
  pitch: number
  tpi?: number
  /** the modelled hole's diameter (the thread's pilot unless the operator changed it) */
  pilotDiameter: number
  /** mm of thread below the hole top */
  tapDepth: number
  /** blind drill depth in mm, or 'through' */
  drillDepth: number | 'through'
  drillPointDeg: number
}

type NodeLookup = (id: string) => { kind: string; payload: Record<string, unknown> } | undefined

/** The hole feature that cut a face: the innermost `<id>:HOL:i<n>:` owner, so a
 *  pattern member or moved body (`<p>:PAT:i<k>:<id>:HOL:...`) names its seed hole. */
export function holeFeatureIdOfFace(faceStableId: string): string | undefined {
  let found: string | undefined
  for (const m of faceStableId.matchAll(/(?:^|:)([^:]+):HOL:i\d+:/g)) found = m[1]
  return found
}

/** The thread on the Tapped hole that cut `faceStableId`, or undefined when that
 *  hole is not Tapped (or its thread is not in the list). */
export function tappedHoleSpecForFace(lookup: NodeLookup | undefined, faceStableId: string): TappedHoleSpec | undefined {
  const holeFeatureId = holeFeatureIdOfFace(faceStableId)
  if (lookup === undefined || holeFeatureId === undefined) return undefined
  const node = lookup(holeFeatureId)
  if (node === undefined || node.kind !== 'feature' || node.payload.opType !== 'hole') return undefined
  const style = node.payload.style as { kind?: unknown; diameter?: unknown } | undefined
  const thread = node.payload.thread as { designation?: unknown; tapDepth?: unknown; drillPointDeg?: unknown } | undefined
  if (style?.kind !== 'simple' || typeof thread !== 'object' || thread === null) return undefined
  const preset = findTappedThread(String(thread.designation))
  if (preset === undefined) return undefined
  const depth = node.payload.depth as { kind?: unknown; distance?: unknown } | undefined
  const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0
  return {
    holeFeatureId,
    designation: preset.id,
    label: preset.label,
    series: preset.series,
    majorDiameter: preset.majorDiameter,
    pitch: preset.pitch,
    ...(preset.tpi !== undefined ? { tpi: preset.tpi } : {}),
    pilotDiameter: finite(style.diameter) ? style.diameter : preset.pilotDiameter,
    tapDepth: finite(thread.tapDepth) ? thread.tapDepth : 0,
    drillDepth: depth?.kind === 'blind' && finite(depth.distance) ? depth.distance : 'through',
    drillPointDeg: finite(thread.drillPointDeg) ? thread.drillPointDeg : 118,
  }
}

/** The Model Item's feature nodes: the open model's live DAG, else the held
 *  document. Undefined when neither is held (an injected test seam). */
function modelDocumentNodeLookup(modelItemId: string): NodeLookup | undefined {
  const session = getModelSession(modelItemId)
  if (session !== undefined) return (id) => session.dag.getNode(id)
  const bytes = collectDocumentArchive(modelItemId)
  if (bytes === undefined) return undefined
  const dag = loadDocumentArchive(bytes).dag
  return (id) => dag.getNode(id)
}

/** The thread for a picked face, read only for a hole wall/floor. A document
 *  that cannot be read leaves the face unthreaded: the thread is a proposal
 *  default, never a reason to refuse the pick. */
function readTappedHoleSpec(modelItemId: string, faceStableId: string): TappedHoleSpec | undefined {
  if (holeFeatureIdOfFace(faceStableId) === undefined) return undefined
  try {
    return tappedHoleSpecForFace(modelDocumentNodeLookup(modelItemId), faceStableId)
  } catch {
    return undefined
  }
}

/** WO-3344: the thread on a picked hole face, read the same way
 *  readModelBodyFaceBinding reads `binding.thread`, without a second kernel
 *  read. Undefined for a face that is not on a Tapped hole. */
export function readModelBodyFaceThread(faceStableId: string, modelItemId?: string): TappedHoleSpec | undefined {
  return readTappedHoleSpec(modelItemId ?? LEGACY_MODEL_ITEM_ID, faceStableId)
}

/** One operation a Tapped hole proposes. Every value is an editable default. */
export type TappedHoleOperation =
  | { kind: 'spot'; toolDiameter: number; pointAngleDeg: number; depth: number }
  | { kind: 'drill'; diameter: number; depth: number | 'through'; pointAngleDeg: number }
  | {
      kind: 'thread_mill'
      threadKind: 'internal'
      designation: string
      majorDiameter: number
      pitch: number
      tpi?: number
      handedness: 'right'
      threadDepth: number
    }

/** Spot drills are 90 deg; the spot is sunk until it is as wide as the thread
 *  major, which leaves the usual chamfer at the thread's entry. */
const SPOT_ANGLE_DEG = 90

/** WO-3344: what CAM proposes for a Tapped hole, in machining order: spot,
 *  drill at the pilot to the drill depth, thread mill at the pitch to the tap
 *  depth. A starting point the operator edits; it refuses nothing. */
export function proposeTappedHoleOperations(spec: TappedHoleSpec): TappedHoleOperation[] {
  const spotDepth = spec.majorDiameter / 2 / Math.tan((SPOT_ANGLE_DEG / 2) * Math.PI / 180)
  return [
    { kind: 'spot', toolDiameter: spec.majorDiameter, pointAngleDeg: SPOT_ANGLE_DEG, depth: Math.round(spotDepth * 1000) / 1000 },
    { kind: 'drill', diameter: spec.pilotDiameter, depth: spec.drillDepth, pointAngleDeg: spec.drillPointDeg },
    {
      kind: 'thread_mill',
      threadKind: 'internal',
      designation: spec.designation,
      majorDiameter: spec.majorDiameter,
      pitch: spec.pitch,
      ...(spec.tpi !== undefined ? { tpi: spec.tpi } : {}),
      handedness: 'right',
      threadDepth: spec.tapDepth,
    },
  ]
}
