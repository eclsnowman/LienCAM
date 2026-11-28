import { expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { RenderedDisplay } from '../../lib/viewport/renderedDisplay'
import { createRenderedMaterial } from '../../lib/viewport/renderedMaterials'
import { buildModeledBodyStudioRig } from '../../lib/viewport/lighting/workbenchRig'
import { MODELED_BODY_STUDIO_ENV_INTENSITY } from '../../lib/viewport/lighting/rigDescriptors'
import { CNCViewport } from '../../lib/viewport/CNCViewport'

// Exercise the real shadow fit with real Three cameras, without allocating GL.
type ShadowHarness = {
  light: THREE.DirectionalLight
  receiver: THREE.Mesh
  entries: Map<THREE.Mesh, unknown>
  shadowDirty: boolean
  fitShadow(): void
}

it('keeps every part inside the same shadow projection after translating beyond the original light', () => {
  const rig = buildModeledBodyStudioRig(), light = rig.accents[0]
  light.shadow.mapSize.setScalar(2048)
  const direction = light.position.clone().normalize()
  const a = new THREE.Mesh(new THREE.BoxGeometry(80, 50, 20)), b = a.clone()
  b.position.set(180, 100, 10)
  const receiver = new THREE.Mesh(new THREE.PlaneGeometry(1, 1))
  const display = Object.assign(Object.create(RenderedDisplay.prototype), {
    light, receiver, groundRadius: { value: 1 }, entries: new Map([[a, {}], [b, {}]]), shadowDirty: true,
  }) as ShadowHarness
  const fit = () => {
    for (const body of [a, b]) body.updateMatrixWorld(true)
    display.shadowDirty = true
    display.fitShadow()
    light.shadow.updateMatrices(light)
    const c = light.shadow.camera, positions: number[][] = []
    // Owner 2026-11-17: the virtual bed now extends beyond the fitted shadow footprint.
    for (const body of [a, b]) {
      const box = new THREE.Box3().setFromObject(body)
      for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
        const world = new THREE.Vector3(x, y, z)
        const p = world.clone().project(c)
        expect(Math.max(Math.abs(p.x), Math.abs(p.y), Math.abs(p.z))).toBeLessThan(1)
        // Independently intersect each corner's light ray with the bed. The
        // complete cast silhouette must fit, even though the bed extends farther.
        const ground = world.addScaledVector(direction, -(z - receiver.position.z) / direction.z).project(c)
        expect(Math.max(Math.abs(ground.x), Math.abs(ground.y), Math.abs(ground.z))).toBeLessThan(1)
      }
      positions.push(body.getWorldPosition(new THREE.Vector3()).project(c).toArray())
    }
    expect(light.position.clone().sub(light.target.position).normalize().distanceTo(direction)).toBeLessThan(1e-10)
    return positions
  }
  const original = fit()
  const shift = direction.clone().multiplyScalar(8000)
  a.position.add(shift); b.position.add(shift)
  const translated = fit()
  for (let i = 0; i < original.length; i++) {
    expect(new THREE.Vector3(...translated[i]).distanceTo(new THREE.Vector3(...original[i]))).toBeLessThan(1e-10)
  }
})

it('uses the shared tone-mapping exposure for metal rather than a hidden material attenuation', () => {
  const { material } = createRenderedMaterial(new THREE.MeshStandardMaterial())
  const shader = {
    uniforms: {}, vertexShader: '#include <common>\n#include <project_vertex>',
    fragmentShader: '#include <common>\n#include <opaque_fragment>\n#include <normal_fragment_maps>',
  }
  material.onBeforeCompile(shader as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer)
  expect((shader as unknown as { defines: Record<string, number> }).defines.RENDERED_PRIVATE_ENV).toBe(1)
  expect(shader.fragmentShader).not.toContain('uRenderedExposure')
  expect(shader.fragmentShader).toContain('#include <opaque_fragment>\n')
})

