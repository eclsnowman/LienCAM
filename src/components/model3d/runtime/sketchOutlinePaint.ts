// WO-3300 (UI M2 W2-7a): how a finished sketch outline is painted in the scene.
// Moved verbatim from the Model workbench page (SolidsWorkbenchPage.tsx) by the scene runtime split.
import type { Sketch as CamSketch, SketchEntity as CamSketchEntity } from '../../../lib/sketch/sketcher'
import { asNumber } from '../../../theme/viewportColors'
import * as THREE from 'three'
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js'
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js'
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js'

// Finished sketches must remain readable when the user explicitly turns the
// eye back on over the default blue model. Native geometry uses a cool mint;
// Project/Use references use the same violet semantic as the live SketchLayer.
export const FINISHED_SKETCH_COLOR = 0x32e6a1
export const FINISHED_SKETCH_UNDERLAY_COLOR = 0x071820
export const FINISHED_SKETCH_UNDERLAY_WIDTH_PX = 3.25
export const PROJECTED_SKETCH_COLOR = 0xd58cff
export const PROFILE_PICK_HOVER_COLOR = 0xffd27a
export const PROFILE_PICK_SELECTED_COLOR = 0xffa500
/** P2-26: the hover over a picked region: a click there unpicks it, so the outline shows the
 *  plain sketch colour it goes back to, a touch wider than the picked outline it covers. */
export const PROFILE_PICK_UNPICK_COLOR = FINISHED_SKETCH_COLOR
export const PROFILE_PICK_UNPICK_WIDTH_PX = 4.75
export const PROFILE_PICK_RENDER_ORDER = 35
export const FINISHED_SKETCH_DASH_PX = 6
export const FINISHED_SKETCH_GAP_PX = 4
// Q-77 (Operator ruling 2026-07-26): a finished sketch outline coincident with a world axis or the
// coplanar base plane must render ON TOP of that furniture, never lose the equal-depth tie to it.
// The genesis glyphs (world axes, datum planes, plane labels) paint at renderOrder 1..2
// (genesisGlyphs.ts AMBIENT_RENDER_ORDER=1, label=1.5, EMPHASIS_RENDER_ORDER=2); a higher order plus
// depthTest/Write off makes the outline draw last and unconditionally, so an on-axis edge stays
// visible at the isometric landing camera. The at-rest outline stays below
// body hover/selection feedback (19+) and the live sketch layer (30), while
// remaining above world furniture (1..2).
export const FINISHED_SKETCH_RENDER_ORDER = 10
// Q-77 (Operator's complement idea): a sketch edge lying exactly on a world axis gets a SUBTLY different
// tint signalling that relationship, mirroring how a constraint-based sketcher recolours a
// constrained/defined entity. We blend the sketch blue toward the app's own fully-defined
// (constrained) colour so the treatment reads as "locked to the axis" without being loud.
export const ON_AXIS_SKETCH_TINT = 0.5
// A world-tolerance for "point sits on a world axis" (promoted geometry lands on exact integers/zeros).
export const ON_AXIS_TOL_MM = 1e-4

/** True when the segment a->b lies along a world axis (X, Y, or Z) -- both endpoints share the two
 *  zero coordinates of that axis. This is the honest, view-independent signal for the visual overlap
 *  Operator flagged: an edge drawn on top of an axis reads as the axis unless it is tinted. */
export function segmentOnWorldAxis(
  a: { x: number; y: number; z: number },
  b: { x: number; y: number; z: number },
): boolean {
  const near = (v: number): boolean => Math.abs(v) < ON_AXIS_TOL_MM
  const onX = near(a.y) && near(a.z) && near(b.y) && near(b.z)
  const onY = near(a.x) && near(a.z) && near(b.x) && near(b.z)
  const onZ = near(a.x) && near(a.y) && near(b.x) && near(b.y)
  return onX || onY || onZ
}

export function paintFinishedSketchProfilePick(line: THREE.Line, color: number | null): void {
  const materials = Array.isArray(line.material) ? line.material : [line.material]
  for (const material of materials) {
    const colored = material as THREE.Material & { color?: THREE.Color }
    if (colored.color === undefined) continue
    const stored = colored.userData.profilePickBaseColor
    if (typeof stored !== 'number') colored.userData.profilePickBaseColor = colored.color.getHex()
    colored.color.setHex(color ?? (colored.userData.profilePickBaseColor as number))
    colored.needsUpdate = true
  }
}

/**
 * A dark screen-space underlay makes the one-pixel semantic stroke readable
 * against a light model face without sacrificing its bright contrast against
 * the dark canvas. It uses the same world coordinates as the sketch: no Z
 * offset, polygon offset, or camera-facing displacement is allowed here.
 */
