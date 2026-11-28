// @vitest-environment node
//
// Picture review S3 (PR #1274): Face returns between passes in G0 at cutting depth beside the
// stock. Spec S1 / S2 / L3: a G0 at cutting depth is proved clear of stock, part and clamps,
// or it is a feed move or a lifted move.
// Production route: a real COMPUTE_FACE request through the real toolpath worker, with a
// stop block standing beside the stock where the passes end and the returns run.

import { beforeAll, describe, expect, it } from 'vitest'
import type { ToolpathMove } from '../../types'
import { faceRequest, fixtureBox } from '../helpers/faceTurns'

type Handler = ((event: { data: unknown }) => unknown) | null
type Done = { type: string; moves?: ToolpathMove[]; error?: string; message?: string; notices?: string[] }
let post: (message: unknown) => Promise<Done>

beforeAll(async () => {
  const g = globalThis as unknown as { self: { postMessage: (m: unknown) => void; onmessage: Handler } }
  let resolve: ((value: Done) => void) | null = null
  g.self = { postMessage: message => { const type = (message as { type?: string }).type
    if (type === 'TOOLPATH_COMPLETE' || type === 'TOOLPATH_ERROR') resolve?.(message as Done) }, onmessage: null }
  await import('../../lib/cam/toolpathWorker')
  post = message => new Promise(done => { resolve = done; void g.self.onmessage?.({ data: message }) })
})

// 2 mm off the +X edge of the stock, 9 mm above the faced plane.
const BLOCK = { minX: 82, maxX: 92, minY: 14, maxY: 26, minZ: 0, maxZ: 25 }
const TOOL_RADIUS = 3, ALLOWANCE = 0.25

const box = fixtureBox

/** Moves whose swept cutter comes within the allowance of the block below its top. */
function intoBlock(moves: ToolpathMove[]): string[] {
  const hits: string[] = []
  for (let i = 1; i < moves.length; i++) {
    const a = moves[i - 1], b = moves[i]
    if (b.type !== 'rapid' && b.type !== 'feed') continue
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) / 0.05))
    for (let k = 0; k <= steps; k++) {
      const x = a.x + (b.x - a.x) * k / steps, y = a.y + (b.y - a.y) * k / steps, z = a.z + (b.z - a.z) * k / steps
      const gap = Math.hypot(Math.max(BLOCK.minX - x, 0, x - BLOCK.maxX), Math.max(BLOCK.minY - y, 0, y - BLOCK.maxY))
      if (z < BLOCK.maxZ && gap < TOOL_RADIUS + ALLOWANCE - 1e-6) {
        hits.push(`${b.type} (${a.x.toFixed(1)}, ${a.y.toFixed(1)}, z ${a.z.toFixed(1)}) -> (${b.x.toFixed(1)}, ${b.y.toFixed(1)}, z ${b.z.toFixed(1)}) is ${gap.toFixed(2)} mm from the block`)
        break
      }
    }
  }
  return hits
}

describe('Face returns at cutting depth are proved against workholding (S1, S2, L3)', () => {
  it('the fixture exercises it: with no block the returns run in G0 below the stock top beside the stock', async () => {
    const done = await post(faceRequest('straight', []))
    expect(done.type, done.error ?? done.message).toBe('TOOLPATH_COMPLETE')
    const low = done.moves!.filter((m, i) => i > 0 && m.type === 'rapid' && m.z < 16 && m.y !== done.moves![i - 1].y)
    expect(low.length).toBeGreaterThan(0)
  })

  it('with a block beside the stock, no move of the Face comes within the allowance of it', async () => {
    const done = await post(faceRequest('straight', [box(BLOCK)]))
    expect(done.type, done.error ?? done.message).toBe('TOOLPATH_COMPLETE')
    expect(intoBlock(done.moves!)).toEqual([])
  })
})
