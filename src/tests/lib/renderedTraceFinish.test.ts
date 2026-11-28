import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { createRenderedMaterial, DEFAULT_RENDERED_SURFACE, FINISH_FAMILIES, FINISH_PATTERNS, FINISH_WAVES, RENDERED_FINISHES, resolveGrainAxis, RENDERED_METALS, type RenderedSurface } from '../../lib/viewport/renderedMaterials'
import {
  bakeTraceFinish, createTraceMaterial, createTraceMesh, LAY_ROWS, prepareTraceGeometry, traceFinishLayout, traceFinishTileMm,
  type TraceFinishParameters,
} from '../../lib/viewport/renderedTraceFinish'
import { RenderedDisplay } from '../../lib/viewport/renderedDisplay'

// The raster look reads its finish from shader uniforms; capture them without GL.
function rasterOf(surface: RenderedSurface) {
  // V3: the display material is the variant for the surface, so read it after update.
  const rendered = createRenderedMaterial(new THREE.MeshStandardMaterial())
  rendered.update(surface)
  const material = rendered.material
  const shader = { uniforms: {} as Record<string, { value: number }>, vertexShader: '', fragmentShader: '' }
  material.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer)
  const u = shader.uniforms
  return { material, family: FINISH_FAMILIES[u.uFamily.value], wave: u.uWave.value, size: u.uFinishSize.value, strength: u.uFinishStrength.value, angle: u.uFinishAngle.value }
}

const decode = (byte: number) => byte / 255 * 2 - 1
function tilt(normal: Uint8Array, width: number, x: number, row: number) {
  const i = (row * width + x) * 4
  return { x: decode(normal[i]) / decode(normal[i + 2]), y: decode(normal[i + 1]) / decode(normal[i + 2]) }
}
const params = (m: THREE.MeshStandardMaterial) => m.userData.traceFinish as TraceFinishParameters

describe('ray-trace material carries every finish (V5-G3)', () => {
  const surfaces: RenderedSurface[] = []
  for (const finish of RENDERED_FINISHES) for (const metal of ['aluminium', 'brass', 'plastic'] as const)
    surfaces.push({ metal, finish, size: 1.7, strength: 2.5, angle: 30 })

  it.each(surfaces)('$finish on $metal: same scalars and finish parameters as the raster', surface => {
    const raster = rasterOf(surface), trace = createTraceMaterial(surface)
    const p = params(trace)
    expect(FINISH_PATTERNS[p.finish].family).toBe(raster.family)
    expect(FINISH_WAVES.indexOf(FINISH_PATTERNS[p.finish].wave)).toBe(raster.wave)
    expect(p.size).toBeCloseTo(raster.size, 12)
    expect(p.strength).toBeCloseTo(raster.strength, 12)
    expect(p.angle).toBeCloseTo(raster.angle, 12)
    expect(trace.color.getHex()).toBe(raster.material.color.getHex())
    expect(trace.metalness).toBe(raster.material.metalness)
    expect(trace.envMapIntensity).toBe(raster.material.envMapIntensity)
    if (p.layout === 'none') {
      expect(trace.normalMap).toBeNull(); expect(trace.roughnessMap).toBeNull()
      expect(trace.roughness).toBe(raster.material.roughness)
    } else {
      expect(trace.normalMap).toBeInstanceOf(THREE.DataTexture)
      expect(trace.roughnessMap).toBeInstanceOf(THREE.DataTexture)
      // Absolute roughness lives in the map; the scalar must not scale it.
      expect(trace.roughness).toBe(1)
      const bake = bakeTraceFinish(surface), g = bake.roughness
      let mean = 0
      for (let i = 1; i < g.length; i += 4) mean += g[i] / 255
      mean /= g.length / 4
      expect(mean).toBeCloseTo(raster.material.roughness, 1)
    }
  })

  it('maps exactly the finishes that tilt the raster normal', () => {
    expect(RENDERED_FINISHES.map(f => traceFinishLayout(f))).toEqual(['none', 'lay', 'lay', 'grain', 'grain', 'grain', 'none', 'none', 'none', 'planar', 'planar', 'lay'])
  })

  it('machined bakes the raster cosine at full in-plane row, scaled by strength', () => {
    for (const strength of [0.5, 1, 3]) {
      const bake = bakeTraceFinish({ ...DEFAULT_RENDERED_SURFACE, finish: 'machined', strength })
      for (const x of [0, 7, 16, 31, 48]) {
        const t = (x + 0.5) / bake.width
        expect(tilt(bake.normal, bake.width, x, LAY_ROWS - 1).x).toBeCloseTo(0.18 * strength * Math.cos(2 * Math.PI * t), 1)
        // Row 0 is a face the lay runs straight across: flat in the raster too.
        expect(Math.abs(tilt(bake.normal, bake.width, x, 0).x)).toBeLessThan(0.01)
      }
    }
  })

  it('strength 0 bakes flat normals for every tilting finish', () => {
    for (const finish of ['machined', 'brushed', 'fine', 'coarse', 'cast'] as const) {
      const bake = bakeTraceFinish({ ...DEFAULT_RENDERED_SURFACE, finish, strength: 0 })
      let worst = 0
      for (let i = 0; i < bake.normal.length; i += 4) worst = Math.max(worst, Math.abs(decode(bake.normal[i])), Math.abs(decode(bake.normal[i + 1])))
      expect(worst).toBeLessThan(0.01)
    }
  })

  it('grain and brushed relief grows with strength', () => {
    const relief = (finish: RenderedSurface['finish'], strength: number) => {
      const bake = bakeTraceFinish({ ...DEFAULT_RENDERED_SURFACE, finish, strength })
      let sum = 0
      for (let i = 0; i < bake.normal.length; i += 4) sum += Math.abs(decode(bake.normal[i]))
      return sum
    }
    for (const finish of ['brushed', 'fine', 'coarse', 'cast'] as const) expect(relief(finish, 2)).toBeGreaterThan(relief(finish, 1) * 1.5)
  })

  it('tiles are seamless (the pattern wraps)', () => {
    for (const finish of ['machined', 'brushed', 'fine'] as const) {
      const bake = bakeTraceFinish({ ...DEFAULT_RENDERED_SURFACE, finish, strength: 1 })
      const row = bake.layout === 'lay' ? LAY_ROWS - 1 : 0
      const first = tilt(bake.normal, bake.width, 0, row).x, last = tilt(bake.normal, bake.width, bake.width - 1, row).x
      expect(Math.abs(first - last)).toBeLessThan(0.12)
    }
  })

  it('size sets the world tile like the raster pitch', () => {
    expect(traceFinishTileMm('machined', 2)).toBeCloseTo(0.7)
    expect(traceFinishTileMm('brushed', 1)).toBeCloseTo(4)
    expect(traceFinishTileMm('fine', 1) / 16).toBeCloseTo(0.25)
    expect(traceFinishTileMm('coarse', 1) / 16).toBeCloseTo(1)
    expect(traceFinishTileMm('cast', 1) / 16).toBeCloseTo(2.5)
    expect(traceFinishTileMm('smooth', 1)).toBe(0)
  })
})

