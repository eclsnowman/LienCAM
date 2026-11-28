// WO-1138: when the current at-depth position reaches a tight-corner landing through
// whole-cutter-clear stock, route through that stock instead of drilling a second helix.
//
// This is Operator's exact alternate-settings Bar project, driven through the app entry point.
// WO-1134 proved its corner rejects every tangent lead while exposing 24 clear-air centres;
// the permanent assertion below pins the emitted motion, not an internal planner flag.

import { beforeAll, describe, expect, it } from 'vitest'
import * as fs from 'fs'
import { ensureEngineClipperReady } from '../../../lib/cam/adaptiveClearing2d/engine/clipperEngine'
import { buildAdaptiveClearingToolpath } from '../../../lib/cam/adaptiveClearing2d/engine'
import type { ACWorkerPayload } from '../../../lib/cam/types'
import type { Tool, ToolpathMove } from '../../../types'

const PROJECT = 'Example Projects/Corner Helix Bar.camproject'

interface Ring { x: number; y: number }

function helixRings(moves: ToolpathMove[]): Ring[] {
  const rings: Ring[] = []
  let samples: ToolpathMove[] = []
  const finish = (): void => {
    if (samples.length === 0) return
    // C10a / P1-ADP2D: pitch changes the partial-turn sample count, not the
    // accepted seed's position. Fit its circle instead of averaging samples.
    const a = samples[0]
    const distance2 = (p: Ring): number => (p.x - a.x) ** 2 + (p.y - a.y) ** 2
    const b = samples.reduce((b, p) => distance2(p) > distance2(b) ? p : b, a)
    const cross = (p: Ring): number => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)
    const c = samples.reduce((c, p) => Math.abs(cross(p)) > Math.abs(cross(c)) ? p : c, a)
    const bx = b.x - a.x, by = b.y - a.y, cx = c.x - a.x, cy = c.y - a.y
    const d = 2 * (bx * cy - by * cx)
    if (d === 0) throw new Error('Helix samples do not define a circle')
    rings.push({
      x: a.x + (cy * (bx * bx + by * by) - by * (cx * cx + cy * cy)) / d,
      y: a.y + (bx * (cx * cx + cy * cy) - cx * (bx * bx + by * by)) / d,
    })
    samples = []
  }
  for (const move of moves) {
    if (move.role === 'helix') samples.push(move)
    else finish()
  }
  finish()
  return rings
}

describe('WO-1138: tight-corner landing routes through cleared stock', () => {
  beforeAll(async () => { await ensureEngineClipperReady() })

  it('keeps the accepted seed helix and emits no corner helix after tangent leads fail', async () => {
    const project = JSON.parse(fs.readFileSync(PROJECT, 'utf8'))
    const setup = project.setups[0]
    const operation = setup.operations.find((candidate: { type: string }) => candidate.type === 'adaptive_clearing_2d')
    const geometry = project.geometry.find((candidate: { id: string }) => candidate.id === operation.params.geometryId)
    const tool = (project.toolLibrary as Tool[]).find(candidate => candidate.id === operation.toolId)
    expect(geometry).toBeDefined()
    expect(tool).toBeDefined()

    const payload = {
      opId: operation.id,
      setupId: setup.id,
      params: operation.params,
      heights: operation.heights,
      passes: operation.passes,
      linking: operation.linking,
      tool,
      loops: geometry.loops,
      wcsOrigin: setup.wcsOrigin ?? setup.origin ?? { x: 0, y: 0, z: 0 },
    } as unknown as ACWorkerPayload

    const warnings: string[] = []
    const warn = console.warn
    console.warn = (...args: unknown[]) => { warnings.push(args.map(String).join(' ')) }
    let moves: ToolpathMove[]
    try { moves = await buildAdaptiveClearingToolpath(payload) } finally { console.warn = warn }

    // WO-1178 re-pin. The corner that needed the routed landing no longer needs any landing:
    // a ring that reaches a wall rides it into the corner, so the walk never has to lift and
    // come back to the corner seam. The rung itself is unchanged and stays in planGatedLanding
    // for the corner that does lift; what this case guards is the outcome Operator asked for --
    // one helix on this part, and no corner helix drilled by any path.
    expect(warnings.filter(message => message.includes('descending via HELIX')),
      'no landing on this part drills a helix').toEqual([])
    const routed = warnings.find(message => message.includes('no legal tangent lead') && message.includes('WO-1138'))
    if (routed) expect(routed, 'when the routed rung is used it traverses cleared stock').toContain('whole-cutter-clear stock')

    const rings = helixRings(moves)
    expect(rings, 'only WO-1103\'s accepted end-biased channel seed remains').toHaveLength(1)
    expect(rings[0].x).toBeCloseTo(132.68, 1)
    // The seed centre is independent of winding, entry height and pitch.
    expect(rings[0].y).toBeCloseTo(-20.29, 1)
  }, 240_000)
})
