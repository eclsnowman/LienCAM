// Owner 2026-11-24 LATER-23 approval: final departures only.
import { expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { buildPocketToolpath } from '../../lib/cam/pocket2d'
import { buildContourToolpath } from '../../lib/cam/contour2d'
import { ensureClipperReady } from '../../lib/cam/face2d/clipperOffset'
import type { ContourWorkerPayload, PocketWorkerPayload } from '../../lib/cam/types'
import type { ToolpathMove } from '../../types'
import { checkChamferEngagementSweep, checkClearSpaceCandidateSweep, createClearSpaceStockEnvelope } from '../../lib/cam/holderClearance'

function read<T>(name: string): T { return JSON.parse(readFileSync(`src/tests/fixtures/P5-6/${name}.json`, 'utf8')) }

it('Pocket keeps its cutting sequence and turns into cleared stock before its final lift', async () => {
  await ensureClipperReady()
  const { payload } = read<{ payload: PocketWorkerPayload }>('pocket-request')
  payload.tool.feedsAndSpeeds.default!.leadOutFeedrate = 237
  payload.tool.holderId = 'holder'
  payload.tool.lengthBelowHolder = 24
  payload.holder = { id: 'holder', name: 'Defined holder', segments: [{ height: 20, lowerDiameter: 30, upperDiameter: 30 }] }
  const moves = buildPocketToolpath(payload)
  const index = moves.findLastIndex(m => m.role === 'lead_out')
  expect(index).toBeGreaterThan(0)
  const departure = moves[index], from = moves[index - 1]
  expect(['arc_cw', 'arc_ccw']).toContain(departure.type)
  expect(departure.z).toBe(from.z)
  expect(departure.feed).toBe(237)
  // Rule 7: isolated main on ARM64 differs from the x64 capture by <= 2.23e-16 mm
  // in three helix XY values. Keep every other field, including cutting XY, exact.
  expect(moves.slice(0, index)).toEqual(read<ToolpathMove[]>('pocket-before').slice(0, -2).map(m =>
    m.role === 'helix' ? { ...m, x: expect.closeTo(m.x, 14), y: expect.closeTo(m.y, 14) } : m))
  const radius = Math.hypot(from.x - departure.cx!, from.y - departure.cy!)
  expect(radius).toBeCloseTo(payload.tool.diameter / 4, 8)
  expect(Math.hypot(departure.x - departure.cx!, departure.y - departure.cy!)).toBeCloseTo(radius, 8)
  expect(Math.hypot(departure.x - from.x, departure.y - from.y)).toBeCloseTo(radius * Math.SQRT2, 8)
  expect(moves.slice(index + 1).every(m => m.type === 'rapid' && m.x === departure.x && m.y === departure.y)).toBe(true)
})

it('Contour keeps entry, interlevel moves and full coverage, then exits flat on its existing circle', async () => {
  await ensureClipperReady()
  const { payload } = read<{ payload: ContourWorkerPayload }>('contour-request')
  payload.tool.feedsAndSpeeds.default!.leadOutFeedrate = 281
  payload.tool.holderId = 'holder'
  payload.tool.lengthBelowHolder = 24
  payload.holder = { id: 'holder', name: 'Defined holder', segments: [{ height: 20, lowerDiameter: 30, upperDiameter: 30 }] }
  const before = read<ToolpathMove[]>('contour-before')
  let cutEnd = before.length - 3
  while (before[cutEnd].role === 'lead_out') cutEnd--
  const moves = buildContourToolpath(payload)
  expect(moves.slice(0, cutEnd + 1)).toEqual(before.slice(0, cutEnd + 1).map(m => m.role === 'lead_out' ? { ...m, feed: 281 } : m))
  const departure = moves[cutEnd + 1]
  expect(['arc_cw', 'arc_ccw']).toContain(departure.type)
  expect(departure.z).toBe(before[cutEnd].z)
  expect(departure.feed).toBe(281)
  expect(departure.x).toBe(before.at(-3)!.x)
  expect(departure.y).toBe(before.at(-3)!.y)
  const radius = Math.hypot(before[cutEnd].x - departure.cx!, before[cutEnd].y - departure.cy!)
  for (const point of before.slice(cutEnd + 1, -2)) {
    expect(Math.hypot(point.x - departure.cx!, point.y - departure.cy!)).toBeCloseTo(radius, 7)
  }
  expect(moves.slice(-2).map(m => m.z)).toEqual(before.slice(-2).map(m => m.z))
  expect(moves.slice(-2).every(m => m.x === departure.x && m.y === departure.y && m.type === 'rapid')).toBe(true)
})

it('continuous departure proof catches holder contact that a clear endpoint chord misses', () => {
  const tool = { ...read<{ payload: PocketWorkerPayload }>('pocket-request').payload.tool,
    diameter: .05, shankDiameter: .05, fluteLength: 1, overallLength: 5, holderId: 'holder', lengthBelowHolder: 3 }
  const input = {
    from: { x: 0, y: 0, z: 0 }, to: { x: .2, y: .2, z: 0 }, tool,
    holder: { id: 'holder', name: 'Defined holder', segments: [{ height: 1, lowerDiameter: .4, upperDiameter: .4 }] },
    stock: createClearSpaceStockEnvelope({ minX: 10, minY: 10, minZ: -1, maxX: 11, maxY: 11, maxZ: 1 }, .1, 1000),
    workholding: [{ originX: .195, originY: -.105, cell: .01, nx: 1, ny: 1,
      spanStart: new Uint32Array([0, 2]), spanZ: new Float64Array([3, 4]) }],
    evidence: { stock: 'retained-envelope' as const, frame: 'world' as const, workholding: 'complete' as const },
  }
  expect(checkClearSpaceCandidateSweep(input)).toMatchObject({ status: 'clear', holderStatus: 'checked' })
  // The true R.2 quarter has centre (0,.2); its holder touches this fixture
  // between endpoints. The tangent triangle contains that entire circular arc.
  expect(checkClearSpaceCandidateSweep({ ...input, xyHull: [input.from, { x: .2, y: 0 }, input.to] }))
    .toMatchObject({ status: 'collision', blocker: { component: 'holder', obstacle: 'workholding' } })
})

it('flat departures may rest on the exact part floor while fixtures still block that contact', () => {
  const tool = read<{ payload: PocketWorkerPayload }>('pocket-request').payload.tool
  const floor = { originX: -.1, originY: -.1, cell: .2, nx: 1, ny: 1,
    spanStart: new Uint32Array([0, 2]), spanZ: new Float64Array([-1, 0]) }
  const input = {
    from: { x: 0, y: 0, z: 0 }, to: { x: .2, y: .2, z: 0 }, xyHull: [{ x: .2, y: 0 }], tool,
    stock: createClearSpaceStockEnvelope({ minX: 10, minY: 10, minZ: -1, maxX: 11, maxY: 11, maxZ: 1 }, .1, 1000),
    evidence: { stock: 'retained-envelope' as const, frame: 'world' as const, workholding: 'complete' as const },
  }
  const cut = { path: [{ x: 10, y: 10 }, { x: 11, y: 10 }], z: 0, leadChord: true }
  expect(checkChamferEngagementSweep({ ...input, part: floor }, cut).status).toBe('clear')
  expect(checkChamferEngagementSweep({ ...input, workholding: [floor] }, cut))
    .toMatchObject({ status: 'collision', blocker: { component: 'cutter', obstacle: 'workholding' } })
  const bounds = { minX: -.5, minY: -.5, minZ: -1, maxX: .5, maxY: .5, maxZ: 1 }
  const blind = createClearSpaceStockEnvelope(bounds, .1, 1000, [{ tool, cutter: { kind: 'flat', diameter: tool.diameter }, liftMm: 0,
    moves: [{ type: 'rapid', role: 'rapid', x: 0, y: 0, z: 2 }, { type: 'feed', role: 'plunge', x: 0, y: 0, z: 0, feed: 100 }] }])
  expect(checkChamferEngagementSweep({ ...input, stock: blind }, cut).status).toBe('clear')
  expect(checkChamferEngagementSweep({ ...input, stock: createClearSpaceStockEnvelope(bounds, .1, 1000) }, cut).status).toBe('collision')
  const withdrawal = { ...input, xyHull: undefined, stock: blind, from: { x: 0, y: 0, z: 0 }, to: { x: 0, y: 0, z: 2 }, supportPlaneZ: 0 }
  expect(checkClearSpaceCandidateSweep(withdrawal).status).toBe('clear')
  expect(checkClearSpaceCandidateSweep({ ...withdrawal, from: withdrawal.to, to: withdrawal.from }).status).toBe('not-checked')
  expect(checkClearSpaceCandidateSweep({ ...withdrawal, workholding: [floor] }))
    .toMatchObject({ status: 'collision', blocker: { component: 'cutter', obstacle: 'workholding' } })
})

it('departure stock certificates credit true arc removal while retaining material inside the endpoint chord', () => {
  const tool = { ...read<{ payload: PocketWorkerPayload }>('pocket-request').payload.tool, diameter: 2, shankDiameter: 2 }
  const prior = [{ tool, cutter: { kind: 'flat' as const, diameter: 2 }, liftMm: 0, moves: [
    { type: 'rapid' as const, role: 'rapid' as const, x: 4, y: 0, z: 0 },
    { type: 'arc_ccw' as const, role: 'cut' as const, x: -4, y: 0, z: 0, cx: 0, cy: 0, feed: 100 },
  ] }]
  const atArc = { minX: -.1, minY: 3.9, minZ: -1, maxX: .1, maxY: 4.1, maxZ: 1 }
  expect(createClearSpaceStockEnvelope(atArc, .05, 1000, prior).topZ.every(z => z === 1)).toBe(true)
  expect(createClearSpaceStockEnvelope(atArc, .05, 1000, prior, true).topZ.every(z => z < .00001)).toBe(true)
  const atChord = { ...atArc, minY: -.1, maxY: .1 }
  expect(createClearSpaceStockEnvelope(atChord, .05, 1000, prior, true).topZ.every(z => z === 1)).toBe(true)
})
