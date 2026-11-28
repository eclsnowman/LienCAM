import type { BrepModelPayload } from '../../lib/cam/geometry/occt/model/types'
import type { ImportedGeometry,Layer2D,Loop2D,ProjectionZAnchor,SceneStock } from '../../types'

// ── Viewport handle ────────────────────────────────────────────────────────────
import type { Vec3 } from '../../types'

export type VpHandle = {
  setSelectedPart?: (id: string | null) => void
  setPartPickMode?: (
    cb: ((id: string) => void) | null,
    allowedIds?: readonly string[],
    selectedIds?: readonly string[],
    presentation?: 'standard' | 'nest-membership',
    /** MW-PICKS-2: optional hover reporter -- fires on hover-target CHANGE
     *  only (never per pointermove frame), so callers can post a plain-words
     *  console line without hand-rolled dedup. */
    onHover?: ((id: string | null) => void) | null,
  ) => void
  setPartPickSelection?: (ids: readonly string[]) => void
  removeSTL?: (id: string) => void
  remove2DGeometry?: (id: string) => void
  rebuild2DGeometry?: (
    id: string,
    loops: ImportedGeometry['loops'],
    layers: ImportedGeometry['layers2d']
  ) => void
  set2DLayerVisible?: (geoId: string, layerId: string, visible: boolean) => void
  setPartColor?: (id: string, color: string) => void
  setPartTransform?: (id: string, position: Vec3, rotation: Vec3) => void
  setFixedStockPosition?: (stockId: string, position: Vec3) => void
  rebuildStock?: (config: SceneStock) => void
  fitAll?: () => void
  setLoopPickMode?: (cb: ((loopId: string, nowSelected: boolean) => void) | null, allowedGeoId?: string | null) => void
  setPickedLoops?: (loopIds: string[]) => void
  // Frame the camera onto a single loop line by id (Drill per-hole review "zoom to hole").
  focusOnLoop?: (loopId: string) => boolean
  // Capture / restore the camera pose (position + target + ortho zoom) so the
  // per-hole review can return the prior view on Back/Esc.
  saveCameraState?: () => { position: Vec3; target: Vec3; zoom: number }
  restoreCameraState?: (state: { position: Vec3; target: Vec3; zoom: number }) => void
  // B-rep face/edge pick mode (Stage 2 viewport API; the op wizard drives it in Stage 4)
  setBrepPickMode?: (
    kind: 'face' | 'edge' | null,
    cb?: ((sel: { geoId: string; kind: 'face' | 'edge'; index: number; surfaceType?: number; isModelFace?: boolean }, nowSelected: boolean) => void) | null,
    allowedGeoId?: string | null,
  ) => void
  setPickedBrepSelections?: (sels: Array<{ geoId: string; kind: 'face' | 'edge'; index: number }>) => void
  addSTL?: (buffer: ArrayBuffer, id: string, name: string, pos: Vec3, rot: Vec3, color?: string) => Promise<void>
  addBrepModel?: (id: string, payload: BrepModelPayload, name: string, pos: Vec3, rot: Vec3, color?: string) => void
  add2DGeometry?: (id: string, loops: ImportedGeometry['loops'], layers: ImportedGeometry['layers2d'], pos: Vec3, rot: Vec3) => void
  enterStockGizmoMode?: (
    stockId: string,
    position: Vec3,
    onChange: (id: string, pos: Vec3) => void,
    onFinish: (id: string, pos: Vec3) => void
  ) => void
  exitStockGizmoMode?: () => void
  setStockGizmoPosition?: (x: number, y: number, z: number) => void
  projectSTLToLoops?: (partId: string, options: { simplificationTolerance: number; minPerimeter: number; sliceZ?: number }) => { loops: Loop2D[]; layers: Layer2D[] } | null
  setPartProjectedLoops?: (partId: string, loops: Loop2D[], layers: Layer2D[]) => void
  setSTLVisible?: (id: string, visible: boolean) => void
  collectWorldPositions?: (geoId: string) => Float32Array | null
  enterSlicePlaneMode?: (partId: string, onConfirm: (sliceZ: number) => void, onCancel: () => void) => void
  // B-rep Section-at-Z scrub: same interaction as enterSlicePlaneMode, but the
  // preview loops come from previewProvider (async worker derive, MODEL coords)
  // and all Z values are MODEL Z. Returns false if refused (missing/tilted part).
  enterBrepSectionMode?: (
    geoId: string,
    initialModelZ: number,
    previewProvider: (modelZ: number) => Promise<Array<{ points: Array<{ x: number; y: number }>; closed: boolean }>>,
    onConfirm: (modelZ: number) => void,
    onCancel: () => void,
  ) => boolean
  // B-rep WORLD-horizontal slice scrub: like enterBrepSectionMode but the cut is
  // a world-horizontal plane (tilted parts allowed, matching STL). previewProvider
  // returns loops already in WORLD XY; all Z values are WORLD Z.
  enterBrepWorldSliceMode?: (
    geoId: string,
    previewProvider: (worldZ: number) => Promise<Array<{ points: Array<{ x: number; y: number }>; closed: boolean; type: string; area: number }>>,
    onConfirm: (worldZ: number) => void,
    onCancel: () => void,
  ) => boolean
  // M^-1 world-aligned model frame: makes sectionAtPlane flatten loops into WORLD XY.
  worldHorizontalSectionPlane?: (
    geoId: string,
    worldZ: number,
  ) => { origin: [number, number, number]; xAxis: [number, number, number]; yAxis: [number, number, number]; normal: [number, number, number] } | null
  exitSlicePlaneMode?: () => void
  enterTargetPlaneMode?: (geoId: string, onConfirm: (normal: {x:number;y:number;z:number}, centroid: {x:number;y:number;z:number}, zAnchor?: ProjectionZAnchor) => void, onCancel: () => void) => void
  exitTargetPlaneMode?: () => void
  showOptimizationPreview?: (partId: string, before: Loop2D[], after: Loop2D[], frame?: { origin:{x:number;y:number;z:number}; xAxis:{x:number;y:number;z:number}; yAxis:{x:number;y:number;z:number} }) => void
  hideOptimizationPreview?: () => void
}
