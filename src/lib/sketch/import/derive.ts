// WO-3309 (UI M2 W2-6b): Derive in the Sketch workspace - Slice to 2D loops (an STL part) and
// Section (a STEP part), the same two-step flows the Setup tree's slice buttons run today
// (DesignTree handleProjectSTL / handleSectionStep, and the viewport toolbar's projection
// plane): pick the height in the view, then where the loops go; the loops land as a new
// projected 2D layer of the part. The store and the viewport come in as a port, so this file
// stays store-free (lib/sketch boundary).
import type { Layer2D, Loop2D, ProjectionPlane, ProjectionZAnchor } from '../../../types'
import { buildPlaneFrame, projectSTLToLoopsInPlane } from '../../geometry/stlProjection'
import { deriveSection } from '../../cam/geometry/occt/model/modelClient'

type XYZ = { x: number; y: number; z: number }
type Triple = [number, number, number]

/** The viewport calls the slice flows use (window.__cncViewport). */
export interface DeriveViewport {
  enterSlicePlaneMode?(partId: string, onConfirm: (sliceZ: number) => void, onCancel: () => void): void
  collectWorldPositions?(geoId: string): Float32Array | null
  enterBrepWorldSliceMode?(
    geoId: string,
    previewProvider: (worldZ: number) => Promise<Array<{ points: Array<{ x: number; y: number }>; closed: boolean; type: string; area: number }>>,
    onConfirm: (worldZ: number) => void,
    onCancel: () => void,
  ): boolean
  worldHorizontalSectionPlane?(geoId: string, worldZ: number): { origin: Triple; xAxis: Triple; yAxis: Triple; normal: Triple } | null
  enterTargetPlaneMode?(geoId: string, onConfirm: (normal: XYZ, centroid: XYZ, zAnchor?: ProjectionZAnchor) => void, onCancel: () => void): void
}

/** What a derive needs from the app. */
export interface DerivePort {
  readonly viewport: DeriveViewport | null
  /** The part's projection tolerance (its own, else the Settings default). */
  tolerance(geoId: string): number
  /** The part's current 2D layers (to number the new layer). */
  layers(geoId: string): readonly Layer2D[]
  /** Adds the derived layer and its loops to the part (appendGeometryProjection). */
  append(geoId: string, loops: Loop2D[], layer: Layer2D): void
  /** Names the new layer: 'stl' -> "STL projection n", 'section' -> "Section n". */
  layerName(kind: 'stl' | 'section', n: number): string
  /** The section could not be cut (the part's B-rep is gone); today's message. */
  sectionUnavailable(geoId: string): void
  /** The flow ended, either way. */
  done(): void
}

// The colours the tree and the viewport give projection layers today.
const PROJ_COLORS = ['#00e5ff', '#ff8c00', '#44ff88', '#ff44ff', '#ffd700', '#4488ff']

function targetFrame(normal: XYZ, centroid: XYZ, zAnchor?: ProjectionZAnchor): ProjectionPlane {
  const N = { x: normal.x, y: normal.y, z: normal.z }
  const { xAxis, yAxis } = buildPlaneFrame(N)
  return { origin: { x: centroid.x, y: centroid.y, z: centroid.z }, xAxis, yAxis, normal: N, ...(zAnchor ? { zAnchor } : {}) }
}

function placeLoops(port: DerivePort, geoId: string, kind: 'stl' | 'section', loops: readonly Loop2D[]): void {
  const vp = port.viewport
  if (!vp?.enterTargetPlaneMode) { port.done(); return }
  vp.enterTargetPlaneMode(geoId, (normal, centroid, zAnchor) => {
    const existing = port.layers(geoId)
    const count = kind === 'stl'
      ? existing.filter(l => l.projectionPlane).length
      : existing.filter(l => l.name.startsWith('Section')).length
    const layerId = crypto.randomUUID()
    const layer: Layer2D = {
      id: layerId,
      name: port.layerName(kind, count + 1),
      color: PROJ_COLORS[count % PROJ_COLORS.length],
      visible: true,
      projectionPlane: targetFrame(normal, centroid, zAnchor),
      ...(kind === 'section' ? { section: true as const } : {}),
    }
    port.append(geoId, loops.map(l => ({ ...l, layerId })), layer)
    port.done()
  }, () => port.done())
}

/** Slice an STL part at a height picked in the view, then place the loops. */
export function deriveStlSlice(port: DerivePort, geoId: string): boolean {
  const vp = port.viewport
  if (!vp?.enterSlicePlaneMode) return false
  vp.enterSlicePlaneMode(geoId, (sliceZ) => {
    const worldPos = vp.collectWorldPositions?.(geoId)
    if (!worldPos) { port.done(); return }
    const tol = port.tolerance(geoId)
    const slice = projectSTLToLoopsInPlane(worldPos, {
      planeNormal: { x: 0, y: 0, z: 1 },
      planeOrigin: { x: 0, y: 0, z: sliceZ },
      simplificationTolerance: tol,
      minPerimeter: Math.max(0.1, tol * 6),
    })
    if (!slice.loops.length) { port.done(); return }
    placeLoops(port, geoId, 'stl', slice.loops)
  }, () => port.done())
  return true
}

/** Section a STEP part with the exact world-horizontal cut, then place the loops. */
export function deriveStepSection(port: DerivePort, geoId: string): boolean {
  const vp = port.viewport
  if (!vp?.enterBrepWorldSliceMode || !vp.worldHorizontalSectionPlane) return false
  const sliceAt = (worldZ: number) => {
    const plane = vp.worldHorizontalSectionPlane!(geoId, worldZ)
    if (!plane) return null
    const zScalar = plane.origin[0] * plane.normal[0] + plane.origin[1] * plane.normal[1] + plane.origin[2] * plane.normal[2]
    return { plane, zScalar }
  }
  const entered = vp.enterBrepWorldSliceMode(
    geoId,
    (worldZ) => {
      const s = sliceAt(worldZ)
      return s ? deriveSection(geoId, s.zScalar, s.plane).then(r => r.loops) : Promise.resolve([])
    },
    (worldZ) => {
      const s = sliceAt(worldZ)
      if (!s) { port.sectionUnavailable(geoId); port.done(); return }
      deriveSection(geoId, s.zScalar, s.plane)
        .then((result) => {
          if (!result.loops.length) { port.done(); return }
          placeLoops(port, geoId, 'section', result.loops.map(l => ({
            id: '', points: l.points, closed: l.closed, type: l.type, area: l.area, layerId: '',
          })))
        })
        // deriveSection reports its own failure (brepImportError), as today.
        .catch(() => port.done())
    },
    () => port.done(),
  )
  if (!entered) port.done()
  return entered
}
