// @vitest-environment jsdom
// V2-CONTACT-AO: screen-space contact shading is an OPTION on bodies only.
// Gates: (1) overlays never enter the AO pass and are drawn after the composite, so no
// overlay pixel is darkened; (2) with the option off every host draws exactly today's
// single renderer.render(scene, camera).
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { CONTACT_FRAMES, ContactShading, isContactBody, type ContactRenderer } from '../../lib/viewport/lighting/contactShading'
import { contactShadingEnabled, setContactShadingEnabled } from '../../lib/viewport/contactShadingPreferences'
import { CNCViewport } from '../../lib/viewport/CNCViewport'
import { VIEW_SHOW_ROWS } from '../../ui2/view/showRows'

interface Call { scene: THREE.Scene; target: THREE.WebGLRenderTarget | null; drawn: string[]; autoClear: boolean; background: unknown; bodyMaterial: THREE.Material }

function chainVisible(o: THREE.Object3D) { for (let a: THREE.Object3D | null = o; a; a = a.parent) if (!a.visible) return false; return true }

function recorder(body: THREE.Mesh) {
  const calls: Call[] = []
  let target: THREE.WebGLRenderTarget | null = null
  const r = {
    autoClear: true,
    shadowMap: { enabled: false, autoUpdate: true, needsUpdate: false },
    render(scene: THREE.Scene, camera: THREE.Camera) {
      const drawn: string[] = []
      scene.traverse(o => {
        const m = o as THREE.Mesh & { isLine?: boolean }
        if ((m.isMesh || m.isLine) && o.layers.test(camera.layers) && chainVisible(o)) drawn.push(o.name)
      })
      calls.push({ scene, target, drawn, autoClear: r.autoClear, background: scene.background, bodyMaterial: body.material as THREE.Material })
    },
    setRenderTarget(t: THREE.WebGLRenderTarget | null) { target = t },
    getRenderTarget: () => target,
    getDrawingBufferSize: (v: THREE.Vector2) => v.set(200, 100),
    getClearColor: (c: THREE.Color) => c.set(0x111418),
    setClearColor() {},
    getClearAlpha: () => 1,
  }
  return { renderer: r as unknown as ContactRenderer, calls, raw: r }
}

function world() {
  const scene = new THREE.Scene()
  scene.background = new THREE.Color(0x111418)
  const camera = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 100)
  camera.position.set(0, 0, 50); camera.updateMatrixWorld(); camera.updateProjectionMatrix()
  const bodyMaterial = new THREE.MeshStandardMaterial()
  const body = new THREE.Mesh(new THREE.BoxGeometry(4, 4, 4), bodyMaterial)
  body.name = 'body'; body.userData.isBodyPresentationMesh = true
  const part = new THREE.Group(); part.add(body)
  // Overlays: a selection marker, a sketch overlay, toolpath lines, the deviation overlay, body edges.
  const marker = new THREE.Mesh(new THREE.SphereGeometry(0.2), new THREE.MeshBasicMaterial({ color: 0xffb000 })); marker.name = 'selection-marker'
  const sketch = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial()); sketch.name = 'sketch-overlay'
  const toolpath = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial()); toolpath.name = 'toolpath-lines'
  const deviation = new THREE.Mesh(new THREE.BoxGeometry(4, 4, 4), new THREE.MeshBasicMaterial({ vertexColors: true })); deviation.name = 'deviation-overlay'
  const edges = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial()); edges.name = 'body-edges'
  body.add(edges)
  scene.add(part, marker, sketch, toolpath, deviation)
  return { scene, camera, body, bodyMaterial, overlays: ['selection-marker', 'sketch-overlay', 'toolpath-lines', 'deviation-overlay', 'body-edges'] }
}

