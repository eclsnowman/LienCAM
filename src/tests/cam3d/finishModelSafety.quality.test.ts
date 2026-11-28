import { fixturePath } from '../../../tools/lib/evidence-paths.mjs'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { BvhKernel } from '../../cam3d/kernel/bvhKernel'
import { pencilFinish } from '../../cam3d/strategies/pencil'
import { scallopFinish } from '../../cam3d/strategies/scallop'
import { irToToolpathMoves } from '../../cam3d/ir/toToolpathMoves'
import { measurePartSafety } from '../../lib/analysis/toolpathPartSafety'
import { meshFeatureTargets } from '../../mesh/recognition/toolpathTargets'
const positions = Float32Array.from(JSON.parse(gunzipSync(readFileSync(fixturePath('src/tests/fixtures/quality-verify-2026-11-08/handwheel-mesh.json.gz'))).toString()))
const indices = Uint32Array.from({ length: positions.length / 3 }, (_, i) => i)
const bounds = { min: [-22.71405029296875, -22.71405029296875, 0] as [number,number,number], max: [22.71405029296875,22.71405029296875,31.614086151123047] as [number,number,number] }
// Actual viewport mesh, SHA-256 963df3e23d3e92e7...; the browser production
// Generate capture independently demonstrates these defects. No authored path.
describe('Owner 11-08: any path cutting into the finished part is a bug', () => {
  it.each(['pencil', 'scallop'] as const)('%s never joins samples through the handwheel', async family => {
    const kernel = new BvhKernel(), mesh = kernel.uploadMesh({ positions, indices, bounds, source: 'fixture' })
    try {
      const input = { mesh, cutter: {kind:'ball' as const,diameter:6}, tolerance:.05, direction:'climb' as const,
        xyBounds:{minX:bounds.min[0],minY:bounds.min[1],maxX:bounds.max[0],maxY:bounds.max[1]},
        heights:{clearanceZ:51.61408615112305,retractZ:41.61408615112305,feedZ:41.61408615112305,materialTopZ:36.61408615112305},zSeed:0 }
      const ir = family === 'pencil' ? await pencilFinish(kernel,input) : await scallopFinish(kernel,{...input,scallopHeight:.02})
      const safety = await measurePartSafety(kernel,mesh,input.cutter,irToToolpathMoves(ir),.125,-1000,0,0)
      expect(safety.maxGougeMm).toBe(0)
      expect(ir.moves.filter(m=>m.role==='cut').length).toBeGreaterThan(100)
    } finally { kernel.releaseMesh(mesh) }
  },120000)
  it('does not offer a bottom-facing blind cavity as a top-accessible drill target', () => {
    const targets=meshFeatureTargets({positions,indices})
    expect(targets.holes).toHaveLength(0)
    expect(targets.refusals.some(r=>r.reason.includes('approach'))).toBe(true)
  },120000)
})
