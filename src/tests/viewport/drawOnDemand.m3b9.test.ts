// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CNCViewport } from '../../lib/viewport/CNCViewport'

// UI M3 lane B9: the CAM view draws only when something changed. The real frame loop runs here
// without WebGL: the renderer counts draws and requestAnimationFrame hands each frame to the test.

interface LoopViewport {
  startRenderLoop(): void
  installRenderOnCall?(): void
  setRenderOnDemand?(on: boolean): void
  requestRender?(): void
  setStockVisible(visible: boolean): void
  getCamera(): unknown
  getWorldPerPixel(): number
  addSTL(): Promise<void>
}

let nextFrame: FrameRequestCallback | undefined
let draws = 0
let controlsMoving = false
let sketching = false

function viewport(): LoopViewport {
  nextFrame = undefined
  draws = 0
  controlsMoving = false
  sketching = false
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { nextFrame = callback; return 1 })
  vi.stubGlobal('cancelAnimationFrame', () => { nextFrame = undefined })
  const vp = Object.assign(Object.create(CNCViewport.prototype), {
    container: { clientWidth: 800, clientHeight: 600 }, camera: {}, scene: {},
    syncThemeIfChanged() {}, controls: { update: () => controlsMoving, removeEventListener() {}, addEventListener() {} },
    sketcher: { onFrame() {}, isActive: () => sketching, suspend() {}, resume() {} },
    applyCameraDepthFit() {},
    renderer: { getPixelRatio: () => 1, render: () => { draws++ } },
    stockGroup: { visible: true }, workpieceGroup: { visible: true },
    _worldPlaneLoopGroups: new Map(), _geoLocalLoopGroups: new Map(),
    syncAllPartSectionCapVisibility() {},
    loadRenderRequested: false, sceneChanged: true, renderOnDemand: false, inLoop: false, renderSuspended: false,
    slicePlaneKeyHandler: null,
    requestLoadRender() { this.loadRenderRequested = true },
  }) as LoopViewport
  // The real constructor installs the call hook just before it starts the loop.
  vp.installRenderOnCall?.()
  return vp
}

function frames(n: number) {
  for (let i = 0; i < n; i++) nextFrame?.(i * 16)
}

afterEach(() => { vi.unstubAllGlobals() })

describe('B9 draw the view only on change', () => {
  it('an idle on-demand view draws 0 frames over one second (60 frames)', () => {
    const vp = viewport()
    vp.setRenderOnDemand?.(true)
    vp.startRenderLoop()
    frames(1)
    const settled = draws
    frames(60)
    expect(draws - settled, 'idle view draws nothing').toBe(0)
  })

  it('draws once for each change, then goes quiet again', () => {
    const vp = viewport()
    vp.setRenderOnDemand?.(true)
    vp.startRenderLoop()
    frames(2)
    draws = 0
    vp.setStockVisible(false)
    frames(10)
    expect(draws, 'a scene write asks for exactly one frame').toBe(1)
    vp.requestRender?.()
    frames(10)
    expect(draws, 'an explicit request draws one frame').toBe(2)
    controlsMoving = true
    frames(5)
    expect(draws, 'a moving camera draws every frame').toBe(7)
    controlsMoving = false
    frames(10)
    expect(draws).toBe(7)
  })

  it('reads never ask for a frame, so a per-frame reader cannot keep the view drawing', () => {
    const vp = viewport()
    vp.setRenderOnDemand?.(true)
    vp.startRenderLoop()
    frames(2)
    draws = 0
    for (let i = 0; i < 30; i++) {
      vp.getCamera()
      vp.getWorldPerPixel()
      frames(1)
    }
    expect(draws).toBe(0)
  })

  it('an async write asks again when it lands', async () => {
    const vp = viewport()
    vp.setRenderOnDemand?.(true)
    vp.startRenderLoop()
    frames(2)
    draws = 0
    let land!: () => void
    const proto = Object.getPrototypeOf(vp) as { addSTL: () => Promise<void> }
    const spy = vi.spyOn(proto, 'addSTL').mockImplementation(() => new Promise<void>((resolve) => { land = resolve }))
    try {
      const loading = vp.addSTL()
      frames(3)
      expect(draws, 'the call itself draws a frame').toBe(1)
      land()
      await loading
      await Promise.resolve()
      frames(3)
      expect(draws, 'the landed part draws a frame').toBe(2)
    } finally { spy.mockRestore() }
  })

  it('a live sketch session keeps drawing (the sketcher polls its tools per frame)', () => {
    const vp = viewport()
    vp.setRenderOnDemand?.(true)
    vp.startRenderLoop()
    frames(2)
    draws = 0
    sketching = true
    frames(5)
    expect(draws).toBe(5)
  })

  it('Save thumbnail: the window resize it fires paints the idle view at once', () => {
    const vp = viewport()
    vp.setRenderOnDemand?.(true)
    vp.startRenderLoop()
    frames(2)
    draws = 0
    ;(vp as unknown as { paintForCapture?(): void }).paintForCapture?.()
    expect(draws, 'painted synchronously, inside the thumbnail frame').toBe(1)
  })

  it('with on-demand off (old UI) the loop draws every frame as before', () => {
    const vp = viewport()
    vp.startRenderLoop()
    frames(1)
    draws = 0
    frames(60)
    expect(draws).toBe(60)
  })
})
