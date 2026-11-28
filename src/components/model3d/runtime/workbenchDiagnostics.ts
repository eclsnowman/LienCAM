// WO-3300 (UI M2 W2-7a): plain diagnostic text, datum helpers and dag helpers.
// Moved verbatim from the Model workbench page (SolidsWorkbenchPage.tsx) by the scene runtime split.
import { FeatureDag, TreeFolderStore, ElementMap } from '../../../doc'
import type { GeomClient, GeometrySnapshot } from '../../../geom'
import type { FeatureVerdict, GeometrySnapshot as ElementGeometrySnapshot, StableId, ProfileRegion, BodyHandle, Diag, OpResult } from '../../../geom/geom-service'
import { readableInternalIds } from '../../../lib/operatorLabels'
import { type ConstructionPlaneDefinition, isAxisDatumNode, isAxisDatumPayload, type AxisFaceGeometry, isOffsetPlaneDatumPayload } from '../../../sketch3d'
import { featureLabel } from '../bodyLineage'
import { replacedProducerIds } from '../../../doc/features/bodyDependencies'
import { type PickedLine, type Outcome, type PointPick, type PickedPlanePick, pointWhereLineMeets, planeThroughPointParallel } from '../dialogs/constructDatum'
import type { AxisPickedPoint } from '../dialogs/axisDatum'
import type { OffsetPlaneDialogValue, ConstructionPlaneType } from '../dialogs/OffsetPlaneDialog'
import { basePlaneFrame } from '../workbench/basePlanes'
import { describeFaceSnapshot, type BodyExtent } from '../workbench/faceWords'
import { type ProfilePickCandidate, profilePickCandidatesForSketch } from '../workbench/profileRegionPicker'
import type { PointPlaneFace } from './previewTypes'
import { workbenchText, type MeshPair, isFinitePlaneFrame } from './workbenchBasics'
import { textFor } from '../../../i18n'
const planeWaysText = textFor('plane-ways.later6')

/** WO UI-57 Design 2: plain (unsigned-prefix, unit-suffix-free) draft text
 *  for the push/pull AnchoredValueEntry's INPUT during a live drag -- the
 *  formatted "+N mm" READOUT (formatSignedMm) is a separate slot the same
 *  component already renders; this is only what the editable field shows. */
export function formatPushPullDraftNumber(v: number): string {
  return String(Math.round(v * 1000) / 1000)
}

/** Recognition output crosses an async engine boundary before it becomes a UI
 * accept mask. Reject malformed keys/measurements by name; in particular,
 * non-finite values must not sail through comparisons or labels silently. */
export function invalidDefeatureVerdictReason(verdict: FeatureVerdict): string | undefined {
  if (verdict.featureKey.trim().length === 0) return workbenchText('SolidsWorkbenchPage.aRecognizedFeatureHasAnEmptyFeatureKey')
  for (const [name, value] of Object.entries(verdict.params)) {
    if (typeof value === 'number' && !Number.isFinite(value)) {
      return workbenchText('SolidsWorkbenchPage.featureHasANonFiniteMeasurement', { featureKey: String(verdict.featureKey), name: String(name) })
    }
    if (typeof value !== 'number' && typeof value !== 'string') {
      return workbenchText('SolidsWorkbenchPage.featureHasAnUnreadableMeasurement', { featureKey: String(verdict.featureKey), name: String(name) })
    }
  }
  return undefined
}

/** WO UI-15 (B1.2): the hover DETAIL READOUT text -- "what is under the cursor before the click:
 *  face/edge + owning body" (the WO's own wording) -- shared by the three armed-pick-path hint bars
 *  below (push-pull/dress-up/sketch-on-face) since it is the exact same shape (kind + owning body
 *  label) regardless of which mode is armed. */
export function faceDisplayWords(snapshot: ElementGeometrySnapshot | undefined): string {
  return snapshot === undefined ? workbenchText('SolidsWorkbenchPage.pickedFace') : describeFaceSnapshot(snapshot)
}

