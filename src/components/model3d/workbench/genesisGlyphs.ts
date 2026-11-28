// WO SKC-15 (S3), item 1: the viewport feedback for the genesis rows.
//
// "Selecting/hovering one shows it in the viewport (a bounded plane glyph / origin triad -- modest,
//  not a ground grid; A3 is a different WO)."
//
// Deliberately modest: a base plane draws a BOUNDED square outline with a faint fill, and the
// Origin draws a three-axis triad. Neither is an infinite grid. Genesis glyphs are excluded from
// ordinary body/entity selection, while base-plane fills remain intentionally available to
// mode-local raycasters.
//
// No arc tessellation lives here (squares and straight axes only), which keeps
// src/tests/sketch/oneArcTessellator.test.ts's scan of this directory tree honest without needing
// an allowlist entry.

import * as THREE from 'three'
import type { PlaneFrame } from '../../../sketch3d'
import { BASE_PLANE_BY_NODE_ID, BASE_PLANE_FRAMES, BASE_PLANE_LABELS } from './basePlanes'
import { ORIGIN_NODE_ID } from '../../../doc'
import { asNumber } from '../../../theme/viewportColors'

/** Side of a base-plane glyph, in mm. 11-02 (owner: the planes read oversized and less polished):
 *  each plane is a small square in the POSITIVE corner of its two axes, one corner on the origin,
 *  so the three read as one tidy corner piece instead of three big sheets crossing through it. The
 *  floor grid carries XY at scale. */
const PLANE_SIZE_MM = 40
/** Origin triad arm length, mm. */
const AXIS_MM = 25

const PLANE_EDGE_COLOR = asNumber('--vp-construction-plane')
const PLANE_FILL_COLOR = asNumber('--vp-construction-plane')
// XYZ triad colours, read from the SAME app axis tokens the CAM viewport's WCS triad and the nav
// view-cube arrows use (--vp-axis-x/y/z), so the workbench orientation triad reads identically to
// the rest of the app instead of the old bespoke pastel palette. X red, Y green, Z blue.
const AXIS_COLORS = [asNumber('--vp-axis-x'), asNumber('--vp-axis-y'), asNumber('--vp-axis-z')] as const
const AXIS_LABELS = ['X', 'Y', 'Z'] as const

// XYZ orientation-triad tuning (Q-75). The always-on origin triad used to be three faint unlabelled
// lines (opacity 0.4, no arrowheads, no letters) -- easy to miss while orbiting, so Operator did not read
// it as an "xyz triad ... good reference of where they are viewing in 3D space." The ambient triad now
// presents as a proper gizmo: token-coloured arms a touch more present, a small cone arrowhead, and an
// X/Y/Z letter at each tip. Kept small and subtle (subtle-over-loud) -- it sits inside the 40mm datum
// planes. The hover/selection 'emphasis' variant stays fully opaque, exactly as before.
const TRIAD_AMBIENT_OPACITY = 0.7 // ambient arm/arrowhead opacity (was the shared 0.4)
const TRIAD_ARROW_LEN_MM = 4 // cone arrowhead length
const TRIAD_ARROW_RADIUS_MM = 1.4 // cone arrowhead base radius
const TRIAD_LETTER_MM = 7 // world size of the X/Y/Z letter sprite (matches the plane-label cap-height)
const TRIAD_LETTER_CANVAS = 64 // px, square

/** Local (u,v) on the frame -> world. Mirrors sketch3d/planeMath's localToWorld without importing a
 *  Vec2 type this file has no other use for. */
function toWorld(frame: PlaneFrame, u: number, v: number): THREE.Vector3 {
  const normal = new THREE.Vector3(frame.normal.x, frame.normal.y, frame.normal.z).normalize()
  const xDir = new THREE.Vector3(frame.xDir.x, frame.xDir.y, frame.xDir.z).normalize()
  const yDir = new THREE.Vector3().crossVectors(normal, xDir) // planeMath convention: localY = normal x xDir
  return new THREE.Vector3(frame.origin.x, frame.origin.y, frame.origin.z)
    .addScaledVector(xDir, u)
    .addScaledVector(yDir, v)
}

/** The signs that take a frame's local +u/+v into the positive world quadrant (XZ's local v runs
 *  along +Z, YZ's along +Z, and so on), so a plane glyph always sits in its axes' positive corner. */