it('grounds the default look with cached fitted body shadows before drawing untouched overlays', () => {
  // Owner 2026-11-17, P2-VISUAL-V1: default lighting, no opt-in or overlay tint.
  // Owner 2026-11-17, round 3: decorations retain the main environment level.
  expect(MODELED_BODY_STUDIO_ENV_INTENSITY).toBe(0.10)
  const scene = new THREE.Scene(), camera = new THREE.OrthographicCamera(-100, 100, 100, -100, 0.1, 1000)
  const light = buildModeledBodyStudioRig().accents[0]
  light.castShadow = true; light.shadow.mapSize.setScalar(2048)
  // The Toolpath workspace ghosts its normal part to 0.55; it still casts.
  const source = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, transparent: true, opacity: 0.55, depthWrite: false })
  const body = new THREE.Mesh(new THREE.BoxGeometry(70, 70, 4), source)
  body.userData.isBodyPresentationMesh = true
  const copy = body.clone(); copy.position.x = 80 // Bed copies share a source material.
  const group = new THREE.Group(); group.add(body, copy)
  const receiver = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShadowMaterial({ depthWrite: false }))
  const overlay = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ depthWrite: false }))
  scene.add(light, light.target, group, receiver, overlay)
  const draws: boolean[] = []
  const renderer = { autoClear: true, getPixelRatio: () => 1, render: () => {
    if (!receiver.visible) return
    expect(body.material).toBe(source)
    expect(body.castShadow && body.receiveShadow).toBe(true)
    expect(source.shadowSide).toBe(THREE.BackSide)
    expect(overlay.receiveShadow).toBe(false)
    const surfaces = overlay.layers.mask === 0
    expect(body.layers.mask).toBe(1)
    expect(source.colorWrite).toBe(!surfaces)
    expect(receiver.layers.mask !== 0).toBe(surfaces)
    expect(overlay.layers.mask !== 0).toBe(!surfaces)
    draws.push(surfaces)
    light.shadow.needsUpdate = false // What the real WebGLShadowMap does after drawing.
  } }
  const display = Object.assign(Object.create(RenderedDisplay.prototype), {
    scene, camera, renderer, light, receiver, groundRadius: { value: 1 }, active: false, software: true,
    entries: new Map(), surfaces: new Map(), environment: { texture: new THREE.Texture() },
    signature: '', shadowSignature: '', shadowDirty: true, compiling: true,
  }) as Pick<RenderedDisplay, 'sync' | 'render'> & { shadowDirty: boolean }
  const sync = () => display.sync([['part', group]])
  const viewport = Object.assign(Object.create(CNCViewport.prototype), {
    renderer, renderedDisplay: display, container: { clientWidth: 1680, clientHeight: 979 },
    sketcher: { onFrame: () => {} }, getWorldPerPixel: () => 1,
    applyCameraDepthFit: () => {}, getRenderedPartGroups: () => [['part', group]],
  }) as { drawFrame(): void }
  viewport.drawFrame()
  expect(draws).toEqual([true, false])
  expect(source.shadowSide).toBeNull()
  expect(body.castShadow || body.receiveShadow).toBe(false)
  expect(body.layers.mask).toBe(1); expect(overlay.layers.mask).toBe(1)
  expect(renderer.autoClear).toBe(true)
  expect(light.shadow.autoUpdate).toBe(false)
  expect(light.shadow.bias).toBe(-0.0001)
  const c = light.shadow.camera
  const texel = Math.max(c.right - c.left, c.top - c.bottom) / 2048
  expect(light.shadow.normalBias).toBeCloseTo(texel * 0.75)
  expect(receiver.visible).toBe(true)
  camera.position.x += 10; source.emissive.setHex(0x112233)
  sync()
  expect(display.shadowDirty).toBe(false)
  body.position.x += 20; sync()
  expect(display.shadowDirty).toBe(true)
  display.render(false)
  group.visible = false; sync(); display.render(false)
  expect(receiver.visible).toBe(false)
})


it('only darkens shadowed floor pixels and leaves the unshadowed bed transparent', () => {
  // Owner 2026-11-17, round 3: preserve the main canvas and bed grid.
  const environment = new THREE.WebGLRenderTarget(1, 1)
  const bake = vi.spyOn(THREE.PMREMGenerator.prototype, 'fromScene').mockReturnValue(environment)
  const dispose = vi.spyOn(THREE.PMREMGenerator.prototype, 'dispose').mockImplementation(() => {})
  const scene = new THREE.Scene()
  const renderer = { getContext: () => ({ getExtension: () => null }) } as unknown as THREE.WebGLRenderer
  let display: RenderedDisplay | undefined
  try {
    display = new RenderedDisplay(renderer, scene, new THREE.OrthographicCamera())
    const receiver = scene.children.find(o => o instanceof THREE.Mesh) as THREE.Mesh<THREE.PlaneGeometry, THREE.ShadowMaterial>
    expect(receiver.material).toBeInstanceOf(THREE.ShadowMaterial)
    expect(receiver.material.color.getHex()).toBe(0)
    expect(receiver.material.transparent).toBe(true)
    expect(receiver.material.depthWrite).toBe(false)
    const shader = { uniforms: {}, fragmentShader: THREE.ShaderLib.shadow.fragmentShader }
    receiver.material.onBeforeCompile(shader as THREE.WebGLProgramParametersWithUniforms, renderer)
    // ShadowMaterial alpha is zero when the shadow mask is one (fully lit).
    expect(shader.fragmentShader).toContain('opacity * ( 1.0 - getShadowMask() )')
    expect(shader.fragmentShader).not.toContain('outgoingLight')
    expect(shader.fragmentShader).toContain('vogelDiskSample(15, 16, phi)')
  } finally {
    display?.dispose(); bake.mockRestore(); dispose.mockRestore(); environment.dispose()
  }
})
