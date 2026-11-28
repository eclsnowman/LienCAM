// @vitest-environment jsdom
//
// Part-open speed (11-04): the part view painted synchronously on every scene edit (addObject,
// setClipPlanes, frameBox, requestRender, ...). An open made ~35 full frames that nobody saw, and in
// a production build the open time grew with the window's pixel count. Asks within one animation
// frame now share one paint; paintNow() still paints at once for a caller that needs it.
//
// Drives the PRODUCTION factory with the GL-bound classes replaced, as webglContextRelease.wo2095
// does; the fake renderer counts paints.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { typedMock } from '../support/typedMock'

interface FakeGl {
  lost: boolean
  isContextLost(): boolean
  getExtension(name: string): { loseContext(): void } | null
}

const { browser } = vi.hoisted(() => ({
  browser: {
    cap: 16,
    live: [] as object[],
    warnings: [] as string[],
    byCanvas: new WeakMap<object, object>(),
    paints: 0,
  },
}))

vi.mock('three', async (importOriginal) => {
  const actual = (await importOriginal()) as typeof import('three')

  function contextFor(canvas: HTMLCanvasElement): FakeGl {
    const existing = browser.byCanvas.get(canvas) as FakeGl | undefined
    if (existing) return existing
    const gl: FakeGl = {
      lost: false,
      isContextLost: () => gl.lost,
      getExtension: (name) => name === 'WEBGL_lose_context'
        ? {
            loseContext: () => {
              gl.lost = true
              const at = browser.live.indexOf(gl)
              if (at >= 0) browser.live.splice(at, 1)
            },
          }
        : null,
    }
    browser.byCanvas.set(canvas, gl)
    browser.live.push(gl)
    if (browser.live.length > browser.cap) {
      const oldest = browser.live.shift() as FakeGl
      oldest.lost = true
      browser.warnings.push('WARNING: Too many active WebGL contexts. Oldest context will be lost.')
    }
    return gl
  }

  class FakeWebGLRenderer {
    domElement: HTMLCanvasElement
    localClippingEnabled = false
    shadowMap = { enabled: true }
    toneMapping: number = actual.NoToneMapping
    toneMappingExposure = 1
    private pixelRatio = 1
    private gl: FakeGl

    constructor(params: { canvas?: HTMLCanvasElement } = {}) {
      this.domElement = params.canvas ?? document.createElement('canvas')
      this.gl = contextFor(this.domElement)
      if (this.gl.lost) throw new TypeError("Cannot read properties of null (reading 'precision')")
    }
    getContext(): FakeGl { return this.gl }
    setPixelRatio(value: number): void { this.pixelRatio = value }
    getPixelRatio(): number { return this.pixelRatio }
    setSize(): void {}
    render(): void { browser.paints++ }
    forceContextLoss(): void { this.gl.getExtension('WEBGL_lose_context')?.loseContext() }
    dispose(): void {}
  }

  class FakePMREMGenerator {
    constructor(_renderer: unknown) {}
    fromScene() {
      return new actual.WebGLRenderTarget(16, 16)
    }
    dispose(): void {}
    fromEquirectangular = vi.fn()
    fromCubemap = vi.fn()
    compileCubemapShader = vi.fn()
    compileEquirectangularShader = vi.fn()
  }

  return typedMock<typeof import('three')>({
    ...actual,
    WebGLRenderer: FakeWebGLRenderer as unknown as typeof actual.WebGLRenderer,
    PMREMGenerator: FakePMREMGenerator,
  })
})

import * as THREE from 'three'
import { createDefaultSceneRuntime } from '../../components/model3d/sceneRuntime'


class NoopResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

let frames: FrameRequestCallback[] = []
const runFrame = () => { const due = frames; frames = []; for (const f of due) f(0) }

beforeEach(() => {
  browser.live.length = 0
  browser.paints = 0
  frames = []
  vi.stubGlobal('ResizeObserver', NoopResizeObserver)
  vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => { frames.push(f); return frames.length })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => { frames[id - 1] = () => {} })
})
afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = '' })

function view() {
  const canvas = document.createElement('canvas')
  document.body.appendChild(canvas)
  const runtime = createDefaultSceneRuntime(canvas)
  runFrame()
  browser.paints = 0
  return runtime
}

describe('the part view paints once per frame', () => {
  it('a burst of scene edits paints once, on the next frame', () => {
    const runtime = view()
    for (let i = 0; i < 30; i++) {
      runtime.addObject(new THREE.Object3D())
      runtime.requestRender()
    }
    expect(browser.paints).toBe(0)
    runFrame()
    expect(browser.paints).toBe(1)
    runFrame()
    expect(browser.paints).toBe(1)
    runtime.dispose()
  })

  it('paintNow paints at once and takes the place of the paint already asked for', () => {
    const runtime = view()
    runtime.requestRender()
    runtime.paintNow()
    expect(browser.paints).toBe(1)
    runFrame()
    expect(browser.paints).toBe(1)
    runtime.dispose()
  })

  it('a suspended view paints nothing; resume paints once', () => {
    const runtime = view()
    runtime.suspendRender()
    runtime.requestRender()
    runFrame()
    expect(browser.paints).toBe(0)
    runtime.resumeRender()
    expect(browser.paints).toBe(1)
    runtime.dispose()
  })

  it('with no requestAnimationFrame (a headless host) every ask paints at once, as before', () => {
    vi.stubGlobal('requestAnimationFrame', undefined)
    const canvas = document.createElement('canvas')
    document.body.appendChild(canvas)
    const runtime = createDefaultSceneRuntime(canvas)
    browser.paints = 0
    runtime.requestRender()
    runtime.requestRender()
    expect(browser.paints).toBe(2)
    runtime.dispose()
  })

  it('dispose drops a paint already asked for', () => {
    const runtime = view()
    runtime.requestRender()
    runtime.dispose()
    runFrame()
    expect(browser.paints).toBe(0)
  })
})