describe('trace geometry layout', () => {
  const box = () => new THREE.BoxGeometry(10, 20, 5)

  it('lay u is the raster phase dot(p, perp) / tile, with angle and size, on world positions', () => {
    for (const [angle, size] of [[0, 1], [30, 1.7], [90, 0.5]]) {
      const material = createTraceMaterial({ finish: 'machined', angle, size })
      const p = params(material), m = new THREE.Matrix4().makeTranslation(3, -4, 7)
      const g = prepareTraceGeometry(box(), m, p)
      const pos = g.getAttribute('position'), uv = g.getAttribute('uv')
      const perp = new THREE.Vector3(-Math.sin(p.angle), Math.cos(p.angle), 0)
      for (let i = 0; i < pos.count; i += 5) {
        const world = new THREE.Vector3().fromBufferAttribute(pos, i)
        expect(uv.getX(i)).toBeCloseTo(world.dot(perp) / (0.35 * size), 4)
      }
      expect(new THREE.Box3().setFromBufferAttribute(pos as THREE.BufferAttribute).min.z).toBeCloseTo(4.5)
    }
  })

  it('lay rows: top faces full relief, a side the lay crosses flat', () => {
    const p = params(createTraceMaterial({ finish: 'machined', angle: 0 }))
    const g = prepareTraceGeometry(box(), new THREE.Matrix4(), p)
    const nrm = g.getAttribute('normal'), uv = g.getAttribute('uv'), tan = g.getAttribute('tangent')
    for (let i = 0; i < nrm.count; i++) {
      const n = new THREE.Vector3().fromBufferAttribute(nrm, i)
      const row = uv.getY(i) * LAY_ROWS - 0.5
      if (Math.abs(n.z) > 0.9 || Math.abs(n.x) > 0.9) {
        expect(row).toBeCloseTo(LAY_ROWS - 1, 6)
        expect(tan.getY(i)).toBeCloseTo(1, 6) // tilt along perp = +Y at angle 0
      }
      if (Math.abs(n.y) > 0.9) expect(row).toBeCloseTo(0, 6)
    }
  })

  it('grain tangent frames are unit, in the face, and bitangent runs along +v', () => {
    const p = params(createTraceMaterial({ finish: 'coarse', size: 2 }))
    const g = prepareTraceGeometry(box(), new THREE.Matrix4().makeRotationZ(0.3), p)
    const nrm = g.getAttribute('normal'), tan = g.getAttribute('tangent'), uv = g.getAttribute('uv'), pos = g.getAttribute('position')
    for (let tri = 0; tri < pos.count; tri += 3) {
      const n = new THREE.Vector3().fromBufferAttribute(nrm, tri)
      const t = new THREE.Vector3(tan.getX(tri), tan.getY(tri), tan.getZ(tri))
      expect(t.length()).toBeCloseTo(1, 6)
      expect(t.dot(n)).toBeCloseTo(0, 6)
      const b = new THREE.Vector3().crossVectors(n, t).multiplyScalar(tan.getW(tri))
      // Numerically: moving along b on the face increases v (and only weakly u).
      const p0 = new THREE.Vector3().fromBufferAttribute(pos, tri)
      const axis = Math.abs(n.z) >= Math.abs(n.x) && Math.abs(n.z) >= Math.abs(n.y) ? 2 : Math.abs(n.x) >= Math.abs(n.y) ? 0 : 1
      const vi = axis === 1 || axis === 0 ? 2 : 1
      const dv = p0.clone().add(b).getComponent(vi) - p0.getComponent(vi)
      expect(dv).toBeGreaterThan(0)
      expect(uv.getX(tri)).toBeCloseTo(p0.getComponent(axis === 2 ? 0 : axis === 0 ? 1 : 0) / p.tileMm, 6)
    }
  })

  it('keeps only trace attributes and never mutates the source body', () => {
    const source = box(); source.setAttribute('geo23Ao', new THREE.BufferAttribute(new Float32Array(source.getAttribute('position').count), 1))
    const before = (source.getAttribute('position').array as Float32Array).slice()
    const body = new THREE.Mesh(source); body.position.set(5, 5, 5)
    const mesh = createTraceMesh(body, { finish: 'brushed' })
    expect(Object.keys(mesh.geometry.attributes).sort()).toEqual(['normal', 'position', 'tangent', 'uv'])
    expect(mesh.geometry.index).toBeNull()
    expect(source.getAttribute('position').array).toEqual(before)
    expect(source.getAttribute('geo23Ao')).toBeDefined()
  })
})

