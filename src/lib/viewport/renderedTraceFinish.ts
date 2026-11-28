import * as THREE from 'three'
import { APPEARANCE_COLOR_ATTRIBUTE, bakeRenderedAppearance } from './renderedAppearance'
import { createRenderedGeometry, disposeRenderedGeometry } from './renderedGeometry'
import { DEFAULT_RENDERED_SURFACE, FINISH_PATTERNS, renderedSurfaceScalars, resolveGrainAxis, type RenderedSurface } from './renderedMaterials'

/* V5-G3: finishes for the ray-traced Render.
 *
 * The raster finish is an onBeforeCompile patch (renderedMaterials.ts). A path
 * tracer builds its own program from the standard material fields, so it never
 * runs that patch. Rather than fork a pinned tracer's shader, the finish is
 * baked here into ordinary maps every tracer reads (normalMap + roughnessMap)
 * plus a UV/tangent layout that reproduces the raster's world-space pattern:
 *
 * - Lay finishes (machined, brushed) vary only along the lay normal `perp`.
 *   u = dot(p, perp) / tile is the raster phase exactly, on every face. Rows of
 *   the texture scale the tilt by how much of `perp` lies in the face, so a face
 *   the lay runs across stays flat, as it does in the raster.
 * - Grain finishes (fine, coarse, cast) are isotropic noise; each triangle is
 *   projected onto its dominant world plane and samples a periodic noise tile.
 * - Smooth, anodized and painted carry no tilt: scalars only, no maps.
 *
 * Size and angle only move UVs; strength and base roughness pick the bake.
 * The raster shader stays the live look; this is used only to build a trace. */

export type TraceFinishLayout = 'none' | 'lay' | 'grain' | 'planar'

export interface TraceFinishBake {
  layout: TraceFinishLayout
  width: number
  height: number
  /** RGBA8 tangent-space normal map (three.js encoding, n * 0.5 + 0.5). */
  normal: Uint8Array
  /** RGBA8; G is the absolute roughness (material.roughness = 1). */
  roughness: Uint8Array
}

/** Lay rows: row r scales the in-plane tilt by r / (LAY_ROWS - 1). */
export const LAY_ROWS = 17
const BRUSH_CELLS = 100 // fn1 lattice cells per tile; 3.7x and 0.37x octaves stay periodic
const GRAIN_CELLS = 16
/** Planar tiles, in pattern cells: wood repeats every 16 rings, a 2x2 twill every 4 tows. */
const WOOD_CELLS = 16
const WEAVE_CELLS = 4

/** World millimetres covered by one texture tile. Pitches come from
 * FINISH_PATTERNS, the table the raster shader reads: a machined tile is one
 * ridge, a brushed tile BRUSH_CELLS noise cells, a grain tile GRAIN_CELLS. */
export function traceFinishTileMm(finish: RenderedSurface['finish'], size: number) {
  const s = Math.max(0.01, size), p = FINISH_PATTERNS[finish]
  if (p.family === 'none') return 0
  const cells = p.family === 'grain' ? GRAIN_CELLS : p.family === 'planar' ? (p.wave === 'weave' ? WEAVE_CELLS : WOOD_CELLS)
    : p.wave === 'noise' ? BRUSH_CELLS : 1
  return p.pitch * s * cells
}

export function traceFinishLayout(finish: RenderedSurface['finish']): TraceFinishLayout {
  return FINISH_PATTERNS[finish].family
}

// Same hash and smoothing as the GLSL, with the lattice wrapped so a tile repeats.
const fract = (x: number) => x - Math.floor(x)
const mod = (a: number, n: number) => ((a % n) + n) % n
const fh = (n: number) => fract(Math.sin(n) * 43758.5453)
function fn1(x: number, period: number) {
  const i = Math.floor(x); let f = x - i; f = f * f * (3 - 2 * f)
  const a = fh(mod(i, period)), b = fh(mod(i + 1, period))
  return a + (b - a) * f
}
const fh3 = (x: number, y: number, z: number) => fract(Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453)
function fn2(x: number, y: number, period: number) {
  const ix = Math.floor(x), iy = Math.floor(y)
  let fx = x - ix, fy = y - iy
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy)
  const h = (dx: number, dy: number) => fh3(mod(ix + dx, period), mod(iy + dy, period), 0)
  const a = h(0, 0) + (h(1, 0) - h(0, 0)) * fx, b = h(0, 1) + (h(1, 1) - h(0, 1)) * fx
  return a + (b - a) * fy
}

