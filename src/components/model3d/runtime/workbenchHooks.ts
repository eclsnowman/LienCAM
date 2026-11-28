// WO-3300 (UI M2 W2-7a): the window.__solidsWorkbenchHooks test and probe surface.
// Moved verbatim from the Model workbench page (SolidsWorkbenchPage.tsx) by the scene runtime split.
import { FeatureDag, CommandHistory, RegenScheduler, ElementMap, ParameterTable, type RegenPassResult } from '../../../doc'
import type { GeomClient } from '../../../geom'
import type { BodyHandle, Diag, StableId } from '../../../geom/geom-service'
import type { FeatureResultSelection } from '../../../lib/geometry/partFeatureBinding'
import { GeomBridgeSession, type PickHit, type CachedBody } from '../../../viewport3d'
import { AppearanceStore } from '../appearance'
import type { DebugSceneExport } from '../debugScene'
import type { DepthClipProbe } from '../sceneRuntime'
import type { MeshExportQuality } from '../modelStlExport'
import type { StlModelFeature } from '../workbench/stlModelBody'
import type { FeatureTreeEditEntry } from '../tree'
import { VisibilityStore, type PristineGeometrySnapshot } from '../visibility'
import * as THREE from 'three'

/** Test/screenshot-driver seam (WO INT-4A), same spirit as Lab3DView's
 *  window.__lab3dTestHooks and UI4Demo's window.__ui4Hooks: lets a headless
 *  driver (or a wiring test) reach the live document/kernel state directly
 *  instead of simulating pixel-perfect mouse coordinates for every op. */
