// Spec ST8 (owner 2026-11-18: "By default it recuts it and there's a setting to allow you to skip
// it"). A 12 mm flat end mill roughs one half of a 40 x 20 block down to a flat floor at z 5, to
// size. A 6 mm ball finish then runs one pass along that floor and on over the uncut half.
import { describe, expect, it } from 'vitest'
import { dropFinishRunsEarlierSweepsReached } from '../../cam3d/integration/airFeedOverRemovedStock'
import { applyStockOperation, createStockState } from '../../lib/cam/stockState'
import { DEFAULT_SCALLOP3D_PARAMS } from '../../kernel/parameterDefaults'
import { readScallop3dParams } from '../../kernel/schema'
import type { Tool, ToolpathMove } from '../../types'

const tool = (type: Tool['type'], diameter: number): Tool => ({
  id: `${type}-${diameter}`, name: `${type} ${diameter}`, type, diameter, fluteLength: 30, shankDiameter: diameter,
  overallLength: 60, numberOfFlutes: 2, material: 'carbide', coating: 'none',
} as Tool)
const FLAT = tool('flat_end_mill', 12), BALL = tool('ball_end_mill', 6)
const BOUNDS = { minX: 0, minY: 0, minZ: 0, maxX: 40, maxY: 20, maxZ: 10 }

// The rough: rows 4 mm apart at z 5 over x 0..20 (the flat reaches x 26).
const rough: ToolpathMove[] = [{ type: 'rapid', x: 0, y: 0, z: 20 }]
for (let y = 0; y <= 20; y += 4) {
  rough.push({ type: 'rapid', x: 0, y, z: 20 }, { type: 'feed', x: 0, y, z: 5, feed: 300, role: 'plunge' },
    { type: 'feed', x: 20, y, z: 5, feed: 800, role: 'cut' }, { type: 'rapid', x: 20, y, z: 20 })
}
const stockAfter = (moves: readonly ToolpathMove[]) => applyStockOperation(createStockState(BOUNDS, 0.2),
  moves.flatMap((b, i) => i > 0 && b.type === 'feed'
    ? [{ move: { x0: moves[i - 1].x, y0: moves[i - 1].y, z0: moves[i - 1].z, x1: b.x, y1: b.y, z1: b.z }, cutter: { kind: 'flat' as const, diameter: 12 } }] : []))
const remaining = stockAfter(rough)

// The finish: one pass at y 10 with the ball tip on the floor (z 5), in 2 mm steps, x 2 to 38.
const finish: ToolpathMove[] = [{ type: 'rapid', x: 2, y: 10, z: 20 }, { type: 'feed', x: 2, y: 10, z: 5, feed: 300, role: 'plunge' }]
for (let x = 4; x <= 38; x += 2) finish.push({ type: 'feed', x, y: 10, z: 5, feed: 300, role: 'cut' })
finish.push({ type: 'rapid', x: 38, y: 10, z: 20 })

const run = (earlierRoughsCount: boolean | undefined, clearanceZ = 11) => dropFinishRunsEarlierSweepsReached({
  moves: finish, tool: BALL, remaining, toleranceMm: 0.05, clearanceZ, plungeFeed: 300,
  preceding: [{ enabled: true, status: 'ready', tool: FLAT, toolpathMoves: rough, operationType: 'adaptive_3d' }],
  ...(earlierRoughsCount === undefined ? {} : { earlierRoughsCount }),
})
const cutLength = (moves: readonly ToolpathMove[]) => moves.reduce((sum, m, i) =>
  i > 0 && m.type === 'feed' && m.role === 'cut' ? sum + Math.hypot(m.x - moves[i - 1].x, m.y - moves[i - 1].y) : sum, 0)