function fn2p(x: number, y: number, px: number, py: number) {
  const ix = Math.floor(x), iy = Math.floor(y)
  let fx = x - ix, fy = y - iy
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy)
  const h = (dx: number, dy: number) => fh3(mod(ix + dx, px), mod(iy + dy, py), 0)
  const a = h(0, 0) + (h(1, 0) - h(0, 0)) * fx, b = h(0, 1) + (h(1, 1) - h(0, 1)) * fx
  return a + (b - a) * fy
}
// The same functions as the GLSL (renderedMaterials.ts), on one tile.
const woodPhase = (cx: number, cy: number) => mod(cy, 16) + 0.9 * (fn2p(mod(cx, 16) / 4, mod(cy, 16) / 4, 4, 4) - 0.5)
const woodRings = (cx: number, cy: number) => {
  const r = woodPhase(cx, cy)
  return 0.5 * Math.sin(2 * Math.PI * r) + 0.25 * Math.sin(4 * Math.PI * r + 1.3)
}
const woodFibre = (cx: number, cy: number) => 0.35 * (fn2p(mod(cx, 16) * 0.5, mod(cy, 16) * 6, 8, 96) - 0.5)
function weave(cx: number, cy: number) {
  const x = mod(cx, 4), y = mod(cy, 4)
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy
  const warp = mod(ix - iy + 4, 4) < 2
  const su = Math.sin(Math.PI * fx), cu = Math.cos(Math.PI * fx), sv = Math.sin(Math.PI * fy), cv = Math.cos(Math.PI * fy)
  return warp
    ? { dHdu: sv * 0.25 * Math.PI * cu, dHdv: Math.PI * cv * (0.75 + 0.25 * su), over: 1 }
    : { dHdu: Math.PI * cu * (0.75 + 0.25 * sv), dHdv: su * 0.25 * Math.PI * cv, over: 0 }
}

function writeNormal(out: Uint8Array, i: number, tx: number, ty: number) {
  const k = 1 / Math.hypot(tx, ty, 1)
  out[i] = Math.round((tx * k * 0.5 + 0.5) * 255)
  out[i + 1] = Math.round((ty * k * 0.5 + 0.5) * 255)
  out[i + 2] = Math.round((k * 0.5 + 0.5) * 255)
  out[i + 3] = 255
}
function writeRoughness(out: Uint8Array, i: number, r: number) {
  const v = Math.round(THREE.MathUtils.clamp(r, 0.04, 1) * 255)
  out[i] = v; out[i + 1] = v; out[i + 2] = v; out[i + 3] = 255
}

const bakes = new Map<string, TraceFinishBake>()

