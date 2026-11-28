// WO-3300 (UI M2 W2-7a): basic constants, colours and plane helpers of the workbench.
// Moved verbatim from the Model workbench page (SolidsWorkbenchPage.tsx) by the scene runtime split.
import { type DagNodeInput, type CommandHistoryCheckpoint, FeatureDag, type FeatureStatus, parseStableId, vertexId } from '../../../doc'
import type { Vec3, PlaneDef, StableId, GeometrySnapshot as ElementGeometrySnapshot } from '../../../geom/geom-service'
import { textFor } from '../../../i18n'
import type { Sketch as CamSketch } from '../../../lib/sketch/sketcher'
import { type PlaneFrame, worldToLocal, type Sketch3dExternalRef, isOffsetPlaneDatumPayload } from '../../../sketch3d'
import { type BodyPresentationPair, SelectionState, type RayLike, type CachedBody } from '../../../viewport3d'
import type { RGB } from '../appearance'
import { type DraftFaceFrame, draftFaceNormalPlane } from '../dialogs/dressUpGeometry'
import { BASE_PLANE_BY_NODE_ID, BASE_PLANE_LABELS, basePlaneFrame } from '../workbench/basePlanes'
import type { FaceSketchSeed } from '../workbench/faceSketchSeed'
import * as THREE from 'three'

export const workbenchText = textFor('sketch-and-model-workbench')
export const mirrorText = textFor('body-mirror.wo3244')
export const mirrorCopyText = textFor('body-mirror-copy.wo3245')
export const bodyCopiesText = textFor('body-copies.wo3246')
export const featurePatternText = textFor('feature-pattern.wo3247')
export const cutPatternText = textFor('feature-pattern-cut.wo3248')
export const circularPatternText = textFor('feature-pattern-circular.wo3249')
export const sweepPathText = textFor('sweep-path.wo3230')

// WO-2432: the feature tree and the viewport sit either side of the shared
// drag bar. 280 is the tree's long-standing width (--panel-left-w); the bounds
// are the CAM shell's left-panel range; the viewport keeps room for its tool rail.
export const WORKBENCH_LEFT_PANEL_KEY = 'workbench-left-panel'
export const WORKBENCH_LEFT_PANEL_DEFAULT = 280
export const WORKBENCH_LEFT_PANEL_MIN = 220
export const WORKBENCH_LEFT_PANEL_MAX = 460
export const WORKBENCH_VIEWPORT_MIN = 480

export const Z_AXIS = { origin: { x: 0, y: 0, z: 0 }, dir: { x: 0, y: 0, z: 1 } }

/** WO UI-5-R2: sentinel thrown by paintPreviewBodyGuarded's tessellate
 *  wrapper the instant it detects the push/pull generation has moved on
 *  (cancel/commit fired) -- aborts progressiveTessellate BEFORE its next
 *  cache.ingest/onPaint runs. Never inspected by value (the catch decides by
 *  re-reading the generation), it exists only to unwind the in-flight
 *  progressive pass without painting.
 *  WO UI-14A (BK-87 fold-in, UI-5.audit.json note finding): this is a
 *  MODULE-LEVEL SINGLETON, not allocated per preview frame -- deliberate
 *  (zero allocation on a hot progressive-tessellation path), but its `stack`
 *  is therefore captured once at module init, not at the aborted paint's own
 *  call site; never log/inspect .stack off this value. If a future change
 *  needs to distinguish this sentinel from a genuine same-shaped Error,
 *  compare by identity (`err === STALE_PREVIEW_PAINT`), never by message/
 *  stack -- correctness here never depends on that today (the catch decides
 *  purely by re-reading the generation). */


export type MeshPair = BodyPresentationPair

export interface BodyInteractionPresentation {
  key: string
  object: THREE.Object3D
}

export const RESTING_SELECTION = new SelectionState()

export function bodyColorToHex(color: RGB): string {
  const channel = (value: number): string =>
    Math.round(Math.max(0, Math.min(1, value)) * 255).toString(16).padStart(2, '0')
  return `#${channel(color[0])}${channel(color[1])}${channel(color[2])}`
}