export function pickHoverReadoutText(info: { kind: 'face' | 'edge'; id: StableId; ownerId: string } | null, dag: FeatureDag): string | null {
  if (info === null) return null
  return workbenchText('SolidsWorkbenchPage.on2', { value1: String(info.kind === 'face' ? workbenchText('SolidsWorkbenchPage.face2') : workbenchText('SolidsWorkbenchPage.edge')), value3: String(featureLabel(dag, info.ownerId)) })
}

/** Command-card faces use measured surface words; edges use their owning body. */
export function pickHoverCardText(
  info: { kind: 'face' | 'edge'; id: StableId; ownerId: string } | null,
  dag: FeatureDag,
  snapshotOf: (id: StableId) => ElementGeometrySnapshot | undefined,
  extentOf: (ownerId: string) => BodyExtent | undefined,
): string | undefined {
  if (info === null) return undefined
  if (info.kind === 'face') {
    const snapshot = snapshotOf(info.id)
    const words = snapshot === undefined ? workbenchText('SolidsWorkbenchPage.pickedFace') : describeFaceSnapshot(snapshot, extentOf(info.ownerId))
    return workbenchText('SolidsWorkbenchPage.on', { value1: String(upperFirst(words)), value2: String(featureLabel(dag, info.ownerId)) })
  }
  return pickHoverReadoutText(info, dag) ?? undefined
}


/** WO-2120: a body's drawn extent, for naming an imported face in words. */
export function meshExtentOf(meshes: ReadonlyMap<string, MeshPair>, ownerId: string): BodyExtent | undefined {
  const geometry = meshes.get(ownerId)?.mesh.geometry
  if (geometry === undefined) return undefined
  if (geometry.boundingBox === null) geometry.computeBoundingBox()
  return geometry.boundingBox ?? undefined
}

/** Map a hit on a rendered body back to the one current body feature that owns
 * its lineage. A retained history mesh may still be rendered during a
 * transition even though its child is the live tree/body row; selection must
 * never leave the user on that stale source id. Ambiguous fan-out has no
 * honest owner, so it returns null rather than guessing. WO-3245: the walk
 * follows replacement edges only, so a Mirror's New body copy never claims
 * its source's history meshes (bodyDependencies.ts). */
export function currentBodyOwnerForRenderedHit(
  dag: FeatureDag,
  renderedBodyId: string,
  currentBodyIds: readonly string[],
): string | null {
  if (currentBodyIds.includes(renderedBodyId)) return renderedBodyId

  const currentOwners = currentBodyIds.filter((currentId) => {
    const pending = [...replacedProducerIds(dag, currentId)]
    const visited = new Set<string>()
    while (pending.length > 0) {
      const id = pending.pop()!
      if (id === renderedBodyId) return true
      if (visited.has(id)) continue
      visited.add(id)
      pending.push(...replacedProducerIds(dag, id))
    }
    return false
  })
  return currentOwners.length === 1 ? currentOwners[0] : null
}

/** WO-1864: follow-up regen passes a model change may take to carry linked projected sketch
 *  geometry (and what it feeds) along. One is the ordinary case; the bound only stops a sketch that
 *  projects from a body its own downstream features rebuild from chasing itself. */
export const MAX_PROJECTION_RELINK_ROUNDS = 3

export function sketchIds(dag: FeatureDag): string[] {
  return dag.nodeIds().filter((id) => dag.getNode(id)?.kind === 'sketch')
}

export function profilePickCandidates(dag: FeatureDag, allowedIds: readonly string[]): ProfilePickCandidate[] {
  const allowed = new Set(allowedIds)
  const candidates: ProfilePickCandidate[] = []
  for (const sketchId of sketchIds(dag)) {
    if (!allowed.has(sketchId)) continue
    const node = dag.getNode(sketchId)
    const regions = node?.payload.regions as ProfileRegion[] | undefined
    // The picker helper retains a fallback slot for old call shapes. A modern
    // sketch's deliberate single seed is its first canonical region.
    candidates.push(...profilePickCandidatesForSketch(sketchId, regions?.[0], regions))
  }
  return candidates
}