function positiveSigns(frame: PlaneFrame): [number, number] {
  const u = toWorld({ ...frame, origin: { x: 0, y: 0, z: 0 } }, 1, 0)
  const v = toWorld({ ...frame, origin: { x: 0, y: 0, z: 0 } }, 0, 1)
  return [u.x + u.y + u.z < 0 ? -1 : 1, v.x + v.y + v.z < 0 ? -1 : 1]
}

/**
 * WO UI-17 (criterion 5, Operator answer "always on + tree toggle"): the two glyph intensities.
 * 'emphasis' is the SKC-15/15C hover/selection treatment, unchanged. 'ambient' is the new
 * always-on rendering -- same geometry, dimmer line + fainter fill, so the planes read as
 * subtle reference furniture at rest and the hover/selection emphasis still visibly pops
 * OVER them (Q-1: hover = feedback, always).
 */
export type GenesisGlyphVariant = 'emphasis' | 'ambient'

// Design tree gaps (11-01): quieter ambient planes, so they sit behind the part instead of over it
const AMBIENT_LINE_OPACITY = 0.45 // 11-02: a small plane carries a firmer edge (was 0.28, 0.4 before)
const AMBIENT_FILL_OPACITY = 0.08 // 11-02: a small plane reads as a tinted pane (was 0.025)
// The active sketch grid is coplanar with its base datum and is added later to
// the scene. Keep depth testing ON (solids must still occlude datums), but sort
// genesis groups after the default-order grid so equal-depth transparent lines
// cannot erase the visible Origin/active-plane glyph. Emphasis remains above
// ambient, preserving the existing hover/selection hierarchy.
const AMBIENT_RENDER_ORDER = 1
const EMPHASIS_RENDER_ORDER = 2

/**
 * WO PLANE-LABEL-INPLANE (Operator ruling 2026-07-25, supersedes the SKETCH-PLANE-INWORKSPACE billboard
 * sprites): the XY/YZ/XZ initials are rendered IN the plane -- a small textured quad lying flat in
 * the plane's own surface, pinned at the top-right corner where its two axes meet (an in-plane
 * badge). Because it is a real coplanar Mesh (not a camera-facing Sprite), it transforms WITH
 * the plane: it foreshortens as the plane turns edge-on. That is the intended behaviour, not a bug --
 * the label reads as part of the scene, and the console hover-name (armed-for-selection line) carries
 * readability at any angle when the plane itself is nearly edge-on.
 *
 * Styling matches the plane's halo-blue perimeter: the initials are drawn in the SAME
 * `--vp-construction-plane` blue the outline/fill use (passed in as `color`), with a subtle glow of
 * that same blue (canvas shadowBlur) so label + plane read as ONE object. Deliberately NOT bold white.
 * Roughly half the previous billboard's visual size (7mm cap-height vs the old 16mm).
 *
 * Drawn into a 2D canvas carried as a CanvasTexture, so `disposeGenesisGlyph` frees BOTH the
 * material and its `.map` (material.dispose() does not release the texture).
 */
const LABEL_CANVAS_W = 128
const LABEL_CANVAS_H = 64
/** World cap-height of a label, mm. Half the old 16mm billboard so it stays subtle next to a 40mm
 *  half-extent plane -- part of the scene, not a sticker. */
const LABEL_HEIGHT_MM = 3.5 // was 5 (11-02: smaller planes), 7 before 11-01
/** Inset of the label's outer edge from the plane's corner, mm -- pins it just inside the corner. */
const LABEL_CORNER_INSET_MM = 2
// Q-75 (Operator verbatim: "I like the newer smaller Halo but ... it could be even more muted or fainter
// so that way it's not visually distracting but is present for the user's reference while orbiting").
// The label is dialled down: lower quad opacity, a lighter font weight, and a softer halo-blue glow
// (smaller shadowBlur). Still drawn in --vp-construction-plane blue and still legible at typical zoom
// -- just quieter. Named so a render-gate pin can assert the reduced weight.
const LABEL_OPACITY = 0.35 // was 0.5 (11-01: quieter planes), 0.9 before Q-75
const LABEL_FONT_WEIGHT = 500 // was 600
const LABEL_GLOW_BLUR = 6 // outer halo pass, was 10
const LABEL_GLOW_BLUR_CORE = 2 // tighter core pass, was 4