/** Pixels for one finish. Cached by the only inputs that change pixels. */
export function bakeTraceFinish(surface: Readonly<RenderedSurface>): TraceFinishBake {
  const scalars = renderedSurfaceScalars(surface)
  const layout = traceFinishLayout(surface.finish)
  const key = [surface.finish, scalars.strength, scalars.roughness].join('|')
  const cached = bakes.get(key)
  if (cached) return cached
  const strength = scalars.strength, base = scalars.roughness, pat = FINISH_PATTERNS[surface.finish]
  let bake: TraceFinishBake
  if (layout === 'lay') {
    const width = pat.wave === 'cos' ? 64 : 1024, height = LAY_ROWS
    const normal = new Uint8Array(width * height * 4), roughness = new Uint8Array(width * height * 4)
    for (let x = 0; x < width; x++) {
      const t = (x + 0.5) / width
      let tilt: number, dr = 0
      if (pat.wave === 'cos') {
        tilt = pat.tilt * strength * Math.cos(2 * Math.PI * t)
      } else {
        const s = t * BRUSH_CELLS, e = 0.01
        const g = (fn1(s + e, 100) - fn1(s - e, 100)) / (2 * e)
          + 0.5 * (fn1(s * 3.7 + e, 370) - fn1(s * 3.7 - e, 370)) / (2 * e)
        tilt = pat.tilt * strength * g
        dr = pat.rough * strength * (fn1(s * 0.37, 37) - 0.5)
      }
      for (let row = 0; row < height; row++) {
        const i = (row * width + x) * 4
        writeNormal(normal, i, tilt * row / (height - 1), 0)
        // Roughness does not depend on the face's orientation in the raster.
        writeRoughness(roughness, i, base + dr)
      }
    }
    bake = { layout, width, height, normal, roughness }
  } else if (layout === 'grain') {
    const width = 256, height = 256
    const normal = new Uint8Array(width * height * 4), roughness = new Uint8Array(width * height * 4)
    const e = 0.15
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const u = (x + 0.5) / width * GRAIN_CELLS, v = (y + 0.5) / height * GRAIN_CELLS
      const c = fn2(u, v, GRAIN_CELLS)
      const gx = (fn2(u + e, v, GRAIN_CELLS) - c) / e, gy = (fn2(u, v + e, GRAIN_CELLS) - c) / e
      const i = (y * width + x) * 4
      writeNormal(normal, i, pat.tilt * strength * gx, pat.tilt * strength * gy)
      writeRoughness(roughness, i, base + pat.rough * strength * (c - 0.5))
    }
    bake = { layout, width, height, normal, roughness }
  } else if (layout === 'planar') {
    const wood = pat.wave === 'wood'
    const size = wood ? 512 : 256, cells = wood ? WOOD_CELLS : WEAVE_CELLS
    const normal = new Uint8Array(size * size * 4), roughness = new Uint8Array(size * size * 4)
    const e = 0.02
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const cx = (x + 0.5) / size * cells, cy = (y + 0.5) / size * cells
      let gu: number, gv: number, dr: number
      if (wood) {
        gu = (woodRings(cx + e, cy) - woodRings(cx, cy) + woodFibre(cx + e, cy) - woodFibre(cx, cy)) / e
        gv = (woodRings(cx, cy + e) - woodRings(cx, cy) + woodFibre(cx, cy + e) - woodFibre(cx, cy)) / e
        dr = pat.rough * strength * 0.5 * Math.sin(2 * Math.PI * woodPhase(cx, cy))
      } else {
        const w = weave(cx, cy)
        gu = w.dHdu; gv = w.dHdv
        dr = pat.rough * strength * (w.over - 0.5)
      }
      const i = (y * size + x) * 4
      writeNormal(normal, i, pat.tilt * strength * gu, pat.tilt * strength * gv)
      writeRoughness(roughness, i, base + dr)
    }
    bake = { layout, width: size, height: size, normal, roughness }
  } else {
    bake = { layout, width: 0, height: 0, normal: new Uint8Array(0), roughness: new Uint8Array(0) }
  }
  if (bakes.size > 32) bakes.clear()
  bakes.set(key, bake)
  return bake
}

function texture(data: Uint8Array, width: number, height: number, layout: TraceFinishLayout) {
  const t = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.UnsignedByteType)
  // Lay rows are amplitudes, not space: never wrap row 0 into row 16.
  t.wrapS = THREE.RepeatWrapping; t.wrapT = layout === 'lay' ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter
  t.generateMipmaps = true
  t.colorSpace = THREE.NoColorSpace
  t.needsUpdate = true
  return t
}

