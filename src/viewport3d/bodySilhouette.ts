// LATER-40 prototype: the outline of a smooth surface as the camera sees it, for the
// edges-only (Unshaded / wireframe) display. A sphere has no topological edges, so
// that display showed nothing at all; a cylinder showed only its end circles. CAD
// programs draw the silhouette (contour) of curved faces from the current view.
//
// How: each triangle of a curved face (its three vertex normals are not all equal)
// becomes one instance of a screen-space fat line. The vertex shader evaluates
// g = n . v at the three corners (n the smooth surface normal, v the direction to
// the eye; constant for an orthographic camera) and joins the two points where g
// changes sign (Hertzmann & Zorin, "Illustrating smooth surfaces", 2000). Neighbour
// triangles share their crossing points, so the outline is one continuous, smooth
// curve. A triangle with no crossing collapses outside the clip volume. Everything
// view-dependent runs on the GPU: turning the camera costs no page-thread work, and
// the one-time CPU pass is linear in the body's triangle count.
//
// Planar faces never contribute (flat normals), so boxes, prisms and every existing
// topological edge render exactly as before.

import * as THREE from 'three'
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js'
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js'
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js'

/** Floats per curved triangle: p0 p1 p2 n0 n1 n2. */
export const SILHOUETTE_TRIANGLE_STRIDE = 18

/** The outline is drawn where n . v crosses this, a hair behind exact grazing. Standard views put
 *  whole rows of tessellation vertices at exactly n . v = 0 (a sphere's equator from the top), where
 *  an exact sign test finds no crossing at all; the bias makes such a row read as just-hidden, so
 *  the outline runs along it instead of vanishing. */
export const SILHOUETTE_GRAZE_BIAS = 1e-4

/** Vertex normals closer than this (1 - cos) count as one flat normal. */
const FLAT_NORMAL_EPSILON = 1e-6

/** Upload version of a body attribute (an interleaved one keeps it on its shared buffer). */
function attributeVersion(a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute | null | undefined): number {
  if (a == null) return -1
  return a instanceof THREE.InterleavedBufferAttribute ? a.data.version : a.version
}

function geometryKey(geometry: THREE.BufferGeometry): string {
  const p = geometry.getAttribute('position')
  const i = geometry.getIndex()
  return `${geometry.uuid}:${attributeVersion(p)}:${p?.count ?? 0}:${attributeVersion(i)}:${i?.count ?? 0}`
}

/**
 * Pure: the curved triangles of an indexed or non-indexed body mesh, packed
 * p0 p1 p2 n0 n1 n2 (18 floats each). A triangle is curved when its three
 * vertex normals differ; zero-area (collapsed / hidden) triangles are skipped.
 */
export function curvedTriangleData(
  position: ArrayLike<number>,
  normal: ArrayLike<number>,
  index: ArrayLike<number> | null,
): Float32Array {
  const triCount = Math.floor((index === null ? position.length / 3 : index.length) / 3)
  const out = new Float32Array(triCount * SILHOUETTE_TRIANGLE_STRIDE)
  let w = 0
  for (let t = 0; t < triCount; t++) {
    const a = index === null ? t * 3 : index[t * 3]
    const b = index === null ? t * 3 + 1 : index[t * 3 + 1]
    const c = index === null ? t * 3 + 2 : index[t * 3 + 2]
    const na = a * 3, nb = b * 3, nc = c * 3
    const dab = normal[na] * normal[nb] + normal[na + 1] * normal[nb + 1] + normal[na + 2] * normal[nb + 2]
    const dac = normal[na] * normal[nc] + normal[na + 1] * normal[nc + 1] + normal[na + 2] * normal[nc + 2]
    if (dab > 1 - FLAT_NORMAL_EPSILON && dac > 1 - FLAT_NORMAL_EPSILON) continue
    const ux = position[nb] - position[na], uy = position[nb + 1] - position[na + 1], uz = position[nb + 2] - position[na + 2]
    const vx = position[nc] - position[na], vy = position[nc + 1] - position[na + 1], vz = position[nc + 2] - position[na + 2]
    const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx
    if (cx * cx + cy * cy + cz * cz === 0) continue
    for (const v of [na, nb, nc]) { out[w++] = position[v]; out[w++] = position[v + 1]; out[w++] = position[v + 2] }
    for (const v of [na, nb, nc]) { out[w++] = normal[v]; out[w++] = normal[v + 1]; out[w++] = normal[v + 2] }
  }
  return w === out.length ? out : out.slice(0, w)
}

/** The curved triangles of a body geometry (built only while the edges-only style is on). */
export function curvedTrianglesOf(geometry: THREE.BufferGeometry): Float32Array {
  const p = geometry.getAttribute('position')
  const n = geometry.getAttribute('normal')
  const index = geometry.getIndex()
  if (p === undefined || n === undefined) return new Float32Array(0)
  return curvedTriangleData(p.array as ArrayLike<number>, n.array as ArrayLike<number>, index === null ? null : index.array as ArrayLike<number>)
}