function buildPlaneLabel(label: string, frame: PlaneFrame, color: number, corner: boolean): THREE.Mesh {
  const canvas = document.createElement('canvas')
  canvas.width = LABEL_CANVAS_W
  canvas.height = LABEL_CANVAS_H
  const ctx = canvas.getContext('2d')
  const hex = `#${color.toString(16).padStart(6, '0')}`
  if (ctx !== null) {
    ctx.clearRect(0, 0, LABEL_CANVAS_W, LABEL_CANVAS_H)
    // Medium weight (not heavy bold) in the plane's own blue, with a soft glow of the same blue so
    // the label reads as an extension of the halo-blue perimeter rather than a stuck-on white sticker.
    ctx.font = `${LABEL_FONT_WEIGHT} 40px system-ui, sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.shadowColor = hex
    ctx.shadowBlur = LABEL_GLOW_BLUR
    ctx.fillStyle = hex
    ctx.fillText(label, LABEL_CANVAS_W / 2, LABEL_CANVAS_H / 2)
    // A tighter second pass firms up the core without adding a second colour.
    ctx.shadowBlur = LABEL_GLOW_BLUR_CORE
    ctx.fillText(label, LABEL_CANVAS_W / 2, LABEL_CANVAS_H / 2)
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.needsUpdate = true

  // A coplanar quad in the plane's own (u,v): the label lies FLAT in the plane and foreshortens with
  // it. Pinned at the +u/+v (top-right) corner, its outer edge inset from the corner by a small margin.
  const h = PLANE_SIZE_MM
  const labelH = LABEL_HEIGHT_MM
  const labelW = labelH * (LABEL_CANVAS_W / LABEL_CANVAS_H)
  const uMax = h - LABEL_CORNER_INSET_MM
  const uMin = uMax - labelW
  const vMax = h - LABEL_CORNER_INSET_MM
  const vMin = vMax - labelH
  const [su, sv] = corner ? positiveSigns(frame) : [1, 1]
  const p00 = toWorld(frame, su * uMin, sv * vMin)
  const p10 = toWorld(frame, su * uMax, sv * vMin)
  const p11 = toWorld(frame, su * uMax, sv * vMax)
  const p01 = toWorld(frame, su * uMin, sv * vMax)
  const geom = new THREE.BufferGeometry()
  geom.setAttribute('position', new THREE.Float32BufferAttribute([
    p00.x, p00.y, p00.z, p10.x, p10.y, p10.z, p11.x, p11.y, p11.z,
    p00.x, p00.y, p00.z, p11.x, p11.y, p11.z, p01.x, p01.y, p01.z,
  ], 3))
  // UV origin bottom-left; local +u -> texture +u, local +v -> texture +v keeps the initials upright.
  geom.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1], 2))

  const material = new THREE.MeshBasicMaterial({
    map: texture,
    transparent: true,
    opacity: LABEL_OPACITY,
    depthTest: true,
    depthWrite: false,
    side: THREE.DoubleSide, // readable from either face, like the plane fill it sits on
  })
  const mesh = new THREE.Mesh(geom, material)
  // The label is decorative furniture: it must NEVER be a pick target. Unlike the old Sprite, a Mesh
  // DOES carry a `face`, so the downstream `hit.face != null` filter in resolveBasePlanePick would
  // otherwise let the label be picked INSTEAD of the plane it names. A no-op raycast is now the sole
  // guard that keeps it out of every ray, in the browser and in DOM-less harnesses alike.
  mesh.raycast = () => {}
  // Above the fills so the initials always read; still after the ambient plane it labels.
  mesh.renderOrder = AMBIENT_RENDER_ORDER + 0.5
  // Identity tag so a render-gate test can assert WHICH plane a coplanar label names (there are no
  // Sprites in the scene any more -- the test keys off this instead of an instanceof Sprite check).
  mesh.userData.planeLabel = label
  return mesh
}

/** A bounded plane: outline + faint double-sided fill. `depthTest:false` is NOT used -- the root's
 *  render order only resolves the coplanar sketch-grid tie, while the glyph remains real geometry
 *  in the scene and occludes correctly behind solids. `label` (the plane's XY/YZ/XZ initials) is
 *  drawn as a coplanar corner quad on the ambient (always-on) layer only, so the hover/selection
 *  emphasis glyph does not stack a second label over the ambient one it pops over. */
function buildPlaneGlyph(frame: PlaneFrame, variant: GenesisGlyphVariant, label?: string, corner = false): THREE.Object3D {
  const group = new THREE.Group()
  const h = PLANE_SIZE_MM
  // An origin plane sits in its axes' positive corner; a construction plane stays centred on its own
  // origin (the face it was offset from). Corners keep the frame's winding either way, so the fill's
  // facing is the frame normal (a flipped offset plane faces the other way).
  const [su, sv] = corner ? positiveSigns(frame) : [1, 1]
  const quad: Array<[number, number]> = corner ? [[0, 0], [su * h, 0], [su * h, sv * h], [0, sv * h]] : [[-h, -h], [h, -h], [h, h], [-h, h]]
  if (su * sv < 0) quad.reverse()
  const corners = quad.map(([u, v]) => toWorld(frame, u, v))

  const outline = new THREE.LineLoop(
    new THREE.BufferGeometry().setFromPoints(corners),
    variant === 'ambient'
      ? new THREE.LineBasicMaterial({ color: PLANE_EDGE_COLOR, transparent: true, opacity: AMBIENT_LINE_OPACITY })
      : new THREE.LineBasicMaterial({ color: PLANE_EDGE_COLOR }),
  )

  // Two triangles over the same four corners.
  const fillGeom = new THREE.BufferGeometry().setFromPoints([
    corners[0], corners[1], corners[2],
    corners[0], corners[2], corners[3],
  ])
  fillGeom.computeVertexNormals()
  const fill = new THREE.Mesh(
    fillGeom,
    new THREE.MeshBasicMaterial({
      color: PLANE_FILL_COLOR,
      transparent: true,
      opacity: variant === 'ambient' ? AMBIENT_FILL_OPACITY : 0.18,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  )

  group.add(outline, fill)
  // The corner label is a canvas-textured coplanar quad; it needs a DOM. `resolveBasePlanePick` and
  // its pure-math unit tests build these glyphs in a DOM-less Node environment where there is no
  // viewport to label at all -- guarding on `document` keeps the label a browser/jsdom-only decoration
  // without coupling the pure resolver to a DOM. This is an environment-capability guard (no canvas
  // exists), not a product behavior fallback: every rendering context has a document and shows the label.
  if (label !== undefined && variant === 'ambient' && typeof document !== 'undefined') {
    group.add(buildPlaneLabel(label, frame, PLANE_EDGE_COLOR, corner))
  }
  return group
}

/** A small camera-facing X/Y/Z letter for an axis tip. A Sprite (not a coplanar quad like the plane
 *  label) so the axis name stays readable from EVERY orbit angle -- the orientation triad's whole job
 *  is to answer "which way is X" at any camera. Drawn in the axis colour; a no-op raycast keeps it out
 *  of every pick, exactly like the plane label. Carried on a CanvasTexture that disposeGenesisGlyph
 *  frees explicitly. */
function buildAxisLetter(letter: string, tip: THREE.Vector3, dir: THREE.Vector3, color: number, ambient: boolean): THREE.Sprite {
  const canvas = document.createElement('canvas')
  canvas.width = TRIAD_LETTER_CANVAS
  canvas.height = TRIAD_LETTER_CANVAS
  const ctx = canvas.getContext('2d')
  const hex = `#${color.toString(16).padStart(6, '0')}`
  if (ctx !== null) {
    ctx.clearRect(0, 0, TRIAD_LETTER_CANVAS, TRIAD_LETTER_CANVAS)
    ctx.font = '700 44px system-ui, sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = hex
    ctx.fillText(letter, TRIAD_LETTER_CANVAS / 2, TRIAD_LETTER_CANVAS / 2)
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.needsUpdate = true
  const material = new THREE.SpriteMaterial({ map: texture, transparent: true, opacity: ambient ? 0.85 : 1, depthTest: true, depthWrite: false })
  const sprite = new THREE.Sprite(material)
  // Just beyond the arrowhead apex so the letter never overlaps the cone.
  sprite.position.copy(tip).addScaledVector(dir, TRIAD_ARROW_LEN_MM + TRIAD_LETTER_MM * 0.55)
  sprite.scale.set(TRIAD_LETTER_MM, TRIAD_LETTER_MM, 1)
  sprite.raycast = () => {} // decorative furniture, never a pick target
  sprite.userData.axisLabel = letter
  return sprite
}

/** The Origin: a proper XYZ orientation triad -- three token-coloured arms (X red / Y green / Z blue)
 *  from the world origin, each capped with a cone arrowhead and an X/Y/Z letter at the tip. The
 *  'ambient' (always-on) variant renders it subtly (TRIAD_AMBIENT_OPACITY) as the orbit reference; the
 *  'emphasis' hover/selection variant stays fully opaque. Colours come from --vp-axis-x/y/z, matching
 *  the CAM viewport's WCS triad and the nav view-cube arrows. */
function buildOriginGlyph(variant: GenesisGlyphVariant): THREE.Object3D {
  const group = new THREE.Group()
  const ambient = variant === 'ambient'
  const dirs: Array<[number, number, number]> = [[1, 0, 0], [0, 1, 0], [0, 0, 1]]
  dirs.forEach(([x, y, z], i) => {
    const color = AXIS_COLORS[i]
    const dir = new THREE.Vector3(x, y, z)
    const tip = dir.clone().multiplyScalar(AXIS_MM)
    // Arm line: origin -> tip.
    const lineMat = ambient
      ? new THREE.LineBasicMaterial({ color, transparent: true, opacity: TRIAD_AMBIENT_OPACITY })
      : new THREE.LineBasicMaterial({ color })
    group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), tip]), lineMat))
    // Cone arrowhead: default cone points +Y, so rotate +Y -> the axis direction and seat its base at
    // the arm tip (apex extends one length beyond).
    const coneMat = ambient
      ? new THREE.MeshBasicMaterial({ color, transparent: true, opacity: TRIAD_AMBIENT_OPACITY, depthWrite: false })
      : new THREE.MeshBasicMaterial({ color, depthWrite: false })
    const cone = new THREE.Mesh(new THREE.ConeGeometry(TRIAD_ARROW_RADIUS_MM, TRIAD_ARROW_LEN_MM, 12), coneMat)
    cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir)
    cone.position.copy(tip).addScaledVector(dir, TRIAD_ARROW_LEN_MM / 2)
    cone.raycast = () => {} // decorative furniture, never a pick target
    group.add(cone)
    // X/Y/Z letter at the tip -- browser/jsdom only (DOM-less pure-math harnesses skip it, like the
    // plane label). The typeof-document guard keeps the pure resolver DOM-free.
    if (typeof document !== 'undefined') group.add(buildAxisLetter(AXIS_LABELS[i], tip, dir, color, ambient))
  })
  return group
}

