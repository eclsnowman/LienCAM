import { describe, expect, it } from 'vitest'
import { collapsePolyline } from '../../lib/post/arcfit'
import type { ToolpathMove } from '../../types'

const params = { arcTolerance: 0.05, minArcRadius: 0.5, maxArcRadius: 1e4, minSweepDeg: 2 }
function quarter(): ToolpathMove[] {
  return Array.from({ length: 17 }, (_, i) => ({
    type: i === 0 ? 'rapid' : 'feed', x: 10 * Math.cos(i * Math.PI / 32),
    y: 10 * Math.sin(i * Math.PI / 32), z: 0, feed: 100, role: 'stepover',
  }))
}
const motion = (moves: ToolpathMove[]) => moves.map(({ role, ...m }) => m)

describe('WO-3472 arc fitting across label-only Link boundaries', () => {
  it.each([false, true])('preserves fitted motion when the run starts with Link=%s', startsWithLink => {
    const before = quarter()
    const after = before.map((m, i) => ({ ...m, role: ((i > 8) !== startsWithLink ? 'link' : 'stepover') as ToolpathMove['role'] }))
    const expected = collapsePolyline(before, params)
    expect(expected.filter(m => m.type === 'arc_ccw')).toHaveLength(1)
    expect(motion(collapsePolyline(after, params))).toEqual(motion(expected))
  })
  it('retains feed boundaries between Link and Stepover', () => {
    const before = quarter().map((m, i) => ({ ...m, feed: i > 8 ? 200 : 100 }))
    const after = before.map((m, i) => ({ ...m, role: i > 8 ? 'link' as const : m.role }))
    const result = collapsePolyline(after, params)
    expect(motion(result)).toEqual(motion(collapsePolyline(before, params)))
    expect(result.some(m => m.x === after[8].x && m.y === after[8].y)).toBe(true)
    expect(result.filter(m => m.type !== 'rapid').map(m => m.feed)).toEqual([100, 200])
  })
  it('retains other role boundaries', () => {
    const moves = quarter().map((m, i) => ({ ...m, role: i > 8 ? 'cut' as const : 'link' as const }))
    const result = collapsePolyline(moves, params)
    expect(result.some(m => m.x === moves[8].x && m.y === moves[8].y)).toBe(true)
    expect(result.filter(m => m.type !== 'rapid').map(m => m.role)).toEqual(['link', 'cut'])
  })
})