/**
 * CPU mirror of the shader (tests and measurement): the silhouette segments of
 * packed curved triangles for an eye. `eye` is a point (perspective) or, with
 * `orthoDir`, the direction toward the viewer.
 */
export function silhouetteSegmentsFor(
  data: Float32Array,
  view: { eye: readonly [number, number, number] } | { orthoDir: readonly [number, number, number] },
): Array<[[number, number, number], [number, number, number]]> {
  const segs: Array<[[number, number, number], [number, number, number]]> = []
  const g = [0, 0, 0]
  for (let o = 0; o + SILHOUETTE_TRIANGLE_STRIDE <= data.length; o += SILHOUETTE_TRIANGLE_STRIDE) {
    for (let k = 0; k < 3; k++) {
      const px = data[o + k * 3], py = data[o + k * 3 + 1], pz = data[o + k * 3 + 2]
      const nx = data[o + 9 + k * 3], ny = data[o + 9 + k * 3 + 1], nz = data[o + 9 + k * 3 + 2]
      let vx: number, vy: number, vz: number
      if ('eye' in view) { vx = view.eye[0] - px; vy = view.eye[1] - py; vz = view.eye[2] - pz }
      else { [vx, vy, vz] = view.orthoDir }
      const l = Math.hypot(vx, vy, vz) || 1
      g[k] = (nx * vx + ny * vy + nz * vz) / l - SILHOUETTE_GRAZE_BIAS
    }
    const pts: Array<[number, number, number]> = []
    for (const [i, j] of [[0, 1], [1, 2], [2, 0]] as const) {
      if ((g[i] >= 0) === (g[j] >= 0)) continue
      const t = g[i] / (g[i] - g[j])
      pts.push([0, 1, 2].map((c) => data[o + i * 3 + c] + (data[o + j * 3 + c] - data[o + i * 3 + c]) * t) as [number, number, number])
    }
    if (pts.length === 2) segs.push([pts[0], pts[1]])
  }
  return segs
}

const DECLARATION = 'attribute vec3 instanceStart;\n\t\tattribute vec3 instanceEnd;'
const MAIN = 'void main() {'
const CLIP_ASSIGNMENT = 'gl_Position = clip;'

const SILHOUETTE_GLSL = /* glsl */`
		attribute vec3 silP0;
		attribute vec3 silP1;
		attribute vec3 silP2;
		attribute vec3 silN0;
		attribute vec3 silN1;
		attribute vec3 silN2;
		vec3 instanceStart;
		vec3 instanceEnd;
		bool silHidden;

		float silG( const in vec3 p, const in vec3 n, const in bool persp ) {
			vec3 nv = normalize( normalMatrix * n );
			vec3 v = persp ? normalize( - ( modelViewMatrix * vec4( p, 1.0 ) ).xyz ) : vec3( 0.0, 0.0, 1.0 );
			return dot( nv, v ) - ${SILHOUETTE_GRAZE_BIAS.toExponential()};
		}

		void silCross( const in vec3 pa, const in vec3 pb, const in float ga, const in float gb, inout int count ) {
			if ( ( ga >= 0.0 ) == ( gb >= 0.0 ) ) return;
			vec3 q = mix( pa, pb, ga / ( ga - gb ) );
			if ( count == 0 ) instanceStart = q; else instanceEnd = q;
			count += 1;
		}

		void silhouetteSegment() {
			bool persp = ( projectionMatrix[ 2 ][ 3 ] == - 1.0 );
			float g0 = silG( silP0, silN0, persp );
			float g1 = silG( silP1, silN1, persp );
			float g2 = silG( silP2, silN2, persp );
			int count = 0;
			instanceStart = silP0;
			instanceEnd = silP0;
			silCross( silP0, silP1, g0, g1, count );
			silCross( silP1, silP2, g1, g2, count );
			silCross( silP2, silP0, g2, g0, count );
			silHidden = count < 2;
		}
`

/** LineMaterial whose segment endpoints come from the silhouette shader. */
export function createSilhouetteMaterial(parameters: ConstructorParameters<typeof LineMaterial>[0]): LineMaterial {
  const material = new LineMaterial(parameters)
  material.onBeforeCompile = (shader) => {
    for (const needle of [DECLARATION, MAIN, CLIP_ASSIGNMENT]) {
      if (!shader.vertexShader.includes(needle)) throw new Error(`bodySilhouette: LineMaterial shader no longer has "${needle}"`)
    }
    shader.vertexShader = shader.vertexShader
      .replace(DECLARATION, SILHOUETTE_GLSL)
      .replace(MAIN, `${MAIN}\n\t\t\tsilhouetteSegment();`)
      .replace(CLIP_ASSIGNMENT, `${CLIP_ASSIGNMENT}\n\t\t\tif ( silHidden ) gl_Position = vec4( 0.0, 0.0, 2.0, 1.0 );`)
  }
  material.customProgramCacheKey = () => 'body-silhouette:1'
  return material
}