export interface TraceFinishParameters {
  finish: RenderedSurface['finish']
  layout: TraceFinishLayout
  size: number
  strength: number
  /** Radians, as the raster uFinishAngle. */
  angle: number
  tileMm: number
  /** Wood grain axis index (0 = X, 1 = Y, 2 = Z). */
  grainAxis: 0 | 1 | 2
  /** The finish's pattern wave, so a planar layout knows wood from weave. */
  wave: typeof FINISH_PATTERNS[RenderedSurface['finish']]['wave']
}

/** A standard material any tracer reads directly. The caller owns it and its
 * maps; dispose with disposeTraceMaterial. */
export function createTraceMaterial(surface: Partial<RenderedSurface>, envMap?: THREE.Texture | null, size?: { x: number; y: number; z: number }) {
  const full = { ...DEFAULT_RENDERED_SURFACE, ...surface }
  const scalars = renderedSurfaceScalars(full)
  const bake = bakeTraceFinish(full)
  const material = new THREE.MeshPhysicalMaterial({
    color: scalars.color, metalness: scalars.metalness, roughness: scalars.roughness,
    envMapIntensity: scalars.envMapIntensity, envMap: envMap ?? null,
    clearcoat: scalars.clearcoat, clearcoatRoughness: scalars.clearcoatRoughness,
  })
  if (bake.layout !== 'none') {
    material.normalMap = texture(bake.normal, bake.width, bake.height, bake.layout)
    material.roughnessMap = texture(bake.roughness, bake.width, bake.height, bake.layout)
    material.roughness = 1
  }
  const parameters: TraceFinishParameters = {
    finish: full.finish, layout: bake.layout, size: scalars.size, strength: scalars.strength,
    angle: scalars.angle, tileMm: traceFinishTileMm(full.finish, scalars.size),
    grainAxis: resolveGrainAxis(full.grain, size), wave: FINISH_PATTERNS[full.finish].wave,
  }
  material.userData.traceFinish = parameters
  material.name = 'rendered-trace:' + full.metal + ':' + full.finish
  return material
}

export function disposeTraceMaterial(material: THREE.MeshStandardMaterial) {
  material.normalMap?.dispose(); material.roughnessMap?.dispose(); material.dispose()
}

function anyInFace(n: THREE.Vector3, out: THREE.Vector3) {
  out.set(1, 0, 0).addScaledVector(n, -n.x)
  if (out.lengthSq() < 1e-6) out.set(0, 1, 0).addScaledVector(n, -n.y)
  return out.normalize()
}

/** World-space, non-indexed copy of a body with the uv / tangent layout the
 * baked maps expect. Vertex normals are kept, so shading matches the raster. */