/** WO INT-4A-R1 (R1.3): node ids whose OWN `consumes` array directly includes
 *  `id` right now -- the SAME genesis-undo helper params/table.ts's
 *  ParameterTable.directConsumersOf already established, needed here because
 *  undoing a node's genesis INSERT removes it from the dag entirely, so
 *  scheduler.markDirty(id) (which requires an existing node) can no longer
 *  reach whoever consumed it; this must be captured BEFORE the removal. */
/** WO UI-8 (BK-42): caller-assigned folder id, same scan-upward discipline as
 *  dialogs/nextId.ts's nextId (a removed folder's id becomes reusable again,
 *  no counter ref to keep in sync). Not a reuse of nextId itself -- that
 *  helper is typed against FeatureDag specifically, and folders are a
 *  deliberately separate store (see doc/folders.ts's file header). */
export function nextFolderId(folders: TreeFolderStore): string {
  let n = 1
  while (folders.hasFolder(`FLD${n}`)) n++
  return `FLD${n}`
}

/** WO SKC-5: a face-plane datum + sketch3d pair share ONE raw id (e.g. "SK2"
 *  namespaced to "datum:SK2"/"sketch3d:SK2" -- see datumPlane.ts/regen.ts),
 *  which dialogs/nextId.ts's plain `dag.has(prefix+n)` scan cannot see (it
 *  only ever checks the BARE id, never the namespaced forms a face sketch
 *  actually inserts) -- reusing it here would silently collide on a second
 *  face-based "New sketch" click (insertNode throwing "already exists" on the
 *  SAME 'SK2' nextId keeps proposing forever, since the bare id was never
 *  taken). Scans past every id whose datum OR sketch3d namespaced form is
 *  already live, in addition to the bare form (so a mixed session with both
 *  rectangle sketches and face sketches never hands out a colliding id to
 *  either flavor). */
export function nextFaceSketchId(dag: FeatureDag): string {
  let n = 1
  while (dag.has(`SK${n}`) || dag.has(`datum:SK${n}`) || dag.has(`sketch3d:SK${n}`)) n++
  return `SK${n}`
}

/** What a construction-plane dialog value stores: the definition and its parent planes, in order.
 *  The offset kind keeps its flip-aware signed distance (see flipAwareOffsetPlaneDistance). */
export function constructionPlaneOf(value: OffsetPlaneDialogValue): { definition: ConstructionPlaneDefinition; parentIds: string[]; axisId?: string } {
  if (value.planeType === 'midplane') {
    return { definition: { kind: 'midplane', flipNormal: value.flipNormal }, parentIds: [value.sourceId, value.secondSourceId ?? ''] }
  }
  if (value.planeType === 'angle') {
    // WO-2222: about an axis datum, the node consumes the axis beside its plane
    const axisId = value.hinge === 'axis' ? value.hingeAxisId : undefined
    return {
      definition: { kind: 'angle', angleDeg: value.angleDeg ?? 0, hinge: value.hinge ?? 'x', flipNormal: value.flipNormal },
      parentIds: [value.sourceId],
      ...(axisId === undefined ? {} : { axisId }),
    }
  }
  return {
    definition: { kind: 'offset', distance: value.flipNormal ? -value.distance : value.distance, flipNormal: value.flipNormal },
    parentIds: [value.sourceId],
  }
}

export const CONSTRUCTION_PLANE_WORD: Record<ConstructionPlaneType, string> = { get offset() { return workbenchText('SolidsWorkbenchPage.offsetPlane2') }, get midplane() { return workbenchText('SolidsWorkbenchPage.midplane') }, get angle() { return workbenchText('SolidsWorkbenchPage.planeAtAngle') } }