/** The fat-line geometry carrying one instance per curved triangle. */
export function createSilhouetteGeometry(data: Float32Array, bounds?: THREE.BufferGeometry): LineSegmentsGeometry {
  const geometry = new LineSegmentsGeometry()
  const buffer = new THREE.InstancedInterleavedBuffer(data, SILHOUETTE_TRIANGLE_STRIDE, 1)
  // Nothing reads the triangles back on the page thread (no picking, preset bounds): free the CPU
  // copy once the GPU has it, so a large body does not hold its outline data twice.
  buffer.onUpload(function (this: { array: unknown }) { this.array = null })
  const names = ['silP0', 'silP1', 'silP2', 'silN0', 'silN1', 'silN2']
  names.forEach((name, k) => geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(buffer, 3, k * 3)))
  geometry.instanceCount = data.length / SILHOUETTE_TRIANGLE_STRIDE
  // LineSegmentsGeometry derives bounds from instanceStart, which this geometry
  // does not carry: take the body's own bounds (the outline lies on the body).
  bounds?.computeBoundingBox()
  bounds?.computeBoundingSphere()
  geometry.boundingBox = bounds?.boundingBox?.clone() ?? new THREE.Box3()
  geometry.boundingSphere = bounds?.boundingSphere?.clone() ?? new THREE.Sphere()
  return geometry
}

const SILHOUETTE_FLAG = 'isBodySilhouette'

function silhouetteChild(edgeLines: THREE.Object3D): LineSegments2 | undefined {
  return edgeLines.children.find((c) => c.userData[SILHOUETTE_FLAG] === true) as LineSegments2 | undefined
}

/** Remove and dispose a fat edge overlay's silhouette child, if any. */
export function detachBodySilhouette(edgeLines: THREE.Object3D): void {
  const child = silhouetteChild(edgeLines)
  if (child === undefined) return
  child.removeFromParent()
  child.geometry.dispose()
  ;(child.material as THREE.Material).dispose()
}

/**
 * Give a fat (screen-space) body edge overlay its silhouette, drawn with the
 * overlay's own color, width, opacity and depth settings so the outline reads
 * as one more edge. A no-op for thin overlays (shaded displays). `bodyGeometry`
 * is read live: when the body's buffers change (a repaint, a hidden face, an
 * edit preview) the outline is rebuilt during the scene's matrix update, before
 * three.js builds its render list, so it never lags the body by a frame.
 */
export function attachBodySilhouette(
  edgeLines: THREE.Object3D,
  bodyGeometry: () => THREE.BufferGeometry | null | undefined,
): LineSegments2 | null {
  detachBodySilhouette(edgeLines)
  const parentMaterial = (edgeLines as THREE.Mesh).material
  if (!(parentMaterial instanceof LineMaterial)) return null
  const material = createSilhouetteMaterial({
    color: parentMaterial.color.getHex(),
    linewidth: parentMaterial.linewidth,
    opacity: parentMaterial.opacity,
    transparent: parentMaterial.transparent,
    worldUnits: false,
    toneMapped: parentMaterial.toneMapped,
    depthTest: parentMaterial.depthTest,
    depthWrite: parentMaterial.depthWrite,
  })
  let builtKey = ''
  const lines = new LineSegments2(createSilhouetteGeometry(new Float32Array(0)), material)
  const sync = (): void => {
    const source = bodyGeometry()
    const key = source == null ? '' : geometryKey(source)
    if (key === builtKey) return
    builtKey = key
    lines.geometry.dispose()
    lines.geometry = createSilhouetteGeometry(source == null ? new Float32Array(0) : curvedTrianglesOf(source), source ?? undefined)
  }
  sync()
  lines.userData[SILHOUETTE_FLAG] = true
  lines.renderOrder = edgeLines.renderOrder
  // Picking stays on the body and its true edges; the outline is view furniture.
  lines.raycast = () => {}
  const updateMatrixWorld = lines.updateMatrixWorld.bind(lines)
  lines.updateMatrixWorld = (force?: boolean) => { sync(); updateMatrixWorld(force) }
  // Follow the owning overlay's live style (resize, hover recolor, mode restyle).
  lines.onBeforeRender = () => {
    material.resolution.copy(parentMaterial.resolution)
    material.linewidth = parentMaterial.linewidth
    material.color.copy(parentMaterial.color)
    material.opacity = parentMaterial.opacity
    material.depthTest = parentMaterial.depthTest
    material.clippingPlanes = parentMaterial.clippingPlanes
  }
  edgeLines.add(lines)
  return lines
}
