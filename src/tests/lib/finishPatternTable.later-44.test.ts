import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { createRenderedMaterial, FINISH_FAMILIES, FINISH_PATTERNS, FINISH_WAVES, RENDERED_FINISHES, type RenderedSurface } from '../../lib/viewport/renderedMaterials'
import { bakeTraceFinish, traceFinishTileMm } from '../../lib/viewport/renderedTraceFinish'

// The shader reads its pattern numbers from uniforms filled from FINISH_PATTERNS;
// the bake reads the same table. Fail if either side stops matching the table.
describe('one finish pattern table (LATER-44)', () => {
  it.each(RENDERED_FINISHES)('%s: shader uniforms and trace bake match the table', finish => {
    const surface: RenderedSurface = { metal: 'aluminium', finish, size: 1.3, strength: 1, angle: 0 }
    const rendered = createRenderedMaterial(new THREE.MeshStandardMaterial())
    rendered.update(surface)
    const shader = { uniforms: {} as Record<string, { value: number }>, vertexShader: '', fragmentShader: '' }
    rendered.material.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer)
    const p = FINISH_PATTERNS[finish], u = shader.uniforms
    expect(FINISH_FAMILIES[u.uFamily.value]).toBe(p.family)
    expect([u.uPitch.value, u.uTilt.value, u.uRough.value]).toEqual([p.pitch, p.tilt, p.rough])
    expect(FINISH_WAVES[u.uWave.value]).toBe(p.wave)
    expect(bakeTraceFinish(surface).layout).toBe(p.family)
    if (p.family === 'none') { expect(traceFinishTileMm(finish, 1.3)).toBe(0); return }
    // Tile = pitch x size x cells per tile (1 machined, 100 brushed, 16 grain and wood, 4 weave).
    const cells = p.family === 'grain' || p.wave === 'wood' ? 16 : p.wave === 'weave' ? 4 : p.wave === 'noise' ? 100 : 1
    expect(traceFinishTileMm(finish, 1.3)).toBeCloseTo(p.pitch * 1.3 * cells, 12)
  })
})