/** One part editor (11-02): the X, Y and Z axes as rows of the Origin folder, each drawn through
 *  the part origin as a long thin line in its axis colour, each with its own eye. View furniture,
 *  not history: the ids live only in the per-row hidden preference. */
export const AXIS_LINE_IDS = ['axis:X', 'axis:Y', 'axis:Z'] as const
const AXIS_LINE_HALF_MM = 1000
const AXIS_LINE_OPACITY = 0.35
const AXIS_STUB_OPACITY = 0.9
const AXIS_DASH_MM = 2.5

export function buildAxisLineGlyph(id: string): THREE.Object3D | null {
  const i = (AXIS_LINE_IDS as readonly string[]).indexOf(id)
  if (i < 0) return null
  const dir = new THREE.Vector3(i === 0 ? 1 : 0, i === 1 ? 1 : 0, i === 2 ? 1 : 0)
  const at = (mm: number) => dir.clone().multiplyScalar(mm)
  const group = new THREE.Group()
  // 11-02 (owner: "less polished"): a solid stub along the planes' edge on the positive side, then a
  // quiet dash out to the horizon both ways, so the axes point the way without slicing the view.
  const solid = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints([at(0), at(PLANE_SIZE_MM)]),
    new THREE.LineBasicMaterial({ color: AXIS_COLORS[i], transparent: true, opacity: AXIS_STUB_OPACITY, depthWrite: false }),
  )
  const dashed = new THREE.LineSegments(
    new THREE.BufferGeometry().setFromPoints([at(PLANE_SIZE_MM), at(AXIS_LINE_HALF_MM), at(0), at(-AXIS_LINE_HALF_MM)]),
    new THREE.LineDashedMaterial({ color: AXIS_COLORS[i], transparent: true, opacity: AXIS_LINE_OPACITY, dashSize: AXIS_DASH_MM, gapSize: AXIS_DASH_MM, depthWrite: false }),
  )
  dashed.computeLineDistances()
  for (const line of [solid, dashed]) {
    line.raycast = () => {} // view furniture, never a pick target
    line.renderOrder = AMBIENT_RENDER_ORDER
  }
  group.add(solid, dashed)
  group.renderOrder = AMBIENT_RENDER_ORDER
  group.userData.axisLineId = id
  return group
}