/** WO-2222: a construction plane's consumes split into its parent planes and the axis it turns about
 *  (a FeatureDag keeps consumes sorted, so the axis is found by kind, never by position). */
export function constructionPlaneConsumes(dag: FeatureDag, consumes: readonly string[]): { planeIds: string[]; axisId?: string } {
  const axisId = consumes.find((id) => isAxisDatumNode(dag, id))
  return { planeIds: consumes.filter((id) => id !== axisId), ...(axisId === undefined ? {} : { axisId }) }
}

/** WO-2222: the axis datums a Plane at angle can turn about. */
export function axisDatumOptions(dag: FeatureDag): Array<{ id: string; label: string }> {
  return dag.nodeIds().flatMap((id) => {
    const node = dag.getNode(id)
    return node !== undefined && node.kind === 'datum' && isAxisDatumPayload(node.payload) && !dag.isEffectivelySuppressed(id)
      ? [{ id, label: node.payload.name }]
      : []
  })
}

/** WO-2222: a face's geometry for the axis math. The ElementMap's snapshot has a cylinder's axis
 *  direction but only its bounding-box centre; the worker's own snapshot carries the analytic axis
 *  point, so a part-cylinder (a slot end, a half-round) still gets its true axis. Bodies are searched
 *  in the order given (the axis's owners first) and a worker axis that disagrees in direction with
 *  the ElementMap's is not trusted. */
export async function analyticAxisFaceGeometry(client: GeomClient, handles: readonly BodyHandle[], map: ElementMap, faceId: StableId): Promise<AxisFaceGeometry | undefined> {
  const snap = map.snapshotOf(faceId)
  if (snap === undefined || snap.surfaceType === 'plane' || snap.axis === undefined) return snap
  for (const handle of handles) {
    let snaps: Record<StableId, GeometrySnapshot>
    try {
      snaps = await client.snapshotsFor(handle)
    } catch {
      continue
    }
    const runtime = snaps[faceId]
    if (runtime?.axisPoint === undefined || runtime.axis === undefined) continue
    const [ax, ay, az] = runtime.axis
    const cx = ay * snap.axis.z - az * snap.axis.y, cy = az * snap.axis.x - ax * snap.axis.z, cz = ax * snap.axis.y - ay * snap.axis.x
    if (Math.hypot(cx, cy, cz) > 1e-4 * Math.hypot(ax, ay, az) * Math.hypot(snap.axis.x, snap.axis.y, snap.axis.z)) continue
    // WO-2223: the radius too, for a tangent plane
    const radius = typeof runtime.radius === 'number' && Number.isFinite(runtime.radius) && runtime.radius > 0 ? { radius: runtime.radius } : {}
    return { ...snap, axisPoint: { x: runtime.axisPoint[0], y: runtime.axisPoint[1], z: runtime.axisPoint[2] }, ...radius }
  }
  return snap
}

/** WO-2222: the next free axis datum id (AX1, AX2, ...). */
export function nextAxisDatumId(dag: FeatureDag): string {
  let n = 1
  while (dag.has(`datum:AX${n}`)) n++
  return `AX${n}`
}

/** WO-2223: the next free point datum id (PT1, PT2, ...). */
export function nextPointDatumId(dag: FeatureDag): string {
  let n = 1
  while (dag.has(`datum:PT${n}`)) n++
  return `PT${n}`
}

/** WO-2223: where a picked edge meets the Point palette's plane -- a datum plane by id (World
 *  planes and every construction plane), or a clicked flat face when `planeId` is ''. */