export function addFinishedSketchContrastUnderlay(
  line: THREE.Line,
  pairedPoints: readonly THREE.Vector3[],
): void {
  if (pairedPoints.length < 2) return
  const geometry = new LineSegmentsGeometry()
  geometry.setPositions(pairedPoints.flatMap((point) => [point.x, point.y, point.z]))
  const material = new LineMaterial({
    color: FINISHED_SKETCH_UNDERLAY_COLOR,
    linewidth: FINISHED_SKETCH_UNDERLAY_WIDTH_PX,
    worldUnits: false,
    transparent: true,
    opacity: 0.96,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  })
  const underlay = new LineSegments2(geometry, material)
  underlay.userData.finishedSketchContrastUnderlay = true
  underlay.renderOrder = FINISHED_SKETCH_RENDER_ORDER - 0.25
  underlay.frustumCulled = false
  const resolution = new THREE.Vector2()
  underlay.onBeforeRender = (renderer) => {
    material.resolution.copy(renderer.getDrawingBufferSize(resolution))
  }
  line.add(underlay)
}

/**
 * Build the one cached scene object for a finished sketch while preserving the material split between
 * profile and construction geometry. The geometry groups are deliberately ordered normal, then
 * construction; tests read those groups from the real scene object so a future aggregate-solid
 * regression cannot pass by checking only the document flag.
 *
 * LineDashedMaterial measures dashSize/gapSize against lineDistance * scale. Recompute scale immediately
 * before every render so the 6px/4px recipe remains screen-stable as the finished model is orbited or
 * zoomed, matching the live sketch layer rather than freezing a world-mm pattern at Finish time.
 */
export function makeFinishedSketchOutline(
  normalPoints: THREE.Vector3[],
  constructionPoints: THREE.Vector3[],
  planeOrigin: { x: number; y: number; z: number },
  axisAlignedPoints: THREE.Vector3[] = [],
  projectedPoints: THREE.Vector3[] = [],
  projectedConstructionPoints: THREE.Vector3[] = [],
): THREE.LineSegments | null {
  if (
    normalPoints.length === 0 &&
    constructionPoints.length === 0 &&
    axisAlignedPoints.length === 0 &&
    projectedPoints.length === 0 &&
    projectedConstructionPoints.length === 0
  ) return null

  // Material index convention: 0 = native, 1 = native construction, 2 = on-axis (Q-77),
  // 3 = Project/Use reference, 4 = Project/Use construction reference.
  const MI_NORMAL = 0, MI_CONSTRUCTION = 1, MI_ON_AXIS = 2, MI_PROJECTED = 3, MI_PROJECTED_CONSTRUCTION = 4
  const geometry = new THREE.BufferGeometry().setFromPoints([
    ...normalPoints,
    ...axisAlignedPoints,
    ...constructionPoints,
    ...projectedPoints,
    ...projectedConstructionPoints,
  ])
  let cursor = 0
  if (normalPoints.length > 0) { geometry.addGroup(cursor, normalPoints.length, MI_NORMAL); cursor += normalPoints.length }
  if (axisAlignedPoints.length > 0) { geometry.addGroup(cursor, axisAlignedPoints.length, MI_ON_AXIS); cursor += axisAlignedPoints.length }
  if (constructionPoints.length > 0) { geometry.addGroup(cursor, constructionPoints.length, MI_CONSTRUCTION); cursor += constructionPoints.length }
  if (projectedPoints.length > 0) { geometry.addGroup(cursor, projectedPoints.length, MI_PROJECTED); cursor += projectedPoints.length }
  if (projectedConstructionPoints.length > 0) {
    geometry.addGroup(cursor, projectedConstructionPoints.length, MI_PROJECTED_CONSTRUCTION)
  }

  const normalMaterial = new THREE.LineBasicMaterial({ color: FINISHED_SKETCH_COLOR, toneMapped: false })
  const constructionColor = new THREE.Color(FINISHED_SKETCH_COLOR)
    .lerp(new THREE.Color(asNumber('--vp-canvas')), 0.2)
    .getHex()
  const constructionMaterial = new THREE.LineDashedMaterial({
    color: constructionColor,
    dashSize: FINISHED_SKETCH_DASH_PX,
    gapSize: FINISHED_SKETCH_GAP_PX,
    toneMapped: false,
  })
  // Q-77 complement: on-axis edges tinted toward the fully-defined/constrained colour (subtle).
  const onAxisColor = new THREE.Color(FINISHED_SKETCH_COLOR)
    .lerp(new THREE.Color(asNumber('--sketch-fully-defined')), ON_AXIS_SKETCH_TINT)
    .getHex()
  const onAxisMaterial = new THREE.LineBasicMaterial({ color: onAxisColor, toneMapped: false })
  const projectedMaterial = new THREE.LineBasicMaterial({ color: PROJECTED_SKETCH_COLOR, toneMapped: false })
  const projectedConstructionColor = new THREE.Color(PROJECTED_SKETCH_COLOR)
    .lerp(new THREE.Color(asNumber('--vp-canvas')), 0.35)
    .getHex()
  const projectedConstructionMaterial = new THREE.LineDashedMaterial({
    color: projectedConstructionColor,
    dashSize: FINISHED_SKETCH_DASH_PX,
    gapSize: FINISHED_SKETCH_GAP_PX,
    toneMapped: false,
  })
  // FINISHED FACE-SKETCH PRESENTATION CONTRACT:
  // - transparent=true with opacity 1 routes every material through Three's
  //   transparent pass, after the opaque modeled body regardless of camera side;
  // - depthTest/depthWrite off keeps an explicitly eye-on sketch visible even
  //   when its support face is on the far side of the body;
  // - frustum culling is disabled on the object below because a zero-thickness,
  //   coplanar line bound is a poor camera-side discriminator.
  //
  // The prior opaque renderOrder-only contract passed property tests yet failed
  // the real top-face SK3 raster: the body overpainted it from the support-face
  // side while the same geometry remained visible from below.
  const materials = [
    normalMaterial,
    constructionMaterial,
    onAxisMaterial,
    projectedMaterial,
    projectedConstructionMaterial,
  ]
  for (const m of materials) {
    m.transparent = true
    m.opacity = 1
    m.depthTest = false
    m.depthWrite = false
  }
  const line = new THREE.LineSegments(geometry, materials)
  line.renderOrder = FINISHED_SKETCH_RENDER_ORDER
  line.frustumCulled = false
  addFinishedSketchContrastUnderlay(line, [
    ...normalPoints,
    ...axisAlignedPoints,
    ...projectedPoints,
  ])
  line.computeLineDistances()
  line.onBeforeRender = (renderer, _scene, camera) => {
    const canvas = renderer.domElement
    const pixelHeight = canvas.clientHeight || canvas.height || 1
    let worldPerPixel = 1
    if (camera instanceof THREE.PerspectiveCamera) {
      const distance = camera.position.distanceTo(
        new THREE.Vector3(planeOrigin.x, planeOrigin.y, planeOrigin.z),
      )
      worldPerPixel = (2 * Math.tan((camera.fov * Math.PI) / 360) * distance) / pixelHeight
    } else if (camera instanceof THREE.OrthographicCamera) {
      worldPerPixel = (camera.top - camera.bottom) / Math.max(camera.zoom * pixelHeight, 1e-9)
    }
    const dashScale = 1 / Math.max(
      Number.isFinite(worldPerPixel) && worldPerPixel > 0 ? worldPerPixel : 1,
      1e-9,
    )
    constructionMaterial.scale = dashScale
    projectedConstructionMaterial.scale = dashScale
  }
  return line
}