describe('ST8: Scallop "Skip rough-finished areas"', () => {
  it('is off by default, and off recuts the floor the rough already finished', () => {
    expect(DEFAULT_SCALLOP3D_PARAMS.skipRoughFinished).toBe(false)
    // Off is left out of the read params, so old projects read exactly as before (WO-2905 pin).
    expect('skipRoughFinished' in readScallop3dParams({})).toBe(false)
    expect('skipRoughFinished' in readScallop3dParams({ skipRoughFinished: false })).toBe(false)
    expect(readScallop3dParams({ skipRoughFinished: true }).skipRoughFinished).toBe(true)
    for (const off of [run(undefined), run(false)]) {
      expect(off.dropped).toBe(0)
      expect(off.moves).toEqual(finish)
    }
  })

  it('on skips the floor the rough cut to size and still cuts where the rough left stock', () => {
    const on = run(true)
    expect(on.dropped).toBeGreaterThan(0)
    // Every kept cutting move is one of the finish's own; none is added or moved.
    for (const m of on.moves) if (m.type === 'feed' && m.role === 'cut') expect(finish).toContainEqual(m)
    // The uncut half (x past the rough's reach at 26, plus the ball radius) is all still cut.
    const keptX = on.moves.filter(m => m.type === 'feed' && m.role === 'cut').map(m => m.x)
    for (let x = 24; x <= 38; x += 2) expect(keptX).toContain(x)
    expect(Math.min(...keptX)).toBeGreaterThanOrEqual(18)
    expect(cutLength(on.moves)).toBeLessThan(cutLength(finish) - 10)
  })

  it('on keeps a rough-finished run when the plunge back down would cost more than cutting it', () => {
    // From the 20 mm plane the fed plunge back to the floor takes 3 s; the run it would save takes under 4 s.
    const high = run(true, 20)
    expect(high.dropped).toBe(0)
    expect(high.moves).toEqual(finish)
  })

  it('on never puts a lift or a rapid in the middle of a cut: a run it would have to bridge is cut as before', () => {
    // Out over the uncut half, on across the roughed floor, a 2 mm step over, and back.
    const loop: ToolpathMove[] = [{ type: 'rapid', x: 38, y: 10, z: 20 }, { type: 'feed', x: 38, y: 10, z: 5, feed: 300, role: 'plunge' }]
    for (let x = 36; x >= 2; x -= 2) loop.push({ type: 'feed', x, y: 10, z: 5, feed: 300, role: 'cut' })
    for (let x = 2; x <= 38; x += 2) loop.push({ type: 'feed', x, y: 12, z: 5, feed: 300, role: 'cut' })
    loop.push({ type: 'rapid', x: 38, y: 12, z: 20 })
    const on = dropFinishRunsEarlierSweepsReached({
      moves: loop, tool: BALL, remaining, toleranceMm: 0.05, clearanceZ: 20, plungeFeed: 300, earlierRoughsCount: true,
      preceding: [{ enabled: true, status: 'ready', tool: FLAT, toolpathMoves: rough, operationType: 'adaptive_3d' }],
    })
    expect(on.dropped).toBe(0)
    expect(on.moves).toEqual(loop)
  })

  it('on leaves out a closed loop on the roughed floor in the middle of a cut, with nothing in its place', () => {
    const loop: ToolpathMove[] = [{ type: 'rapid', x: 38, y: 10, z: 20 }, { type: 'feed', x: 38, y: 10, z: 5, feed: 300, role: 'plunge' }]
    for (let x = 36; x >= 14; x -= 2) loop.push({ type: 'feed', x, y: 10, z: 5, feed: 300, role: 'cut' })
    const ring: [number, number][] = [[2, 10], [2, 12], [14, 12], [14, 10]]
    for (const [x, y] of ring) loop.push({ type: 'feed', x, y, z: 5, feed: 300, role: 'cut' })
    for (let x = 16; x <= 38; x += 2) loop.push({ type: 'feed', x, y: 10, z: 5, feed: 300, role: 'cut' })
    loop.push({ type: 'rapid', x: 38, y: 10, z: 20 })
    const on = dropFinishRunsEarlierSweepsReached({
      moves: loop, tool: BALL, remaining, toleranceMm: 0.05, clearanceZ: 20, plungeFeed: 300, earlierRoughsCount: true,
      preceding: [{ enabled: true, status: 'ready', tool: FLAT, toolpathMoves: rough, operationType: 'adaptive_3d' }],
    })
    expect(on.moves.filter(m => m.type === 'rapid')).toEqual(loop.filter(m => m.type === 'rapid'))
    expect(on.moves.every(m => m.role !== 'link')).toBe(true)
    expect(on.dropped).toBeGreaterThan(0)
    expect(cutLength(on.moves)).toBeLessThan(cutLength(loop) - 20)
  })

  it('on keeps everything where the rough left stock to leave on the floor', () => {
    const higher = rough.map(m => m.type === 'feed' && m.z === 5 ? { ...m, z: 5.3 } : m)
    const left = stockAfter(higher)
    const kept = dropFinishRunsEarlierSweepsReached({
      moves: finish, tool: BALL, remaining: left, toleranceMm: 0.05, clearanceZ: 11, plungeFeed: 300, earlierRoughsCount: true,
      preceding: [{ enabled: true, status: 'ready', tool: FLAT, toolpathMoves: higher, operationType: 'adaptive_3d' }],
    })
    expect(kept.dropped).toBe(0)
  })
})