export function pointMeetingPlane(dag: FeatureDag, line: PickedLine, planeId: string | undefined, planeFace: PointPlaneFace | undefined): Outcome<PointPick> {
  if (planeId === undefined || planeId === '') {
    if (planeFace === undefined) return { ok: false, message: workbenchText('SolidsWorkbenchPage.pointChooseThePlaneTheEdgeMeetsOrClick') }
    return pointWhereLineMeets(line, { kind: 'face', ...planeFace })
  }
  const base = basePlaneFrame(planeId)
  const node = dag.getNode(planeId)
  const frame = isFinitePlaneFrame(base)
    ? base
    : node !== undefined && isOffsetPlaneDatumPayload(node.payload) && isFinitePlaneFrame(node.payload.lastGoodFrame) ? node.payload.lastGoodFrame : undefined
  if (frame === undefined) return { ok: false, message: workbenchText('SolidsWorkbenchPage.pointThatPlaneHasNotBeenBuiltYetChoose') }
  return pointWhereLineMeets(line, { kind: 'datum', id: planeId, frame, label: featureLabel(dag, planeId) })
}

/** LATER-6: the plane through a picked point, parallel to the datum plane chosen (World XY, a
 *  construction plane...) or, with none chosen, to the flat face clicked. */
export function planeParallelThroughPoint(dag: FeatureDag, point: AxisPickedPoint, planeId: string | undefined, planeFace: PointPlaneFace | undefined): Outcome<PickedPlanePick> {
  if (planeId === undefined || planeId === '') {
    if (planeFace === undefined) return { ok: false, message: planeWaysText('chooseParallel') }
    return planeThroughPointParallel(point, { kind: 'face', ...planeFace })
  }
  const base = basePlaneFrame(planeId)
  const node = dag.getNode(planeId)
  const frame = isFinitePlaneFrame(base)
    ? base
    : node !== undefined && isOffsetPlaneDatumPayload(node.payload) && isFinitePlaneFrame(node.payload.lastGoodFrame) ? node.payload.lastGoodFrame : undefined
  if (frame === undefined) return { ok: false, message: planeWaysText('planeNotBuilt') }
  return planeThroughPointParallel(point, { kind: 'datum', id: planeId, frame, label: featureLabel(dag, planeId) })
}

export function nextReferencePlaneId(dag: FeatureDag): string {
  let n = 1
  while (dag.has(`datum:RP${n}`) || dag.has(`datum:RP${n}-support`)) n++
  return `RP${n}`
}

/** WO UI-5 (mission #2, Operator UX rule "honest refusal surfacing, never a
 *  silent no-op"): the first error/warning diagnostic's structured params,
 *  flattened into one human-readable line -- editFeature's own diagnostics
 *  (DEFEATURE_UNSUPPORTED, params.surfaceType/reason/expected/measured, see
 *  geom-engine.ts's #offsetFaceBoolean) are the SAME shape editfeature.test.ts
 *  asserts against; this never re-parses a message string, only reads the
 *  structured fields already there. */
export function diagnosticsReason(diagnostics: Diag[]): string {
  return plainDiagnosticText(diagnostics)
}

/** WO-2093: what each code means in plain words, for a diagnostic whose params
 *  carry no plain reason of their own. */
