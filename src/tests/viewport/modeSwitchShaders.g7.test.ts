// Speed G7: switching the tray scallop between Toolpath and Simulate stalled the page on GL program
// links (first use of the tool marker's Phong programs; the operation part outline relinked on every
// return because Simulate disposes it). The viewport compiles stand-ins with the SAME materials once,
// at idle, and keeps them, so those programs exist before the switch and are never freed.
import { describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { createBodySilhouetteOverlay } from '../../viewport3d/interactionPresentation'
import { settleModeSwitchShaders, toolMarkerMaterial, warmModeSwitchShaders } from '../../lib/viewport/modeSwitchShaders'

const programKey = (m: THREE.Material) => {
  const shader = m as THREE.ShaderMaterial
  return JSON.stringify([m.type, m.side, m.transparent, m.depthWrite, m.toneMapped, (m as THREE.MeshPhongMaterial).shininess,
    shader.vertexShader ?? null, shader.fragmentShader ?? null, shader.clipping ?? null])
}

describe('mode-switch shader warm-up (G7)', () => {
  it('compiles the tool marker and part-outline programs once and keeps them', () => {
    const compile = vi.fn()
    const renderer = { compile } as unknown as THREE.WebGLRenderer
    const camera = new THREE.PerspectiveCamera()
    const scene = new THREE.Scene()

    const keep = warmModeSwitchShaders(renderer, camera, scene)
    expect(compile).toHaveBeenCalledTimes(1)
    expect(compile.mock.calls[0][0]).toBe(keep)
    expect(compile.mock.calls[0][2]).toBe(scene) // lit by the real scene's lights

    const warmed = new Set<string>()
    keep!.traverse(o => { if ((o as THREE.Mesh).material) warmed.add(programKey((o as THREE.Mesh).material as THREE.Material)) })
    const box = new THREE.BoxGeometry(1, 1, 1)
    const real = [
      toolMarkerMaterial(0x3366ff, false), // revolved flutes and body
      toolMarkerMaterial(0x888888, true), // end caps
      createBodySilhouetteOverlay({ geometry: box, resolution: { width: 1680, height: 979 }, clippingPlanes: [] }).material as THREE.Material,
    ]
    for (const material of real) expect(warmed).toContain(programKey(material))

    const disposed = vi.fn()
    keep!.traverse(o => { const m = (o as THREE.Mesh).material as THREE.Material | undefined; m?.addEventListener('dispose', disposed) })
    expect(warmModeSwitchShaders(renderer, camera, scene)).toBe(keep) // once per renderer
    expect(compile).toHaveBeenCalledTimes(1)
    expect(disposed).not.toHaveBeenCalled()

    // Settled at idle: a program still linking (parallel GPU) waits; a done one is read once, as a draw would.
    let ready = false
    const read = vi.fn()
    const program = { isReady: () => ready, getUniforms: read }
    const gpu = { compile, extensions: { has: () => true }, properties: { get: () => ({ currentProgram: program }) } } as unknown as THREE.WebGLRenderer
    expect(settleModeSwitchShaders(gpu, keep!)).toBe(false)
    expect(read).not.toHaveBeenCalled()
    ready = true
    expect(settleModeSwitchShaders(gpu, keep!)).toBe(true)
    expect(read).toHaveBeenCalledTimes(3)
  })
})