/**
 * The glyph for a genesis node id, or null when `nodeId` is not one. Caller owns adding it to the
 * scene and calling `disposeGenesisGlyph` when the selection changes.
 *
 * WO UI-17 (criterion 5): `variant` defaults to 'emphasis' -- the pre-existing hover/selection
 * call sites are byte-identical in behavior; the page's new always-on layer passes 'ambient'.
 */
export function buildGenesisGlyph(nodeId: string | null, variant: GenesisGlyphVariant = 'emphasis'): THREE.Object3D | null {
  if (nodeId === null) return null
  let glyph: THREE.Object3D | null = null
  if (nodeId === ORIGIN_NODE_ID) glyph = buildOriginGlyph(variant)
  else {
    const plane = BASE_PLANE_BY_NODE_ID[nodeId]
    glyph = plane === undefined ? null : buildPlaneGlyph(BASE_PLANE_FRAMES[plane], variant, BASE_PLANE_LABELS[plane], true)
  }
  // WO SKC-15C (audit major #1): stamp the source node id so a render-gate test can assert WHICH
  // genesis glyph the viewport drew (hover-preview vs sticky-selection), not merely that "a glyph"
  // appeared. Not read by any rendering path -- purely an identity tag on scene metadata.
  // WO UI-17: the variant is stamped too, so the planes-visible test can tell the always-on
  // ambient layer apart from a hover/selection emphasis glyph over the same node.
  if (glyph !== null) {
    glyph.renderOrder = variant === 'ambient' ? AMBIENT_RENDER_ORDER : EMPHASIS_RENDER_ORDER
    glyph.userData.genesisNodeId = nodeId
    glyph.userData.genesisVariant = variant
  }
  return glyph
}

