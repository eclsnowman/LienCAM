import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { createRenderedMaterial } from '../../lib/viewport/renderedMaterials'

// P2-21: under the Outdoor light the default Machined finish drew fine vertical
// stripes on a flat side face. Its 0.35 mm marks were still drawn at ~3 px per
// pitch, where the cosine aliases and the small bright sun turns the alias into
// hard stripes. The marks must be gone by 4 px per pitch and unchanged from 8 px.

function machinedFade(): (fwidthA: number) => number {
  const material = createRenderedMaterial(new THREE.MeshStandardMaterial()).material
  const shader = {
    uniforms: {} as Record<string, THREE.IUniform>,
    vertexShader: '#include <common>\n#include <project_vertex>',
    fragmentShader: '#include <common>\n#include <normal_fragment_maps>\n#include <lights_physical_fragment>',
  }
  material.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer)
  const machined = shader.fragmentShader.slice(shader.fragmentShader.indexOf('if(uWave==0)'))
  const line = /float fade=([^;]+);/.exec(machined)
  expect(line, 'the machined branch computes a fade').not.toBeNull()
  // The GLSL expression, run as JS: clamp, smoothstep and fwidth(a) only.
  const expression = line![1].replace(/fwidth\(a\)/g, 'w')
  const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x))
  const smoothstep = (e0: number, e1: number, x: number) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t) }
  return new Function('clamp', 'smoothstep', 'w', `return ${expression}`).bind(null, clamp, smoothstep) as (w: number) => number
}

// fwidth(a) for a mark pitch of n pixels: a turns 2*pi per pitch.
const perPixels = (n: number) => 2 * Math.PI / n

describe('Rendered Machined finish has no stripes when its marks are too fine to draw (P2-21)', () => {
  const fade = machinedFade()

  it('draws no marks at 4 px per pitch or finer (the Outdoor stripes were ~3 px)', () => {
    for (const px of [2, 2.5, 3, 3.5, 4]) expect(fade(perPixels(px)), `${px} px`).toBeCloseTo(0, 6)
  })

  it('draws the marks exactly as before from 8 px per pitch, so a close view is unchanged', () => {
    const before = (w: number) => Math.min(1, Math.max(0, 1 - w / 3.14159))
    for (const px of [8, 12, 40]) expect(fade(perPixels(px)), `${px} px`).toBeCloseTo(before(perPixels(px)), 6)
  })

  it('fades smoothly in between, never back up', () => {
    let last = 1
    for (let px = 8; px >= 4; px -= 0.25) {
      const f = fade(perPixels(px))
      expect(f).toBeLessThanOrEqual(last + 1e-9)
      last = f
    }
  })
})