export const PLAIN_DIAGNOSTIC_FALLBACK: Record<string, string> = {
  get KERNEL_OP_FAILED() { return workbenchText('SolidsWorkbenchPage.theGeometryEngineCouldNotBuildThisShape') },
  get INVALID_RESULT() { return workbenchText('SolidsWorkbenchPage.theResultWouldNotBeAValidSolid') },
  get FILLET_RADIUS_TOO_LARGE() { return workbenchText('SolidsWorkbenchPage.theFilletDoesNotFitOnThePickedEdges') },
  get CHAMFER_FAILED() { return workbenchText('SolidsWorkbenchPage.theChamferDoesNotFitOnThePickedEdges') },
  get SHELL_FAILED() { return workbenchText('SolidsWorkbenchPage.theShellCouldNotBeBuiltOnThisBody') },
  get DRAFT_FAILED() { return workbenchText('SolidsWorkbenchPage.theDraftCouldNotBeBuiltOnThePicked') },
  get SEW_FAILED() { return workbenchText('SolidsWorkbenchPage.theFacesCouldNotBeJoinedIntoAClosed') },
  get SWEEP_FAILED() { return workbenchText('SolidsWorkbenchPage.theSweepCouldNotBeBuiltAlongThisPath') },
  get LOFT_FAILED() { return workbenchText('SolidsWorkbenchPage.theLoftCouldNotBeBuiltBetweenTheseProfiles') },
  get HOLE_FAILED() { return workbenchText('SolidsWorkbenchPage.theHoleCouldNotBeCutThere') },
  get PATTERN_FAILED() { return workbenchText('SolidsWorkbenchPage.thePatternCouldNotBeBuilt') },
  get SELF_INTERSECTION() { return workbenchText('SolidsWorkbenchPage.theResultWouldRunIntoItself') },
  get OPEN_PROFILE() { return workbenchText('SolidsWorkbenchPage.theSketchProfileIsNotClosed') },
  get REFERENCE_UNRESOLVED() { return workbenchText('SolidsWorkbenchPage.thePickedEdgeOrFaceIsNoLongerOn') },
  get REFERENCE_FALLBACK() { return workbenchText('SolidsWorkbenchPage.thePickedEdgeOrFaceMovedSoTheNearest') },
  get DOMAIN_MISMATCH() { return workbenchText('SolidsWorkbenchPage.thisToolDoesNotWorkOnThisKindOf') },
  get DEFEATURE_UNSUPPORTED() { return workbenchText('SolidsWorkbenchPage.thisFeatureCannotBeRemoved') },
  get CANCELLED() { return workbenchText('SolidsWorkbenchPage.theChangeWasCancelled') },
  get UPSTREAM_FAILED() { return workbenchText('SolidsWorkbenchPage.anEarlierStepInTheModelFailed') },
  get UPSTREAM_REMOVED() { return workbenchText('SolidsWorkbenchPage.anEarlierStepThisOneUsesWasRemoved') },
}

/** WO-2093: internal element ids ("IMP1:step:face#0", "(A∧B)" edge pairs,
 *  "F12:XTR:cap1") mean nothing to the operator -- each becomes "the picked
 *  edge" / "the picked face", and runs of them collapse. */
export function withoutInternalIds(text: string): string {
  // WO-2882: WO-2093's own picked-edge/face wording first; readableInternalIds
  // then names whatever it left, so its collapse rules still see the ids.
  let out = text.replace(/[^\s,;]*[A-Za-z][A-Za-z0-9_.-]*:[A-Za-z][^\s,;]*/g, (token) => {
    const core = token.replace(/[.)]+$/, '')
    const tail = token.slice(core.length).replace(/\)/g, '')
    return (core.includes('∧') || core.includes('^') ? workbenchText('SolidsWorkbenchPage.thePickedEdge') : workbenchText('SolidsWorkbenchPage.thePickedFace')) + tail
  })
  out = out.replace(/\bthe picked (edge|face)(?:, the picked \1)+/g, workbenchText('SolidsWorkbenchPage.thePicked1s'))
  out = out.replace(/\b(?:edges?|faces?|ids?) (the picked (?:edge|face)s?)/g, '$1')
  return readableInternalIds(out)
}

/** WO-2093: the one operator-facing sentence for a refusal -- what could not
 *  be done, where, and what would work -- never a diagnostic code or an
 *  internal id. Reads only the structured params (radius, largestRadius,
 *  reason, ...); the raw diagnostics stay with the caller for the developer
 *  console. */
