// @vitest-environment jsdom
// P2-34: switching the ray-traced look on compiles the tracer shader once, with
// the defines it will draw with, never the unused low-resolution copy.
import { describe, expect, it, vi } from 'vitest'
import type * as THREE from 'three'
import { compileForTarget } from '../../lib/viewport/renderedTraceStage'

const task = () => new Promise(r => setTimeout(r, 0))

function fakeTracer() {
  const target = { isWebGLRenderTarget: true } as unknown as THREE.WebGLRenderTarget
  const compiled: Array<Record<string, unknown>> = []
  let tracerRef: { _pathTracer: { compileMaterial(): Promise<unknown> } } | undefined
  const scene = { backgroundMap: true }
  const material = {
    defines: { FEATURE_MIS: 1, FEATURE_DOF: 1, FEATURE_FOG: 1, FEATURE_BACKGROUND_MAP: 0, CAMERA_TYPE: 0 } as Record<string, unknown>,
    // Like the library: each changed define asks for a recompile.
    onBeforeRender: vi.fn(() => {
      for (const [k, v] of [['FEATURE_DOF', 0], ['FEATURE_FOG', 0], ['FEATURE_BACKGROUND_MAP', scene.backgroundMap ? 1 : 0]] as const) {
        if (material.defines[k] !== v) { material.defines[k] = v; void tracerRef?._pathTracer.compileMaterial() }
      }
    }),
  }
  const inner = { target, material, compileMaterial: vi.fn(async () => { compiled.push({ ...material.defines }) }) }
  const lowResCompile = vi.fn(async () => {})
  const lowRes = { target, material: { defines: {} }, compileMaterial: lowResCompile }
  const innerCompile = inner.compileMaterial
  const renderer = { getRenderTarget: () => null, setRenderTarget: vi.fn() } as unknown as THREE.WebGLRenderer
  const tracer = compileForTarget({ _pathTracer: inner, _lowResPathTracer: lowRes }, renderer)
  tracerRef = tracer
  return { tracer, innerCompile, lowResCompile, material, compiled }
}

describe('ray-traced shader compiles once (P2-34)', () => {
  it('keeps multiple importance sampling on: it carries the directional key lights', async () => {
    const { tracer, material, compiled } = fakeTracer()
    void tracer._pathTracer.compileMaterial()
    await task()
    expect(material.defines.FEATURE_MIS).toBe(1)
    expect(compiled[0]).toMatchObject({ FEATURE_MIS: 1 })
  })

  it('folds every compile asked for within one task into one, with the last defines', async () => {
    const { tracer, innerCompile, material, compiled } = fakeTracer()
    // Scene build: camera type, then materials and lights each ask for a compile.
    material.defines.CAMERA_TYPE = 1; void tracer._pathTracer.compileMaterial()
    void tracer._pathTracer.compileMaterial()
    void tracer._pathTracer.compileMaterial()
    await task()
    expect(innerCompile).toHaveBeenCalledTimes(1)
    // Settled as the first sample would: no depth of field or fog, the scene's background map kept.
    expect(compiled).toEqual([expect.objectContaining({ CAMERA_TYPE: 1, FEATURE_DOF: 0, FEATURE_FOG: 0, FEATURE_BACKGROUND_MAP: 1 })])
  })

  it('never compiles the unused low-resolution copy', async () => {
    const { tracer, lowResCompile } = fakeTracer()
    await tracer._lowResPathTracer.compileMaterial()
    await task()
    expect(lowResCompile).not.toHaveBeenCalled()
  })

  it('the first sample asks for no further compile once settled (the 0-samples-in-180-s loop)', async () => {
    const { tracer, innerCompile, material } = fakeTracer()
    void tracer._pathTracer.compileMaterial()
    await task(); await task()
    expect(innerCompile).toHaveBeenCalledTimes(1)
    // Every later sample runs onBeforeRender: nothing changes, so nothing compiles.
    for (let i = 0; i < 5; i++) material.onBeforeRender()
    await task()
    expect(innerCompile).toHaveBeenCalledTimes(1)
  })
})