export interface SolidsWorkbenchHooks {
  dag: FeatureDag
  history: CommandHistory
  scheduler: RegenScheduler
  /** WO INT-14-R1: the live ElementMap -- same "reach live state rather than
   *  reverse-engineer it" contract as `dag`/`scheduler` above. The persistent-
   *  naming guarantee is a fact ABOUT this map (does a historical id still
   *  resolve to its survivor after a save/load?), and it is not observable from
   *  the dag alone: a lost reference and a healthy one differ only in what the
   *  map can still reach. The lineage round-trip test asserts on resolve() here. */
  map: ElementMap
  client: GeomClient
  /** WO-3202: the Model Item this mount holds; a body id is read through
   *  these hooks only for this item (two items may share a raw body id). */
  modelItemId: string
  /** WO-3202: the shared-result binding behind the latest Resize Hole
   *  selection (token + common feature), or null before the first one. */
  getResizeHoleFeatureSelection(): FeatureResultSelection | null
  getBodyHandle(featureId: string): BodyHandle | undefined
  /** Test seam for exact committed/preview presentation visibility. */
  getBodyPresentationVisible(featureId: string): boolean | undefined
  /** Current Bodies-row names and visibility; read live when the Export window opens. */
  getExportBodies?(): { id: string; name: string; mesh: boolean; visible: boolean }[]
  /** The part view right-click: pick what is under the cursor the way a plain left click does
   *  (a face selects its body; empty space clears). Present only while no tool or pick mode is armed. */
  selectAt?(clientX: number, clientY: number): Promise<void>
  exportStep(featureIds: string[]): Promise<ArrayBuffer>
  /** WO MODEL-WORKSPACE-STL-EXPORT: same feature-id -> BodyHandle -> bytes
   *  contract as exportStep above, but re-tessellates each visible body at
   *  DISPLAY_TESS_QUALITY and composes a deterministic binary STL. Missing
   *  handles fail loud with the feature ids rather than silently dropping a
   *  body. */
  exportStl(featureIds: string[], quality?: MeshExportQuality): Promise<ArrayBuffer>
  /** Same live body tessellation and eligibility as STL, packaged by the existing 3MF writer. */
  export3mf(featureIds: string[], quality?: MeshExportQuality): Promise<ArrayBuffer>
  /** WO-3351: triangle count and binary-STL bytes an STL/3MF export of these
   *  bodies writes at `quality` (Standard = display tessellation = today's
   *  file; Fine/Finest = size-relative chord, 1 micron floor), shown to the
   *  operator before saving. */
  exportMeshSize(featureIds: string[], quality: MeshExportQuality): Promise<{ triangleCount: number; stlBytes: number }>
  /** WO UI-5: same "reach live viewport state instead of simulating
   *  pixel-perfect mouse coordinates" contract this interface's own header
   *  comment already claims -- a real-browser evidence/smoke script has no
   *  other way to know where a body's top face landed on screen. Reads the
   *  body's cached tessellation bounding box (XY center, max Z) -- exact for
   *  the flat-topped extrude/box shapes this WO's evidence capture uses. */
  getBodyTopPoint(featureId: string): { x: number; y: number; z: number } | undefined
  /** WO UI-5: delegates to the live SceneRuntime's own projectToCanvas
   *  (same camera the real pick path reads from) -- lets a driver turn a
   *  world point (e.g. getBodyTopPoint's result) into a real canvas pixel
   *  to click. */
  projectToCanvas(point: { x: number; y: number; z: number }): { x: number; y: number } | null
  /** WO-1935: read-only view of the STL shown as a mesh-backed body (null =
   *  none) - which edge sets are showing and which whole feature is picked, so
   *  a capture driver can prove the picture it takes. */
  getStlBody?(): {
    geoId: string
    featureCount: number
    /** WO-3407 (main): the recognised blend targets, read off the worker-built model */
    blendTargets: StlModelFeature['target'][]
    triangleEdgesVisible: boolean
    outlineEdgesVisible: boolean
    selectedFeatureId: string | null
    selectedFacetCount: number
    hoveredFacetCount: number
    /** WO-1936: facets of the edit preview on show (0 = none) */
    previewFacetCount: number
  } | null
  /** WO UI-5-R2: a content hash of the OWNER MESH's live position-attribute
   *  buffer -- the actual BufferGeometry three.js is rendering
   *  (meshesRef), NOT the GeometryCache entry getBodyTopPoint reads. The
   *  stale-preview race tests assert on THIS (per the R2 order: "geometry
   *  BUFFER CONTENT ... not top-Z, not handle identity") so a stale paint
   *  that swaps the mesh's geometry is caught by a changed hash even when
   *  the top-Z happens to coincide. Undefined until the owner mesh mounts. */
  getBodyGeometryHash(featureId: string): string | undefined
  /** WO UI-13B: UI-4 panel suite test/screenshot-driver seam, same spirit as
   *  the rest of this interface -- exposes the appearance/visibility stores
   *  directly so a test can assert on STATE (e.g. appearanceStore.faceColor)
   *  rather than reverse-engineering picked-face ids from the real kernel's
   *  own tessellation vertex layout (unlike the mock-fixture UI4Demo tests,
   *  which can hardcode a vertex index). */
  appearanceStore: AppearanceStore
  visibilityStore: VisibilityStore
  paramTable: ParameterTable
  /** WO UI-13B: true once `featureId` has been synced into the UI-4 bridge
   *  session's OWN tessellation cache (see bridgeSessionRef's doc comment) --
   *  a test driving Measure/Appearance picks right after arming the tool
   *  must wait for this (the sync is async: a real tessellate() call) before
   *  firing a canvas click, or the pick resolves against an empty cache. */
  hasBridgeBody(featureId: string): boolean
  /** WO SKC-15C-R1 (M3) test seam: run THE shared profile recomputation for `nodeId` -- the exact
   *  function Finish and regen both call -- and return its diagnostics. Paired with
   *  `__setProfileRecomputeGate` (module export) it lets a test order two recomputations to construct
   *  the stale-continuation interleave the audit built: pause pass A mid-extract, land a concurrent
   *  same-node commit, run pass B fresh, then release A and prove A refuses to publish its stale
   *  result. There is no other injectable seam into this async accept point. */
  recomputeSketchProfile(nodeId: string): Promise<Diag[]>
  /** WO UI-15 test/screenshot-driver seam: 'none' | 'hovered' | 'selected' for `id`, read straight
   *  off the SAME SelectionState instance applyFaceHighlights/applyEdgeHighlights paint from for the
   *  three armed pick paths (push-pull/dress-up/sketch-on-face) -- see pickHighlightSelectionRef's own
   *  doc comment. Lets a test assert hover/B3-selected state without reverse-engineering the real
   *  occt-wasm kernel's own tessellation vertex layout (unlike the mock-fixture Lab3DView tests, which
   *  can hardcode a known vertex index against a fixed fake fixture). */
  getPickHighlightState(id: StableId): 'none' | 'hovered' | 'selected'
  /** Regression seam for transactional interaction restoration. It writes the
   *  same SelectionState that dress-up picking snapshots, so tests can seed a
   *  distinct pre-session selection and hover without inventing ray geometry. */
  setPickHighlightState(selected: StableId[], hovered: StableId | null): void
  /** WO UI-16 test seam: the page's OWN fullResync (dirty-mark `roots`, run a regen pass, resync
   *  viewport/tree/dagVersion) -- lets a test that mutates `dag`/`history` directly (bypassing a UI
   *  affordance that no longer reaches the exact DAG state it needs, e.g. Q-14's composite-undo
   *  reordering history) drive the SAME resync any UI-triggered mutation already goes through, rather
   *  than reimplementing it. */
  fullResync(roots?: string[]): Promise<RegenPassResult>
  /** WO UI-53 test/screenshot seam: reads the exact sketchLinesRef entry the
   *  resync gate owns, so evidence can assert absence rather than infer it
   *  from a screenshot or a broad scene-object count. */
  hasSketchOutline(sketchId: string): boolean
  /** WO UI-16 (BK-114) test seam: the live UI-4 bridge session -- lets a test spy on its OWN `pick`
   *  method (`vi.spyOn(hooks().bridgeSession, 'pick')`) to prove Measure's pointer-move dispatch
   *  (useMeasureSession's handlePointerMove -> resolvePick -> session.pick) never fires while a
   *  push-pull/dress-up/sketch-pick mode is armed -- push-pull's own hover (handlePickHover) calls
   *  pickAcrossBodies directly and NEVER calls session.pick, so a zero-call assertion here is a
   *  structural, not inferred, proof of exclusive routing. Undefined only before the boot effect runs. */
  bridgeSession: GeomBridgeSession | undefined
  /** WO UI-16 (BK-114) test seam: every live face StableId on `featureId`'s cached body (order
   *  matches `CachedBody.faceIds`, i.e. `getBodyFaceColorSample`'s own triangle scan order) --
   *  lets a test pick a face OTHER than the one under test to prove a repaint did NOT tint the
   *  whole body (the pickModeArmed body-tint gate's exact failure mode -- see below). */
  getBodyFaceIds(featureId: string): string[] | undefined
  /** UI-107 regression seam: live selectable edge ids on the cached owner
   * body, used to prove edit reselection changes the Fillet payload. */
  getBodyEdgeIds(featureId: string): string[] | undefined
  /** WO UI-16 (BK-114) test seam: the RENDERED vertex color (0-1 RGB, THREE's vertex-color
   *  convention) of the first triangle belonging to `faceId` on `featureId`'s cached body -- reads
   *  the SAME `color` BufferAttribute applyFaceHighlights/applyBodyHighlight
   *  (src/viewport3d/highlight.ts) write, not SelectionState (getPickHighlightState reads the
   *  latter -- a correct SelectionState with a repaint bug downstream would still pass that probe).
   *  Undefined if the body/face/attribute isn't live yet. */
  getBodyFaceColorSample(featureId: string, faceId: StableId): readonly [number, number, number] | undefined
  /** Regression seam for the per-edge color buffer on the currently rendered
   *  resting topology object. Shaded native lines alias the cache geometry;
   *  topology-only wireframe copies it into LineSegmentsGeometry. Hover and
   *  selection feedback now use separate interaction overlays, so this probe
   *  verifies transport synchronization rather than interaction color. */
  getBodyEdgeColorSample(featureId: string, edgeId: StableId): readonly [number, number, number] | undefined
  /** Actual modeled-body material state. Whole-body selection is intentionally
   *  a material tint, not a vertex-color rewrite or coplanar duplicate mesh. */
  getBodyMaterialSnapshot(featureId: string): {
    color: number
    vertexColors: boolean
    opacity: number
    transparent: boolean
  } | undefined
  /** Shared interaction objects actually attached beneath the rendered body.
   *  Resting face/edge vertex colors deliberately do not encode these states. */
  getBodyInteractionSnapshot(featureId: string): Array<{
    kind: string
    variant?: 'hovered' | 'selected'
    color: number | null
    depthTest: boolean
    linewidth?: number
    resolution?: readonly [number, number]
    clippingPlaneCount: number
  }>
  /** WO SKC-17 (BK-123(1)) test/CONTROL seam: read the live workbench sketch-session selection
   *  (sketchSessionStore.selectedIds) -- lets a real-browser probe assert an exact selected-count
   *  right after a gesture (a real marquee drag), independent of any DOM-visible signal. */
  getSketchSelectedIds(): string[]
  /** WO SKC-17 (BK-123(1)) CONTROL seam: select entities BY ID, bypassing pick/marquee geometry
   *  entirely (routes through workbenchSketchDocumentPort.setSelection, the SAME seam the package's
   *  own click/marquee handling commits through -- see workbenchSketchDocumentPort.ts member 7). Lets
   *  a probe prove the rail Delete + Ctrl+Z chain works from a selection made ANY way, decoupled from
   *  whether a real marquee drag is geometrically reliable at a given screen position. */
  setSketchSelectedIds(ids: string[]): void
  /** WO UI-18-R2 (Item 1) test seam: the tree/rail Edit... resolver itself -- lets a domain-census
   *  test call it DIRECTLY with a stale id (one whose node was removed after being read, bypassing
   *  every UI caller's own existence pre-check -- FeatureTree.tsx's context-menu guard, the rail
   *  button's disabled state) to prove the invariant-failure throw fires for that path specifically,
   *  not just for ids no test can construct.
   *  WO UI-18-R3: kept REQUIRED, not optional -- `tsc -b` flags every `hooks().editEntryFor(...)`
   *  call site in the domain-census test as "possibly undefined" once this is `?`-marked (verified:
   *  making it optional produced 22 TS2722/TS2532 errors), and the census's own point is that this
   *  resolver is TOTAL, so threading `!`/`?.` through every call would blur exactly the guarantee
   *  under test; the seam is installed unconditionally whenever the hooks object exists (line ~3602). */
  editEntryFor(nodeId: string): FeatureTreeEditEntry | undefined
  /** WO UI-24: the debug-export snapshot builder, same seam every other hook here already
   *  establishes (a probe calls the underlying function directly rather than reverse-engineering
   *  a click+download, e.g. exportStep above) -- the real Debug-export BUTTON calls this exact
   *  function too (see handleDebugExportClick), so a probe exercising this hook is exercising the
   *  same code path a real click drives, not a parallel one. */
  buildDebugSceneExport(): DebugSceneExport
  /** WO INT-6A-R2 (probe D surface 4, INT-6A-R1 audit major "never performs a pick"): a REAL
   *  raycast at an NDC screen coordinate, through the SAME production primitives every armed pick
   *  mode calls (pickAcrossBodies + the live PickEngine) -- lets a probe assert "no live geometry
   *  at this former body's screen location" without first arming push-pull/dress-up/sketch-pick
   *  (session state this WO's eviction path has nothing to do with). Candidates are gated on
   *  GeometryCache liveness, NOT bodyHandlesRef -- the cache is what pickEngine.pick() actually
   *  reads (viewport3d/multiBodyPick.ts's own `cache.has(bodyId)` guard), and it's what
   *  evictStaleBodyMesh's cache.evict call independently governs, so THIS surface's mutation-proof
   *  binds to that eviction specifically rather than doubling up on getBodyHandle's signal above. */
  pickAt(ndcX: number, ndcY: number): PickHit | null
  /** WO INT-6A-R3 (probe D surface 2, INT-6A-R2 audit major: "hasSceneMesh reads only meshesRef,
   *  and evictStaleBodyMesh deletes that map entry independently of runtime.removeObject" -- a
   *  regression that leaves pair.mesh/pair.edgeLines attached to the scene while still deleting
   *  the meshesRef entry used to pass this check). Consults the AUTHORITATIVE runtime scene graph
   *  (runtime.scene, traversed for the featureId tag paintCachedBody stamps onto mesh.userData/
   *  edgeLines.userData at creation) instead of meshesRef bookkeeping -- true iff EITHER the mesh
   *  or the edge-lines object for `featureId` is still a live descendant of the scene, so a
   *  regression that evicts only one of the pair still fails this check. */
  hasSceneMesh(featureId: string): boolean
  /** UI-82-R4: exact non-DOM state needed to prove transactional refusal
   * leaves history/touched/export/selection unchanged and retires the gesture. */
  getPushPullTransactionState(): {
    touchedPast: string[][]
    touchedFuture: string[][]
    selectedId: string | null
    effectiveExportIds: string[]
    pickHovered: StableId | null
    pickSelected: StableId[]
    dagVersion: number
    gesture: {
      mode: 'none' | 'arm' | 'mounted'
      active: boolean
      ending: boolean
      previewHandle: BodyHandle | null
      inFlight: boolean
      pendingDelta: number | null
      generation: number
    }
  }
  /** UI-82-R5: exact identity surface for refusal and staged-adoption tests. */
  getBodyPresentationIdentity(featureId: string): {
    cache: CachedBody | undefined
    geometry: THREE.BufferGeometry | undefined
    edgeGeometry: THREE.BufferGeometry | undefined
    bvh: object | undefined
    mesh: THREE.Mesh | undefined
    edgeLines: THREE.LineSegments | undefined
    meshGeometry: THREE.BufferGeometry | undefined
    renderedEdgeGeometry: THREE.BufferGeometry | undefined
    colorAttribute: THREE.BufferAttribute | undefined
    edgeColorAttribute: THREE.BufferAttribute | undefined
    pristine: PristineGeometrySnapshot | undefined
    sceneObjects: THREE.Object3D[]
  }
  /** Install a one-shot deterministic interleave at prepared adoption. */
  setPushPullAdoptionProbe(probe: (() => void) | null): void
  /** Install a one-shot deterministic failure immediately before an adopted
   *  Chamfer starts its required downstream replay. */
  setChamferDownstreamReplayProbe(probe: (() => void) | null): void
  /** Install a one-shot deterministic failure immediately before an adopted
   *  Shell starts its required downstream replay. */
  setShellDownstreamReplayProbe(probe: (() => void) | null): void
  /** Install a one-shot deterministic failure immediately before an adopted
   *  Resize Hole starts its required downstream replay. */
  setResizeHoleDownstreamReplayProbe(probe: (() => void) | null): void
  /** WO UI-72 (Operator note N-33) acceptance seam: the live camera's near/far slab
   *  plus the camera-space depths of each registered depth-extent root's world
   *  box corners (SceneRuntime.getDepthClipProbe). A grid/sketch-item clip is a
   *  GPU clip-space event with no DOM signal and no store state -- the only
   *  other observable is missing pixels, which is exactly the weak proxy this
   *  WO's defect hid behind for a whole release. Raw numbers only: the harness
   *  owns the near<=depth<=far comparison, so the gate cannot pass by agreeing
   *  with a copy of the code under test. Null before the runtime mounts. */
  getDepthClipProbe(): DepthClipProbe | null
}

declare global {
  interface Window {
    __solidsWorkbenchHooks?: SolidsWorkbenchHooks
  }
}
