// V4-HDRI-PREP: the Rendered look's light (four CC0 HDRIs beside the default studio) and the
// operator's Exposure. Gate: switching light reuses the cached baked PMREM (one bake per light per
// viewport, never per frame), and Exposure reaches the body shader through one shared uniform.
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { typedMock } from '../support/typedMock'

const bakes: string[] = []
const bakedTargets: THREE.WebGLRenderTarget[] = []
vi.mock('../../lib/viewport/renderedEnvironments', async importOriginal => typedMock<typeof import('../../lib/viewport/renderedEnvironments')>({
  ...await importOriginal<typeof import('../../lib/viewport/renderedEnvironments')>(),
  bakeRenderedEnvironment: vi.fn(async (_renderer: THREE.WebGLRenderer, id: string) => {
    bakes.push(id)
    const target = new THREE.WebGLRenderTarget(1, 1)
    target.texture.name = id
    bakedTargets.push(target)
    return target
  }),
}))
vi.mock('../../lib/viewport/renderedMaterials', async importOriginal => typedMock<typeof import('../../lib/viewport/renderedMaterials')>({
  ...await importOriginal<typeof import('../../lib/viewport/renderedMaterials')>(),
  createRenderedEnvironment: () => {
    const target = new THREE.WebGLRenderTarget(1, 1)
    target.texture.name = 'default'
    return target
  },
}))

const { RenderedDisplay } = await import('../../lib/viewport/renderedDisplay')
const { createRenderedMaterial } = await import('../../lib/viewport/renderedMaterials')
const env = await import('../../lib/viewport/renderedEnvironments')

type Harness = Pick<InstanceType<typeof RenderedDisplay>, 'setEnvironment' | 'setExposure' | 'sync' | 'dispose'> & { environment: THREE.WebGLRenderTarget }

const displays: Harness[] = []
afterEach(() => {
  for (const d of displays.splice(0)) d.dispose()
  bakedTargets.length = 0
})

/** Use the real constructor/subscription; only the GPU bake is replaced. */
function display(): Harness {
  const renderer = { getContext: () => ({ getExtension: () => null }) }
  const d = new RenderedDisplay(renderer as unknown as THREE.WebGLRenderer, new THREE.Scene(), new THREE.OrthographicCamera()) as unknown as Harness
  displays.push(d)
  return d
}
const flush = () => new Promise(resolve => setTimeout(resolve, 0))

describe('V4 Rendered light', () => {
  it('lists the default studio first and four HDRI lights', () => {
    expect(env.RENDERED_ENVIRONMENTS).toEqual(['default', 'studio', 'shop', 'sunset', 'outdoor'])
    expect(env.DEFAULT_RENDERED_ENVIRONMENT).toBe('default')
  })

  it('bakes each light once and reuses the cached PMREM on every later switch', async () => {
    bakes.length = 0
    const d = display()
    const ready = vi.fn()
    // a new light keeps the current one until its single bake lands, then asks for a frame
    expect(d.setEnvironment('sunset', ready)).toBe(false)
    expect(d.setEnvironment('sunset', ready)).toBe(false)
    expect(d.environment.texture.name).toBe('default')
    await flush()
    expect(bakes).toEqual(['sunset'])
    expect(ready).toHaveBeenCalled()
    expect(d.environment.texture.name).toBe('sunset')
    const sunset = d.environment
    d.setEnvironment('studio'); await flush()
    expect(bakes).toEqual(['sunset', 'studio'])
    // back and forth: applied at once from the cache, same target object, no bake
    for (const id of ['sunset', 'default', 'studio', 'sunset', 'default'] as const) {
      expect(d.setEnvironment(id), id).toBe(true)
      expect(d.environment.texture.name).toBe(id)
    }
    d.setEnvironment('sunset')
    expect(d.environment).toBe(sunset)
    expect(bakes).toEqual(['sunset', 'studio'])
  })

  it('drawing frames never bakes; every body samples the cached light', async () => {
    bakes.length = 0
    const d = display()
    const group = new THREE.Group()
    const body = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial())
    body.userData.isBodyPresentationMesh = true
    group.add(body)
    d.setEnvironment('outdoor'); await flush()
    expect(bakes).toEqual(['outdoor'])
    const outdoor = d.environment.texture
    // sync is what every frame calls; it only reads the cached texture
    for (let i = 0; i < 20; i++) d.sync([['part', group]])
    // Every finish variant (standard, glass, coated, brushed) samples the same light.
    const entries = (d as unknown as { entries: Map<THREE.Mesh, { rendered: { materials: readonly THREE.MeshStandardMaterial[] } }> }).entries
    const maps = () => entries.get(body)!.rendered.materials.map(m => m.envMap)
    expect(maps().every(map => map === outdoor)).toBe(true)
    d.setEnvironment('default'); d.sync([['part', group]])
    expect(maps().every(map => map!.name === 'default')).toBe(true)
    d.setEnvironment('outdoor'); d.sync([['part', group]])
    expect(maps().every(map => map === outdoor)).toBe(true)
    expect(bakes).toEqual(['outdoor'])
  })

  it('a bake that lands after dispose is freed, not kept', async () => {
    bakes.length = 0
    const d = display()
    d.setEnvironment('shop')
    const freed = vi.fn()
    bakedTargets.at(-1)!.addEventListener('dispose', freed)
    d.dispose()
    displays.splice(displays.indexOf(d), 1)
    await flush()
    expect(freed).toHaveBeenCalledOnce()
    expect((d as unknown as { baked: Map<string, unknown> }).baked.size).toBe(0)
  })
})

describe('V4 Rendered exposure', () => {
  it('maps stops to a clamped linear scale; 0 stops is exactly 1', () => {
    expect(env.exposureScale(0)).toBe(1)
    expect(env.exposureScale(1)).toBe(2)
    expect(env.exposureScale(-1)).toBe(0.5)
    expect(env.exposureScale(9)).toBe(4)
    expect(env.exposureScale(Number.NaN)).toBe(1)
  })

  it('applies exposure to every rendered body through one shared uniform, before tone mapping', () => {
    const d = display()
    const exposure = (d as unknown as { exposure: { value: number } }).exposure
    const a = createRenderedMaterial(new THREE.MeshStandardMaterial(), exposure).material
    const b = createRenderedMaterial(new THREE.MeshStandardMaterial(), exposure).material
    const compile = (m: THREE.Material) => {
      const shader = {
        uniforms: {} as Record<string, { value: unknown }>, vertexShader: '#include <common>\n#include <project_vertex>',
        fragmentShader: '#include <common>\n#include <normal_fragment_maps>\n#include <opaque_fragment>\n#include <tonemapping_fragment>',
      }
      m.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer)
      return shader
    }
    const sa = compile(a), sb = compile(b)
    expect(sa.fragmentShader).toContain('gl_FragColor.rgb *= uOperatorExposure;\n#include <tonemapping_fragment>')
    expect(sa.uniforms.uOperatorExposure).toBe(sb.uniforms.uOperatorExposure)
    expect(sa.uniforms.uOperatorExposure!.value).toBe(1)
    d.setExposure(1)
    expect(sa.uniforms.uOperatorExposure!.value).toBe(2)
    expect(sb.uniforms.uOperatorExposure!.value).toBe(2)
    d.setExposure(-2)
    expect(sa.uniforms.uOperatorExposure!.value).toBe(0.25)
    // the same program serves every exposure: no recompile on a slider drag
    expect(a.customProgramCacheKey()).toBe(b.customProgramCacheKey())
  })
})