export function plainDiagnosticText(diagnostics: readonly { code: string; severity: string; params?: Record<string, string | number> }[]): string {
  const diag = diagnostics.find((d) => d.severity === 'error') ?? diagnostics.find((d) => d.severity === 'warning') ?? diagnostics[0]
  if (diag === undefined) return workbenchText('SolidsWorkbenchPage.theGeometryEngineDidNotSayWhy')
  const params = diag.params ?? {}
  // Structured refusal tags keep kernel detail in diagnostics and the short,
  // translatable remedy on the existing Model message surfaces.
  const refusalText = textFor('geometry-refusal.p11-2')
  switch (params.refusal) {
    case 'extrudeTooLong': return refusalText('extrudeTooLong', { limit: String(params.limit) })
    case 'emptyIntersect': return refusalText('emptyIntersect')
    case 'holeCutsNothing': return refusalText('holeCutsNothing')
  }
  const edgeCount = typeof params.edges === 'string' && params.edges !== '' ? params.edges.split(', ').length : 1
  const where = edgeCount === 1 ? workbenchText('SolidsWorkbenchPage.thePickedEdge') : workbenchText('SolidsWorkbenchPage.thePickedEdges', { edgeCount: String(edgeCount) })
  // The answer leads: a narrow tool strip may cut the end of the sentence off.
  if (typeof params.largestRadius === 'number' && typeof params.radius === 'number') {
    return params.largestRadius > 0
      ? workbenchText('SolidsWorkbenchPage.largestRadiusThatFitsMmMmIsTooBig', { largestRadius: String(params.largestRadius), radius: String(params.radius), where: String(where) })
      : workbenchText('SolidsWorkbenchPage.noRadiusFitsOnNotEvenASmallOne', { where: String(where) })
  }
  if (typeof params.largestDistance === 'number' && typeof params.distance === 'number') {
    return params.largestDistance > 0
      ? workbenchText('SolidsWorkbenchPage.largestChamferThatFitsMmMmIsTooBig', { largestDistance: String(params.largestDistance), distance: String(params.distance), where: String(where) })
      : workbenchText('SolidsWorkbenchPage.noChamferFitsOnNotEvenASmallOne', { where: String(where) })
  }
  const reason = params.reason
  if (diag.code !== 'REFERENCE_UNRESOLVED' && typeof reason === 'string' && reason.trim() !== '') {
    return withoutInternalIds(reason.trim())
  }
  return PLAIN_DIAGNOSTIC_FALLBACK[diag.code] ?? workbenchText('SolidsWorkbenchPage.theGeometryEngineCouldNotMakeThisChange')
}

/** WO-1716 audit fix (rule 11): an impossible resize-hole refusal must read
 *  in plain words the operator can act on, never the raw diagnostic code or
 *  its full structured params the way diagnosticsReason() above formats them
 *  (that shape is for the console, not the dialog). Every holeDiameter
 *  refusal packs its plain-English explanation into params.reason
 *  (geom-engine.ts's #editRefusal); this reads only that field. The caller
 *  logs the full diagnostics to console so the technical detail is not lost,
 *  only kept out of the operator-facing message. */
export function resizeHoleRefusalReason(diagnostics: Diag[]): string {
  const diag = diagnostics.find((d) => d.severity === 'error') ?? diagnostics.find((d) => d.severity === 'warning') ?? diagnostics[0]
  if (diag === undefined) return workbenchText('SolidsWorkbenchPage.theGeometryEngineRefusedThisResizeWithoutNamingA')
  return plainDiagnosticText([diag])
}

/** WO UI-13B: same shape as diagnosticsReason above, but for RegenDiagnostic
 *  (Diag | RegenDiag -- scheduler.ts's status.ts union) rather than a bare
 *  Diag[] -- the console-event wiring below reads a feature's post-fullResync
 *  scheduler.diagnosticsOf(id), which can carry either shape. */