export function prepareTraceGeometry(source: THREE.BufferGeometry, matrixWorld: THREE.Matrix4, parameters: TraceFinishParameters) {
  const geometry = (source.index ? source.toNonIndexed() : source.clone())
  for (const name of Object.keys(geometry.attributes)) if (name !== 'position' && name !== 'normal' && name !== APPEARANCE_COLOR_ATTRIBUTE) geometry.deleteAttribute(name)
  geometry.applyMatrix4(matrixWorld)
  if (!geometry.getAttribute('normal')) geometry.computeVertexNormals()
  const position = geometry.getAttribute('position') as THREE.BufferAttribute
  const normal = geometry.getAttribute('normal') as THREE.BufferAttribute
  const count = position.count
  const uv = new Float32Array(count * 2), tangent = new Float32Array(count * 4)
  const { layout, tileMm, angle } = parameters
  const perp = new THREE.Vector3(-Math.sin(angle), Math.cos(angle), 0)
  const p = new THREE.Vector3(), n = new THREE.Vector3(), t = new THREE.Vector3(), b = new THREE.Vector3()
  const a = new THREE.Vector3(), c = new THREE.Vector3(), face = new THREE.Vector3(), eu = new THREE.Vector3(), ev = new THREE.Vector3()
  for (let tri = 0; tri + 2 < count; tri += 3) {
    // Grain picks one projection per triangle so a triangle never mixes planes.
    a.fromBufferAttribute(position, tri); b.fromBufferAttribute(position, tri + 1); c.fromBufferAttribute(position, tri + 2)
    face.subVectors(c, b).cross(a.sub(b))
    const ax = Math.abs(face.x), ay = Math.abs(face.y), az = Math.abs(face.z)
    const axis = az >= ax && az >= ay ? 2 : ax >= ay ? 0 : 1
    for (let k = 0; k < 3; k++) {
      const i = tri + k
      p.fromBufferAttribute(position, i); n.fromBufferAttribute(normal, i).normalize()
      let u = 0, v = 0, w = 1
      if (layout === 'lay') {
        // Exact raster phase; the row carries how much of the lay lies in the face.
        t.copy(perp).addScaledVector(n, -perp.dot(n))
        const inPlane = Math.min(1, t.length())
        // Row 0 is flat, so any in-face direction serves when the lay crosses the face.
        if (inPlane > 1e-6) t.divideScalar(inPlane)
        else anyInFace(n, t)
        u = p.dot(perp) / tileMm
        v = (inPlane * (LAY_ROWS - 1) + 0.5) / LAY_ROWS
      } else if (layout === 'grain') {
        const [ui, vi] = axis === 2 ? [0, 1] : axis === 0 ? [1, 2] : [0, 2]
        u = p.getComponent(ui) / tileMm; v = p.getComponent(vi) / tileMm
        t.set(0, 0, 0).setComponent(ui, 1).addScaledVector(n, -n.getComponent(ui))
        if (t.lengthSq() < 1e-12) t.set(0, 0, 0).setComponent(vi, 1).addScaledVector(n, -n.getComponent(vi))
        t.normalize()
        b.set(0, 0, 0).setComponent(vi, 1)
        // three: bitangent = cross(normal, tangent) * w; point it along +v.
        w = a.crossVectors(n, t).dot(b) < 0 ? -1 : 1
      } else if (layout === 'planar') {
        // Same plane axes and directions as the raster's planar block.
        const [i1, i2] = axis === 2 ? [0, 1] : axis === 0 ? [1, 2] : [0, 2]
        eu.set(0, 0, 0).setComponent(i1, 1); ev.set(0, 0, 0).setComponent(i2, 1)
        if (parameters.wave === 'wood') {
          if (parameters.grainAxis === i2) { eu.set(0, 0, 0).setComponent(i2, 1); ev.set(0, 0, 0).setComponent(i1, 1) }
        } else {
          const ca = Math.cos(angle), sa = Math.sin(angle)
          eu.set(0, 0, 0).setComponent(i1, ca).setComponent(i2, sa); ev.set(0, 0, 0).setComponent(i1, -sa).setComponent(i2, ca)
        }
        u = p.dot(eu) / tileMm; v = p.dot(ev) / tileMm
        t.copy(eu).addScaledVector(n, -eu.dot(n))
        if (t.lengthSq() < 1e-12) anyInFace(n, t)
        t.normalize()
        w = a.crossVectors(n, t).dot(ev) < 0 ? -1 : 1
      } else anyInFace(n, t)
      uv[i * 2] = u; uv[i * 2 + 1] = v
      tangent.set([t.x, t.y, t.z, w], i * 4)
    }
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
  geometry.setAttribute('tangent', new THREE.BufferAttribute(tangent, 4))
  return geometry
}

/** Trace-ready copy of one body: world-space geometry and a finish material. */
export function createTraceMesh(body: THREE.Mesh, surface: Partial<RenderedSurface>, envMap?: THREE.Texture | null) {
  body.updateMatrixWorld()
  const material = createTraceMaterial(surface, envMap, new THREE.Box3().setFromObject(body).getSize(new THREE.Vector3()))
  const displayGeometry = createRenderedGeometry(body.geometry)
  const geometry = prepareTraceGeometry(displayGeometry, body.matrixWorld, material.userData.traceFinish as TraceFinishParameters)
  disposeRenderedGeometry(displayGeometry)
  bakeRenderedAppearance(geometry, material)
  const mesh = new THREE.Mesh(geometry, material)
  mesh.userData.traceSource = body.uuid
  return mesh
}