describe('V2-CONTACT-AO contact shading pass', () => {
  it('the AO buffer sees bodies alone, and every overlay is drawn only after the composite', () => {
    const w = world()
    const { renderer, calls } = recorder(w.body)
    const ao = new ContactShading()
    ao.render(renderer, w.scene, w.camera)
    const main = calls.filter(c => c.scene === w.scene)
    const quads = calls.filter(c => c.scene !== w.scene)
    // G pass, then the body pass, then the overlay pass.
    expect(main).toHaveLength(3)
    const [g, bodies, rest] = main
    expect(g.target).not.toBeNull()
    expect(g.drawn).toEqual(['body'])
    expect(g.bodyMaterial).toBeInstanceOf(THREE.MeshNormalMaterial)
    expect(bodies.target).toBeNull()
    expect(bodies.drawn).toEqual(['body'])
    expect(bodies.bodyMaterial).toBe(w.bodyMaterial)
    expect(rest.target).toBeNull()
    expect(rest.drawn.sort()).toEqual([...w.overlays].sort())
    expect(rest.autoClear).toBe(false)
    expect(rest.background).toBeNull()
    // AO, blur, accumulate offscreen; the one composite to the screen sits between bodies and overlays.
    expect(quads.map(c => c.drawn)).toEqual(Array(4).fill(['contact-shading-quad']))
    const composite = calls.indexOf(quads[3])
    expect(quads[3].target).toBeNull()
    expect(calls.indexOf(bodies)).toBeLessThan(composite)
    expect(calls.indexOf(rest)).toBeGreaterThan(composite)
    for (const name of w.overlays) {
      const first = calls.findIndex(c => c.scene === w.scene && c.drawn.includes(name))
      expect(first, name).toBeGreaterThan(composite)
    }
  })

  it('leaves the scene, materials and renderer state exactly as it found them', () => {
    const w = world()
    const { renderer, raw } = recorder(w.body)
    const masks = new Map<THREE.Object3D, number>()
    w.scene.traverse(o => masks.set(o, o.layers.mask))
    const background = w.scene.background
    new ContactShading().render(renderer, w.scene, w.camera)
    w.scene.traverse(o => expect(o.layers.mask, o.name).toBe(masks.get(o)))
    expect(w.body.material).toBe(w.bodyMaterial)
    expect(w.scene.background).toBe(background)
    expect(raw.autoClear).toBe(true)
    expect(raw.shadowMap.autoUpdate).toBe(true)
  })

  it('accumulates still frames, then stops recomputing until the camera moves', () => {
    const w = world()
    const { renderer, calls } = recorder(w.body)
    const ao = new ContactShading()
    for (let i = 0; i < CONTACT_FRAMES; i++) {
      ao.render(renderer, w.scene, w.camera)
      expect(ao.count).toBe(i + 1)
    }
    expect(ao.refining).toBe(false)
    calls.length = 0
    ao.render(renderer, w.scene, w.camera)
    // converged: body pass, composite, overlays; no G pass and no AO work
    expect(calls.filter(c => c.target !== null)).toHaveLength(0)
    expect(calls).toHaveLength(3)
    w.camera.position.x = 1; w.camera.updateMatrixWorld()
    ao.render(renderer, w.scene, w.camera)
    expect(ao.count).toBe(1)
    expect(ao.refining).toBe(true)
  })

  it('a see-through body is left with the overlays, never darkened', () => {
    const w = world()
    w.bodyMaterial.transparent = true; w.bodyMaterial.opacity = 0.4
    expect(isContactBody(w.body)).toBe(false)
    const { renderer, calls } = recorder(w.body)
    new ContactShading().render(renderer, w.scene, w.camera)
    // no body to shade: today's single draw
    expect(calls).toHaveLength(1)
    expect(calls[0].scene).toBe(w.scene)
  })

  it('a non-body shadow caster still reaches the shadow map, with no colour or depth in the body pass', () => {
    const w = world()
    const { renderer, calls, raw } = recorder(w.body)
    raw.shadowMap.enabled = true
    const stock = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial()); stock.name = 'stock'; stock.castShadow = true
    w.scene.add(stock)
    const writes: Array<[boolean, boolean]> = []
    const record = raw.render
    raw.render = (scene, camera) => { if (scene === w.scene) writes.push([stock.material.colorWrite, stock.material.depthWrite]); record(scene, camera) }
    new ContactShading().render(renderer, w.scene, w.camera)
    const main = calls.filter(c => c.scene === w.scene)
    expect(main[0].drawn).not.toContain('stock')
    expect(main[1].drawn).toContain('stock')
    expect(writes[1]).toEqual([false, false])
    expect(writes[2]).toEqual([true, true])
    expect(stock.material.colorWrite).toBe(true)
    expect(stock.material.depthWrite).toBe(true)
  })
})

describe('V2-CONTACT-AO option off equals today', () => {
  afterEach(() => { setContactShadingEnabled(false); vi.unstubAllGlobals(); vi.restoreAllMocks() })

  it('is off by default', () => {
    expect(contactShadingEnabled()).toBe(false)
  })

  function cncViewport() {
    const draws: unknown[][] = []
    vi.stubGlobal('requestAnimationFrame', () => 1)
    vi.stubGlobal('cancelAnimationFrame', () => undefined)
    const scene = {}, camera = {}
    const vp = Object.assign(Object.create(CNCViewport.prototype), {
      container: { clientWidth: 800, clientHeight: 600 }, camera, scene,
      sketcher: { onFrame() {}, isActive: () => false },
      applyCameraDepthFit() {},
      renderer: { getPixelRatio: () => 1, render: (...args: unknown[]) => { draws.push(args) } },
      inLoop: false, loadRenderRequested: false, sceneChanged: false,
      requestRender() {},
    }) as { drawFrame(): void; setContactShading(on: boolean): void; renderer: unknown }
    return { vp, draws, scene, camera }
  }

  it('the CAM view draws one renderer.render(scene, camera) with the option off', () => {
    const spy = vi.spyOn(ContactShading.prototype, 'render')
    const { vp, draws, scene, camera } = cncViewport()
    vp.drawFrame()
    expect(draws).toEqual([[scene, camera]])
    expect(spy).not.toHaveBeenCalled()
  })

  it('turning the option on routes the draw through the pass, and off restores the single draw', () => {
    const spy = vi.spyOn(ContactShading.prototype, 'render').mockImplementation(() => undefined)
    const { vp, draws, scene, camera } = cncViewport()
    vp.setContactShading(true)
    vp.drawFrame()
    expect(spy).toHaveBeenCalledWith(vp.renderer, scene, camera)
    expect(draws).toEqual([])
    vp.setContactShading(false)
    vp.drawFrame()
    expect(spy).toHaveBeenCalledTimes(1)
    expect(draws).toEqual([[scene, camera]])
  })

  it('the Show card row is one checkbox below the view rows, off, and flips the option', () => {
    const row = VIEW_SHOW_ROWS.find(r => r.id === 'view-contact-shading')!
    expect(row.group).toBe('more')
    expect(row.Fold).toBeUndefined()
    expect(row.workspace).toEqual(expect.arrayContaining(['model', 'setup', 'sketch', 'toolpath', 'simulate']))
    const state = {} as Parameters<typeof row.isOn>[0]
    expect(row.isOn(state)).toBe(false)
    row.toggle()
    expect(contactShadingEnabled()).toBe(true)
    expect(row.isOn(state)).toBe(true)
  })
})