/** A first-class construction-plane sheet. It deliberately reuses the same
 * bounded plane geometry, token colors, in-plane label, and emphasis levels
 * as the permanent XY/XZ/YZ furniture; only its identity metadata differs. */
export function buildReferencePlaneGlyph(
  nodeId: string,
  frame: PlaneFrame,
  label: string,
  variant: GenesisGlyphVariant = 'ambient',
): THREE.Object3D {
  const glyph = buildPlaneGlyph(frame, variant, label)
  glyph.renderOrder = variant === 'ambient' ? AMBIENT_RENDER_ORDER : EMPHASIS_RENDER_ORDER
  glyph.userData.referencePlaneNodeId = nodeId
  glyph.userData.referencePlaneVariant = variant
  return glyph
}

/** Frees every geometry/material the glyph owns (it owns all of them -- nothing is shared). The
 *  coplanar plane-label Mesh owns its own BufferGeometry AND a CanvasTexture on its material that
 *  material.dispose() does not release, so its `.map` is freed explicitly. */
export function disposeGenesisGlyph(glyph: THREE.Object3D): void {
  const disposeMaterial = (material: THREE.Material): void => {
    const map = (material as Partial<THREE.MeshBasicMaterial>).map
    map?.dispose()
    material.dispose()
  }
  glyph.traverse((obj) => {
    const withGeom = obj as Partial<THREE.Mesh>
    // Sprites (the X/Y/Z axis letters) share a single module-level BufferGeometry in three.js; disposing
    // it would corrupt every other Sprite in the app. Only Meshes/Lines own their geometry here. The
    // Sprite's per-instance SpriteMaterial and its CanvasTexture map ARE freed below.
    if (obj.type !== 'Sprite') withGeom.geometry?.dispose()
    const material = withGeom.material
    if (Array.isArray(material)) material.forEach(disposeMaterial)
    else if (material != null) disposeMaterial(material)
  })
}