export function bodyColorFromHex(color: string | undefined): RGB | undefined {
  if (color === undefined || !/^#[0-9a-f]{6}$/i.test(color)) return undefined
  const packed = Number.parseInt(color.slice(1), 16)
  return [
    ((packed >> 16) & 0xff) / 255,
    ((packed >> 8) & 0xff) / 255,
    (packed & 0xff) / 255,
  ]
}

/** GEO-18: recover the picked face's real world-space frame from the same
 *  painted mesh/ray path Push/Pull and Hole already use. No +Z fallback:
 *  callers can surface an unavailable/degenerate frame honestly. */
export function draftFaceFrameFromMesh(meshPair: MeshPair | undefined, ray: RayLike, origin: Vec3): DraftFaceFrame | undefined {
  if (meshPair === undefined) return undefined
  const raycaster = new THREE.Raycaster()
  raycaster.set(
    new THREE.Vector3(ray.origin.x, ray.origin.y, ray.origin.z),
    new THREE.Vector3(ray.direction.x, ray.direction.y, ray.direction.z).normalize(),
  )
  const [intersection] = raycaster.intersectObject(meshPair.mesh, false)
  const localNormal = intersection?.face?.normal
  if (localNormal === undefined) return undefined
  const worldNormal = localNormal.clone().transformDirection(meshPair.mesh.matrixWorld).normalize()
  const frame: DraftFaceFrame = {
    origin: { x: origin.x, y: origin.y, z: origin.z },
    normal: { x: worldNormal.x, y: worldNormal.y, z: worldNormal.z },
  }
  const resolved = draftFaceNormalPlane(frame, false, 0)
  return resolved.ok ? frame : undefined
}

/** The ambient roots are also the synchronous ownership token for the
 *  base-plane pick transaction. React state schedules the visible mode, but
 *  already-queued DOM callbacks must be able to refuse immediately after an
 *  exit, before the next render installs fresh closures. Keeping that token
 *  on the canonical ambient-root map gives the picker one long-lived owner
 *  without introducing a second mode store. */
export type AmbientGenesisGlyphMap = Map<string, THREE.Object3D> & { basePlanePickActive: boolean }

export function createAmbientGenesisGlyphMap(): AmbientGenesisGlyphMap {
  return Object.assign(new Map<string, THREE.Object3D>(), { basePlanePickActive: false })
}

export function basePlanePickReadout(nodeId: string): string {
  const kind = BASE_PLANE_BY_NODE_ID[nodeId]
  return kind === undefined ? workbenchText('SolidsWorkbenchPage.unknownBasePlane') : workbenchText('SolidsWorkbenchPage.plane3', { value1: String(BASE_PLANE_LABELS[kind]) })
}

/** WO SKC-5: this page's sketch interaction state -- distinct from
 *  `DialogState` (a modal) because plane/face targeting is an in-viewport
 *  click-to-pick interaction, never a dialog. Fresh face entry belongs to
 *  the unified 'pick-base-plane' mode; 'pick-face' remains only for Q5's
 *  minimal reattach and re-points an EXISTING degraded datum.
 *
 *  WO SKC-15C (THE SEVERING): the 'editing' kind is GONE. It was the old inline sketch3d draw
 *  machine (stepDrawTool/pickGrabTarget, a select+line+circle+arc toolbar of this page's own) that
 *  Operator rejected in T-SKC-PARITY. SKC-15B mounted THE Sketcher package alongside it for
 *  free-sketch entry; this WO routes sketch-on-face and sketch RE-ENTRY through the same mount and
 *  deletes the inline machine outright. There is now exactly ONE sketch draw machine reachable
 *  from this page, and no file in which a second one could be written -- which is the property
 *  src/tests/model3d/oneWorkbenchSketchPointerOwner.test.ts asserts. */
export type SketchMode =
  | { kind: 'none' }
  | { kind: 'pick-base-plane' }
  | { kind: 'pick-face'; forDatumId: string }
  /**
   * THE MOUNT: a live session of the self-contained Sketcher package (src/lib/sketch/sketcher/**)
   * on a plane. `planeNodeId` is a base-plane genesis node (free sketch) or a face-plane datum
   * (sketch on face) -- the session does not care which, because a plane is a `PlaneFrame` and
   * both kinds of node resolve to one.
   */
  | { kind: 'package'; sketchNodeId: string; planeNodeId: string }

/** Half-extent (mm) the normal-to-plane camera framing falls back to when the sketch has no
 *  geometry to size itself off -- a fresh base-plane sketch. Matches `genesisGlyphs.PLANE_SIZE_MM` (the plane sits in the positive corner, 0..40),
 *  so entering a sketch on XY frames exactly the plane glyph the tree row already showed. */
export const DEFAULT_SKETCH_SIZE_HINT_MM = 40

/** WO UI-17 (criterion 8): the sketch-plane grid's side length -- "sized
 *  sensibly to the view": generously past the session's own size hint (the
 *  normal-to-plane framing radius) with a floor comfortably beyond the base
 *  plane glyph, so the grid always reads as the working plane rather than a
 *  postage stamp under the geometry. */
export function sketchGridSizeMm(sizeHintMm: number | undefined): number {
  return Math.max(200, (sizeHintMm ?? DEFAULT_SKETCH_SIZE_HINT_MM) * 5)
}

/** Read-only framing measurement for a picked face. It reads face triangles rather than boundary
 * extraction, so fresh entry cannot trigger a legacy projection refusal merely to size the view. */
export function faceSketchSizeHintMm(body: CachedBody, faceId: string, frame: PlaneFrame): number {
  const positions = body.geometry.getAttribute('position')
  const index = body.geometry.getIndex()
  if (positions === undefined || index === null) return DEFAULT_SKETCH_SIZE_HINT_MM

  let radiusMm = 0
  let found = false
  for (let triangle = 0; triangle < body.triFace.length; triangle++) {
    if (body.faceIds[body.triFace[triangle]] !== faceId) continue
    for (let corner = 0; corner < 3; corner++) {
      const vertex = index.getX(triangle * 3 + corner)
      const point = { x: positions.getX(vertex), y: positions.getY(vertex), z: positions.getZ(vertex) }
      if (![point.x, point.y, point.z].every(Number.isFinite)) return DEFAULT_SKETCH_SIZE_HINT_MM
      const local = worldToLocal(frame, point)
      if (![local.x, local.y].every(Number.isFinite)) return DEFAULT_SKETCH_SIZE_HINT_MM
      radiusMm = Math.max(radiusMm, Math.hypot(local.x, local.y))
      found = true
    }
  }
  return found && Number.isFinite(radiusMm)
    ? Math.max(DEFAULT_SKETCH_SIZE_HINT_MM / 4, radiusMm)
    : DEFAULT_SKETCH_SIZE_HINT_MM
}

/**
 * WO SKC-15C: the argument of `beginPackageSketch` -- THE one entry into a sketch session.
 *
 * `create` mints the sketch node (through CommandHistory, so it appears in the tree and Ctrl+Z takes
 * it back out); `reopen` binds an existing one. Both then run the identical mount, so a re-entered
 * sketch and a fresh one cannot behave differently.
 */
export type PackageSketchEntry =
  | {
      mode: 'create'
      /** Raw sketch id (`SKn`); the node id is `sketch3dNodeId(rawSketchId)`. */
      rawSketchId: string
      planeNodeId: string
      frame: PlaneFrame
      /** Owning Layer2D name. Display-only here; the workbench has no 2D layer panel. */
      layerId: string
      /** Legacy compatibility seed. Fresh face entry deliberately passes neither this nor refs. */
      seed?: FaceSketchSeed
      externalRefs?: Sketch3dExternalRef[]
      sizeHintMm?: number
      /**
       * Whether creating the node goes through `CommandHistory` (one Ctrl+Z takes the sketch back
       * out) or is inserted directly.
       *
       * THIS ASYMMETRY IS INHERITED, NOT INVENTED, and SKC-15C preserves it deliberately rather than
       * silently changing user-facing undo behavior inside a severing WO:
       *
       *   free sketch (base plane)  TRUE.  SKC-15B's `beginPackageSketch` created the node through
       *                                    `history.execute(createFeatureCommand(...))`.
       *   sketch on face            FALSE. SKC-5's entry called `commitSketch3dDocument`, which
       *                                    inserts straight into the DAG. Its own comment states the
       *                                    intent: "the fresh sketch-on-face ENTRY path ... is
       *                                    INTENTIONALLY not undo-tracked (creating the node at all
       *                                    isn't a per-gesture edit)". `SolidsWorkbenchPage.sketchOnFaceDegrade.test.tsx`
       *                                    depends on it: it presses Undo ONCE and expects the
       *                                    EXTRUDE to disappear.
       *
       * WO UI-16 (Q-14, Operator-answered 2026-07-10, choice=composite): the honest end state SKC-15C's
       * comment above predicted is now built. A face entry sets `undoable: true` AND `datumInput`
       * (the freshly-built, not-yet-inserted datum node -- see handleCanvasClick), and beginPackageSketch
       * below bundles [createFeatureCommand(datumInput), createFeatureCommand(sketch input)] into ONE
       * CompositeCommand. Ctrl+Z now removes both together; no intermediate orphan-plane state is
       * reachable via undo. The plain (non-face) base-plane entry (beginBasePlaneSketch) never sets
       * `datumInput` -- its own undo granularity (one sketch node, no datum) is UNCHANGED.
       */
      undoable: boolean
      /** WO UI-16 (Q-14): set ONLY by the fresh (non-reattach) sketch-on-face entry -- the freshly
       *  built (not-yet-inserted) face-plane datum node this sketch's plane belongs to. Present ⇒
       *  `undoable` must be true, and beginPackageSketch bundles this datum's own createFeatureCommand
       *  with the sketch's into ONE CompositeCommand instead of inserting the sketch alone. */
      datumInput?: DagNodeInput
    }
  | { mode: 'reopen'; sketchNodeId: string; planeNodeId: string; frame: PlaneFrame; sizeHintMm?: number }

export type PackageSketchEntrySnapshot = {
  nodeId: string
  created: boolean
  originalSketch: CamSketch
  history: CommandHistoryCheckpoint
  datumNodeId?: string
}

/**
 * Charter item 3, applied to the plane itself. A `PlaneFrame` whose normal or xDir carries a NaN (a
 * degenerate face, a datum whose regen failed halfway) places every sketch coordinate derived from
 * it at NaN -- and `NaN > tol` is false in BOTH directions, so no snap guard, no picking tolerance
 * and no profile validator downstream would ever object. A zero-length normal is the same failure
 * with finite numbers. Both are refused HERE, at the accept point, before a session opens.
 */
export function isFinitePlaneFrame(frame: PlaneFrame | undefined): frame is PlaneFrame {
  if (frame === undefined) return false
  const vs = [frame.origin, frame.normal, frame.xDir]
  for (const v of vs) {
    if (v === undefined || v === null) return false
    if (!Number.isFinite(v.x) || !Number.isFinite(v.y) || !Number.isFinite(v.z)) return false
  }
  const nLen = Math.hypot(frame.normal.x, frame.normal.y, frame.normal.z)
  const xLen = Math.hypot(frame.xDir.x, frame.xDir.y, frame.xDir.z)
  return nLen > 1e-9 && xLen > 1e-9
}

/** Resolve a tree datum to the plain plane contract consumed by extrude.
 * A retained frame belongs to display/repair only after current replay fails;
 * requiring status here keeps persisted payloads from bypassing picker UX. */
export function extrudePlaneDef(dag: FeatureDag, nodeId: string, status: FeatureStatus): PlaneDef | undefined {
  const base = basePlaneFrame(nodeId)
  if (isFinitePlaneFrame(base)) return { origin: base.origin, normal: base.normal, xDir: base.xDir }
  const node = dag.getNode(nodeId)
  if (node?.degraded === true || isUnresolvedPlaneStatus(status)) return undefined
  const payload = node !== undefined && isOffsetPlaneDatumPayload(node.payload) ? node.payload : undefined
  return payload !== undefined && isFinitePlaneFrame(payload.lastGoodFrame)
    ? { origin: payload.lastGoodFrame.origin, normal: payload.lastGoodFrame.normal, xDir: payload.lastGoodFrame.xDir }
    : undefined
}

/** Convert the bridge's transient adjacent-edge vertex token into the stable
 * adjacent-FACE-set id the document/kernel contract requires. Malformed seam
 * or orphan edges fail closed instead of becoming a persisted pseudo-id. */
export function stableVertexIdFromEdges(edgeIds: readonly StableId[]): StableId | undefined {
  const faces = new Set<StableId>()
  for (const edgeId of edgeIds) {
    const parsed = parseStableId(edgeId)
    if (parsed.kind !== 'edge' || parsed.operands.length !== 2) return undefined
    if (parsed.operands.some((operand) => operand.isSeam || operand.isOrphan)) return undefined
    for (const operand of parsed.operands) faces.add(operand.raw)
  }
  return faces.size >= 2 ? vertexId([...faces]) : undefined
}

/** Offset-plane hover feedback must fail closed before the async datum probe:
 *  only a snapshot that can form a finite planar frame may look clickable. */
export function isEligibleOffsetPlaneFaceSnapshot(snapshot: ElementGeometrySnapshot | undefined): boolean {
  if (snapshot?.surfaceType !== 'plane' || snapshot.normal === undefined) return false
  const vectors = [snapshot.centroid, snapshot.normal]
  if (vectors.some((vector) => !Number.isFinite(vector.x) || !Number.isFinite(vector.y) || !Number.isFinite(vector.z))) return false
  return Math.hypot(snapshot.normal.x, snapshot.normal.y, snapshot.normal.z) > 1e-9
}

/** A retained last-good frame is display/repair state, not authority to start
 * a new sketch after the datum's current replay failed. */
export function isUnresolvedPlaneStatus(status: FeatureStatus): boolean {
  return status === 'failed' || status === 'degraded'
}

/** WO SKC-15C-R1 (M3): exact component equality of two plane frames. Used by `recomputeSketchProfile`
 *  to detect that the plane MOVED across its extract await -- a profile computed against a frame the
 *  plane has since left would place a real body in the wrong spot with nothing red. Exact (not
 *  tolerant): the frame object is recomputed from the same datum each pass, so an unchanged plane
 *  yields bit-identical components, and any genuine move is a different number. */
export function framesEqual(a: PlaneFrame, b: PlaneFrame): boolean {
  const eq = (u: { x: number; y: number; z: number }, v: { x: number; y: number; z: number }): boolean =>
    u.x === v.x && u.y === v.y && u.z === v.z
  return eq(a.origin, b.origin) && eq(a.normal, b.normal) && eq(a.xDir, b.xDir)
}