export function upperFirst(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

export function regenDiagnosticsReason(diagnostics: { code: string; severity: string; params?: Record<string, string | number> }[]): string {
  return plainDiagnosticText(diagnostics)
}

/** WO-2868 (sweep H2): a tree row's tooltip reads the same plain sentence the
 *  console does, never the bare code. */
export function treeDiagnosticText(diagnostics: { code: string; severity: string; params?: Record<string, string | number> }[]): string {
  return upperFirst(regenDiagnosticsReason(diagnostics))
}

/** WO-2868: a row that only failed because an earlier one did. Its reason is
 *  the earlier row's, so rolling forward names that one, not every row after. */
export function failedOnlyUpstream(diagnostics: readonly { code: string }[]): boolean {
  return diagnostics.length > 0 && diagnostics.every((d) => d.code === 'UPSTREAM_FAILED' || d.code === 'UPSTREAM_REMOVED')
}

/** WO-2865: a Shell refusal in shop words with what to try. The kernel's own
 *  sentences ("shell kernel stopped while constructing inward offsets for 5
 *  retained face(s)...") ran past the strip with no next step. Each kernel
 *  case below is one of geom-engine.ts's SHELL_FAILED reasons; anything else
 *  keeps the shared plain text. */
export function shellRefusalReason(diagnostics: { code: string; severity: string; params?: Record<string, string | number> }[]): string {
  const diag = diagnostics.find((d) => d.code === 'SHELL_FAILED')
  const reason = typeof diag?.params?.reason === 'string' ? diag.params.reason : ''
  const thickness = diag?.params?.thickness
  if (diag === undefined || typeof thickness !== 'number') return regenDiagnosticsReason(diagnostics)
  const mm = String(+thickness.toFixed(3))
  if (reason.startsWith('shell kernel stopped')) {
    const formOrder = reason.includes('Shell the form before that cut') ? workbenchText('SolidsWorkbenchPage.shellFormBeforeCut') : ''
    return workbenchText('SolidsWorkbenchPage.shellWallsCouldNotOffset', { mm }) + formOrder
  }
  if (reason.includes('no meaningful hollow')) return workbenchText('SolidsWorkbenchPage.shellNoHollow', { mm })
  if (reason.includes('could not trace')) return workbenchText('SolidsWorkbenchPage.shellUntraceableFaces', { mm })
  return regenDiagnosticsReason(diagnostics)
}

export function directConsumersOf(dag: FeatureDag, id: string): string[] {
  const out: string[] = []
  for (const nid of dag.nodeIds()) {
    const node = dag.getNode(nid)
    if (node !== undefined && node.consumes.includes(id)) out.push(nid)
  }
  return out
}

/** Returns the transitive producer closure that must precede `nodeId`. */
export function upstreamFeatureIds(dag: FeatureDag, nodeId: string): Set<string> {
  const upstreamIds = new Set<string>()
  const pendingIds = [...(dag.getNode(nodeId)?.consumes ?? [])]
  while (pendingIds.length > 0) {
    const upstreamId = pendingIds.pop()!
    if (upstreamIds.has(upstreamId)) continue
    upstreamIds.add(upstreamId)
    pendingIds.push(...(dag.getNode(upstreamId)?.consumes ?? []))
  }
  return upstreamIds
}

/** P2-15 (owner 11-22, #1860): makeHole's refusals that mean "the face this Hole was placed on is
 *  no longer there" (an earlier step removed it, or moved it off the placement) -- the same sort
 *  holePattern.ts's holeFailureKind makes. A broken reference to repair, not a kernel failure. */
export function holeLostItsFace(diagnostics: readonly { code: string; params?: Record<string, string | number> }[]): boolean {
  return diagnostics.some((d) => d.code === 'HOLE_FAILED' && typeof d.params?.reason === 'string'
    && /does not exist on this body|OUTSIDE its trimmed boundary|does not lie on face/.test(d.params.reason))
}

/** Keep the reference-repair status while retaining a specific placement
 * refusal for the Model card. A no-cut hole must not become "face is gone". */
export function holeReplayResult(result: OpResult, face: StableId): OpResult {
  if (result.ok || !holeLostItsFace(result.diagnostics)) return result
  const source = result.diagnostics.find((d) => d.code === 'HOLE_FAILED')
  return { ...result, diagnostics: [{
    code: 'REFERENCE_UNRESOLVED', severity: 'error', params: {
      id: face, ...(source?.params?.refusal === 'holeCutsNothing' ? { refusal: 'holeCutsNothing' } : {}),
    },
  }] }
}