/** The floor (11-02, owner: "the XY grid is an obvious floor"; then "less polished"): most work is
 *  2.5D/3D on XY, so the part sits on a grid at Z 0 that runs out to the horizon. Drawn by the GPU
 *  per pixel, so every line is one pixel and anti-aliased at any zoom: minor lines every 10 mm, major
 *  every 50 mm; the minor lines step aside before they turn to mush, and the whole floor fades with
 *  distance from the camera, not from the origin, so it reads as even ground wherever you orbit. A
 *  faint lift under the lines makes the ground a shade lighter than the sky. One toggle id, shown
 *  unless hidden (the eye preference that turns the origin planes, so it needs no store of its own). */
export const FLOOR_GRID_ID = 'floor:XY'
const FLOOR_EXTENT_MM = 4000
const FLOOR_MINOR_MM = 10
const FLOOR_MAJOR_MM = 50
const FLOOR_MINOR_ALPHA = 0.1
const FLOOR_MAJOR_ALPHA = 0.22
const FLOOR_LIFT_ALPHA = 0.06
/** The guide token and line opacity the sketch-plane grid shares with the floor grid (P2-24). */
export const FLOOR_GRID_TOKEN = '--sketch-badge'
export const FLOOR_GRID_LINE_ALPHA = FLOOR_MAJOR_ALPHA

const FLOOR_VERTEX = /* glsl */ `
varying vec3 vWorld;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`

const FLOOR_FRAGMENT = /* glsl */ `
uniform vec3 uColor;
uniform float uMinor;
uniform float uMajor;
uniform float uMinorA;
uniform float uMajorA;
uniform float uLiftA;
varying vec3 vWorld;
float lineAt(vec2 p, float step) {
  vec2 c = p / step;
  vec2 g = abs(fract(c - 0.5) - 0.5) / fwidth(c);
  return 1.0 - min(min(g.x, g.y), 1.0);
}
void main() {
  vec2 p = vWorld.xy;
  float px = max(fwidth(p.x), fwidth(p.y));            // mm per pixel here
  float minorOn = 1.0 - smoothstep(uMinor * 0.12, uMinor * 0.3, px);
  float majorOn = 1.0 - smoothstep(uMajor * 0.12, uMajor * 0.3, px);
  float a = max(lineAt(p, uMinor) * uMinorA * minorOn, lineAt(p, uMajor) * uMajorA * majorOn);
  if (min(abs(p.x), abs(p.y)) < px * 1.5) a = 0.0;      // the X and Y axis rows draw there
  float reach = max(length(cameraPosition), 1.0);
  float fade = 1.0 - smoothstep(reach * 1.5, reach * 5.0, length(cameraPosition - vWorld));
  float under = cameraPosition.z < 0.0 ? 0.35 : 1.0;   // seen from below, the floor steps back
  gl_FragColor = vec4(uColor, (a + uLiftA) * fade * under);
}`

/** The floor grid at Z 0. View furniture: never a pick target, never writes depth. */
export function buildFloorGridGlyph(): THREE.Object3D {
  const material = new THREE.ShaderMaterial({
    vertexShader: FLOOR_VERTEX,
    fragmentShader: FLOOR_FRAGMENT,
    uniforms: {
      uColor: { value: new THREE.Color(asNumber(FLOOR_GRID_TOKEN)) },
      uMinor: { value: FLOOR_MINOR_MM },
      uMajor: { value: FLOOR_MAJOR_MM },
      uMinorA: { value: FLOOR_MINOR_ALPHA },
      uMajorA: { value: FLOOR_MAJOR_ALPHA },
      uLiftA: { value: FLOOR_LIFT_ALPHA },
    },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  })
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(FLOOR_EXTENT_MM, FLOOR_EXTENT_MM), material)
  floor.raycast = () => {} // view furniture, never a pick target
  floor.renderOrder = AMBIENT_RENDER_ORDER - 2
  floor.userData.floorGrid = true
  const group = new THREE.Group()
  group.add(floor)
  group.userData.floorGrid = true
  return group
}