describe('RenderedDisplay trace scene', () => {
  it('builds one trace mesh per visible body with that part\'s finish, and stays off by default', () => {
    const a = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1)), b = a.clone(), hidden = a.clone()
    hidden.visible = false
    const surfaces = new Map<string, RenderedSurface>([
      ['p1', { ...DEFAULT_RENDERED_SURFACE, metal: 'brass', finish: 'cast', strength: 2 }],
      ['p2', { ...DEFAULT_RENDERED_SURFACE, metal: 'steel', finish: 'brushed', angle: 45 }],
    ])
    const display = Object.assign(Object.create(RenderedDisplay.prototype), {
      entries: new Map([[a, { partId: 'p1' }], [b, { partId: 'p2' }], [hidden, { partId: 'p1' }]]),
      surfaces, environment: { texture: null }, active: false,
    }) as RenderedDisplay
    const { scene, dispose } = display.createTraceScene()
    const meshes = scene.children as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>[]
    expect(meshes).toHaveLength(2)
    expect(params(meshes[0].material)).toMatchObject({ finish: 'cast', strength: 2, layout: 'grain' })
    expect(meshes[0].material.color.getHex()).toBe(RENDERED_METALS.brass.color)
    expect(params(meshes[1].material)).toMatchObject({ finish: 'brushed', layout: 'lay' })
    expect(params(meshes[1].material).angle).toBeCloseTo(Math.PI / 4)
    dispose()
    expect(display.active).toBe(false)
  })
})

describe('wood grain and weave (LATER-45)', () => {
  it('auto grain follows the longest side, an explicit axis wins', () => {
    expect(resolveGrainAxis('auto', { x: 10, y: 80, z: 5 })).toBe(1)
    expect(resolveGrainAxis(undefined, { x: 10, y: 8, z: 50 })).toBe(2)
    expect(resolveGrainAxis('x', { x: 1, y: 80, z: 5 })).toBe(0)
  })

  it.each(['wood', 'carbon'] as const)('%s bakes a tile that varies and repeats with its cell count', finish => {
    const bake = bakeTraceFinish({ ...DEFAULT_RENDERED_SURFACE, finish })
    expect(bake.layout).toBe('planar')
    const spread = new Set<number>()
    for (let i = 0; i < bake.normal.length; i += 4 * 97) spread.add(bake.normal[i + 1])
    expect(spread.size).toBeGreaterThan(8)
    expect(traceFinishTileMm(finish, 1)).toBeCloseTo(FINISH_PATTERNS[finish].pitch * (finish === 'wood' ? 16 : 4), 12)
  })

  it('wood lays rings across the grain: tilt follows v, not u, on average', () => {
    const bake = bakeTraceFinish({ ...DEFAULT_RENDERED_SURFACE, finish: 'wood' })
    let across = 0, along = 0
    for (let i = 0; i < bake.normal.length; i += 4) {
      along += Math.abs(decode(bake.normal[i])); across += Math.abs(decode(bake.normal[i + 1]))
    }
    expect(across).toBeGreaterThan(along * 2)
  })
})