/**
 * WO SKC-15C-R1 (M3), the injectable seam (charter bar 4: async staleness is settled by a COMMITTED
 * constructed interleave, never by event-loop prose). `recomputeSketchProfile` awaits `extractSketchProfile`
 * (a real geom2d init); a test needs to land a concurrent same-node commit DURING that await to prove
 * the stale-result guard refuses to publish a profile for a sketch the node has since replaced. This
 * gate is awaited inside the recompute exactly where that delay lives. Default: no-op (nothing awaits).
 */
export let profileRecomputeGate: (() => Promise<void>) | null = null
export function __setProfileRecomputeGate(gate: (() => Promise<void>) | null): void {
  profileRecomputeGate = gate
}

/**
 * WO SKC-15C: representative local points of a CAM sketch, used ONLY to size the camera's
 * normal-to-plane framing on re-entry (`Math.max(|p|)` -> a radius). Deliberately coarse: an arc's
 * centre plus radius bounds it, a spline's control points bound it. Nothing downstream reads these
 * as geometry, so an approximation here can make the camera slightly wide but can never move a
 * vertex. Non-finite coordinates are dropped rather than propagated into the framing.
 */
export function camSketchExtentSamples(sketch: CamSketch): Array<{ x: number; y: number }> {
  const out: Array<{ x: number; y: number }> = []
  const push = (x: number, y: number): void => {
    if (Number.isFinite(x) && Number.isFinite(y)) out.push({ x, y })
  }
  const bound = (e: CamSketchEntity): void => {
    switch (e.kind) {
      case 'point': push(e.at.x, e.at.y); break
      case 'line': push(e.start.x, e.start.y); push(e.end.x, e.end.y); break
      case 'circle':
        push(e.center.x + e.radius, e.center.y + e.radius)
        push(e.center.x - e.radius, e.center.y - e.radius)
        break
      case 'arc': {
        // the arc itself, not its whole circle: a gentle arc fitted from a drawing can have a radius
        // far bigger than the drawing, and its circle's box framed the sketch tiny (11-02 replay)
        let sweep = e.endAngle - e.startAngle
        while (sweep < 0) sweep += 2 * Math.PI
        for (let i = 0; i <= 16; i++) {
          const a = e.startAngle + (sweep * i) / 16
          push(e.center.x + e.radius * Math.cos(a), e.center.y + e.radius * Math.sin(a))
        }
        break
      }
      case 'ellipse':
      case 'elliptical-arc': {
        const r = Math.max(e.majorRadius, e.minorRadius)
        push(e.center.x + r, e.center.y + r)
        push(e.center.x - r, e.center.y - r)
        break
      }
      case 'spline':
        for (const p of e.points) push(p.x, p.y)
        break
      case 'text':
        push(e.at.x, e.at.y)
        break
    }
  }
  for (const e of sketch.entities) bound(e)
  return out
}
