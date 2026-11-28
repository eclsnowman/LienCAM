import { fixturePath } from '../../../tools/lib/evidence-paths.mjs'
import { readFileSync } from 'node:fs'
import { beforeAll, expect, it } from 'vitest'
import type { ToolpathMove } from '../../types'
import { alpha3Chains, alpha3Tools } from '../benchmark/alpha3Registry'
import { partById } from '../benchmark/registry'
import { stockBoxFor } from '../benchmark/metrics'
import { ZDexelField, maxTraverseIntrusion, type Box3 } from '../../cam3d/stock'
import { isReplayTravel, replayRemove } from '../../lib/analysis/toolpathReplay'
import { sampleArcMovesForLinearConsumers } from '../../lib/cam/toolpathArcSampling'
import { cutterRouteCutsWall } from '../../lib/cam/adaptiveClearing2d/engine/cutterRouteCutsWall'
import { box, chainOf, expectStillNeverCuts, fixtures, isCensusRow, isDeclaredChain, planCensus, planFixtures, type Row } from './insideCornerNoWallCut.wo3442.shared'

const evidence = 'src/tests/fixtures/WO-3442'
type ReplayRow = Row & { diameter: number; stockBounds: Box3; priorFixtures: string[] }
let rows: ReplayRow[] = []
beforeAll(async () => {
  rows = (await planFixtures()).map(row => ({ ...row, diameter: 6,
    stockBounds: { minX: 0, minY: 0, minZ: -6, maxX: 60, maxY: 40, maxZ: 0 }, priorFixtures: [] }))
}, 240_000)

// Main's shared planners retain the production post check and separate census
// wall suites. Also replay both census groups here: rest operations must use
// their actual rougher predecessor stock. Each planning phase keeps 240 s.
for (const declared of [false, true]) {
  beforeAll(async () => {
    const census = await planCensus(id => isDeclaredChain(id) === declared)
    for (const chain of alpha3Chains()) {
      const chainRows = census.filter(row => chainOf(row.fixture) === chain.id)
      if (!chainRows.length) continue
      const part = partById(chain.partId)
      const stockBounds = stockBoxFor(await part.mesh(), part.stockMargin)
      const priorFixtures: string[] = []
      for (const row of chainRows) {
        const step = chain.steps.find(step => `${chain.id}/${step.id}` === row.fixture)!
        const tool = alpha3Tools().find(tool => tool.id === step.toolId)!
        rows.push({ ...row, diameter: tool.diameter, stockBounds, priorFixtures: [...priorFixtures] })
        priorFixtures.push(row.fixture)
      }
    }
  }, 240_000)
}

it('inside corner never sweeps the cutter across the wall at any floor', () => {
  expect(rows.find(r => r.fixture === 'inside-corner')!.levels.map(l => l.maximumWallExcursionMm)).toEqual([0,0,0])
})

// Test prune 11-26: the complete posted-program hash pins (posted-pins.json) and the frozen
// per-level areas are gone; they went red on every approved toolpath change. The safety
// property stays: every fixture that never cut its wall still never cuts it, at any level.
it('every fixture that never cut its wall still never cuts it, at any floor', () => {
  const old = JSON.parse(readFileSync(fixturePath(`${evidence}/old-paths.json`), 'utf8')) as Row[]
  expectStillNeverCuts(old, rows, name => !isCensusRow(name))
  // The baseline inventory is the recorded one, not whatever the planner returned.
  expect(old.filter(r => !isCensusRow(r.fixture)).map(r => r.fixture)).toEqual(fixtures.map(f => f.id))
})

// Controls for the guard itself, on the recorded baseline (no planning): a missing row and a
// wall excursion must each fail it.
it('the still-never-cuts guard fails on a missing row and on a wall excursion', () => {
  const old = JSON.parse(readFileSync(fixturePath(`${evidence}/old-paths.json`), 'utf8')) as Row[]
  const safe = old.find(r => r.levels.every(l => l.maximumWallExcursionMm === 0))!
  expect(() => expectStillNeverCuts(old, old, () => true)).not.toThrow()
  expect(() => expectStillNeverCuts(old, old.filter(r => r !== safe), () => true)).toThrow()
  const cut = old.map(r => r === safe ? { ...r, levels: r.levels.map(l => ({ ...l, maximumWallExcursionMm: 0.1 })) } : r)
  expect(() => expectStillNeverCuts(old, cut, () => true)).toThrow()
})
// These are the four retained boundary-strip segments, not permission for any
// move near a column. Each can occur once per named floor and can disappear.
// The lateral strip widths are 4.9 / 0.16 / 4.4 / 9.0 um; the shared replay
// measures VERTICAL overlap, which is 2 mm on each segment (not < 0.01 mm).
type ResidualEnvelope = {
  column: [number, number]
  fromXY: [number, number]
  toXY: [number, number]
  floors: number[]
  fromZ?: number // absent for horizontal arrival: start Z equals the floor
  type: ToolpathMove['type']
  role: ToolpathMove['role']
  feed?: number
  linkPhase?: ToolpathMove['linkPhase']
  maxIntrusionMm: number
}
const BOUNDED_RESIDUAL_STOCK_WITNESSES: Record<string, ResidualEnvelope[]> = {
  islands: [{
    column: [53.625, 38.625],
    fromXY: [51.783315071, 35.700005529], toXY: [51.840634381, 36.215810591],
    floors: [-2, -4, -6], type: 'feed', role: 'link', feed: 800, linkPhase: 'arrival', maxIntrusionMm: 2,
  }],
  'engagement-pocket-adaptive_clearing_2d-declared/adaptive_clearing_2d': [{
    column: [39.375, 35.375],
    fromXY: [36.771637986, 36.852207820], toXY: [36.771637986, 36.852207820],
    floors: [14, 12, 10, 8, 6, 4], fromZ: 16, type: 'rapid', role: 'rapid', maxIntrusionMm: 2,
  }, {
    column: [19.375, 31.375],
    fromXY: [16.550987256, 33.063377403], toXY: [16.837952796, 32.975908672],
    floors: [14, 12, 10, 8, 6, 4], type: 'feed', role: 'link', feed: 800, linkPhase: 'arrival', maxIntrusionMm: 2,
  }, {
    column: [14.875, 10.375],
    fromXY: [15.799726054, 13.228740651], toXY: [15.799726054, 13.228740651],
    floors: [14, 12, 10, 8, 6, 4], fromZ: 16, type: 'rapid', role: 'rapid', maxIntrusionMm: 2,
  }],
}

type TravelContact = {
  index: number; x: number; y: number; z: number; intrusionMm: number; materialTopZ: number
  from: ToolpathMove; to: ToolpathMove
}
function acceptsResidualContacts(fixture: string, contacts: TravelContact[]): boolean {
  const envelopes = BOUNDED_RESIDUAL_STOCK_WITNESSES[fixture] ?? []
  const used = new Set<string>()
  // Only numerical rounding of the measured coordinates; no stock/safety
  // tolerance is widened. Columns themselves must match exactly.
  const same = (a: number, b: number) => Math.abs(a - b) <= 1e-7
  return contacts.every(hit => envelopes.some((w, i) => w.floors.some(floor => {
    const key = `${i}/${floor}`
    const { from, to } = hit
    const matches = !used.has(key) && hit.x === w.column[0] && hit.y === w.column[1]
      && same(from.x, w.fromXY[0]) && same(from.y, w.fromXY[1]) && same(from.z, w.fromZ ?? floor)
      && same(to.x, w.toXY[0]) && same(to.y, w.toXY[1]) && same(to.z, floor) && same(hit.z, floor)
      && to.type === w.type && to.role === w.role && to.feed === w.feed && to.linkPhase === w.linkPhase
      && hit.intrusionMm <= w.maxIntrusionMm + 1e-7 && hit.materialTopZ <= floor + w.maxIntrusionMm + 1e-7
    if (matches) used.add(key)
    return matches
  })))
}

// Post-#2242 vertical lift readings (mm). Needless-lift reductions on islands,
// default/6 mm, declared/6 mm and declared/3 mm are held after beta under
// P1-110 (Owner 2026-11-24). Allow reductions freely; fail gross lift growth.
// The two declared readings are requalified against same-host current main
// 9939239bc3 (TOOLPATH-SPEC Q4, MEASURE-STALE; docs/evidence/P4-73).
const POST_P1109_LIFT_MM: Record<string, number> = {
  rectangle: 54.9,
  'inside-corner': 60.3,
  islands: 115.5,
  neck: 105.21,
  'engagement-pocket-adaptive_clearing_2d-default/adaptive_clearing_2d': 245.83,
  'engagement-pocket-adaptive_clearing_2d-default/adaptive_clearing_2d-tool2': 116.0,
  'engagement-pocket-adaptive_clearing_2d-declared/adaptive_clearing_2d': 1893.89,
  'engagement-pocket-adaptive_clearing_2d-declared/adaptive_clearing_2d-tool2': 2652.04,
}

function replayTravelContacts(row: (typeof rows)[number]): TravelContact[] {
  const field = ZDexelField.fromBox(row.stockBounds!, 0.25)
  for (const priorId of row.priorFixtures ?? []) {
    const prior = rows.find(r => r.fixture === priorId)!
    const priorCutter = { kind: 'flat' as const, diameter: prior.diameter! }
    const priorSampled = sampleArcMovesForLinearConsumers(prior.moves, { maxChordMm: 0.25, maxAngleDeg: 2, maxSegmentsPerArc: 65536 })
    for (let i = 1; i < priorSampled.length; i++) {
      const a = priorSampled[i - 1], b = priorSampled[i]
      if (!isReplayTravel(b)) replayRemove(field, { x0: a.x, y0: a.y, z0: a.z, x1: b.x, y1: b.y, z1: b.z }, priorCutter)
    }
  }
  const origins: number[] = []
  const sampled = sampleArcMovesForLinearConsumers(row.moves, { maxChordMm: 0.25, maxAngleDeg: 2, maxSegmentsPerArc: 65536 }, origins)
  const cutter = { kind: 'flat' as const, diameter: row.diameter! }
  const contacts = new Map<number, TravelContact>()
  for (let i = 1; i < sampled.length; i++) {
    const a = sampled[i - 1], b = sampled[i]
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) / Math.min(0.5, field.cell)))
    for (let k = 1; k <= n; k++) {
      const p = { x: a.x + (b.x - a.x) * (k - 1) / n, y: a.y + (b.y - a.y) * (k - 1) / n, z: a.z + (b.z - a.z) * (k - 1) / n }
      const q = { x: a.x + (b.x - a.x) * k / n, y: a.y + (b.y - a.y) * k / n, z: a.z + (b.z - a.z) * k / n }
      const seg = { x0: p.x, y0: p.y, z0: p.z, x1: q.x, y1: q.y, z1: q.z }
      if (!isReplayTravel(b)) { replayRemove(field, seg, cutter); continue }
      if (Math.hypot(q.x - p.x, q.y - p.y) <= 1e-9 && q.z >= p.z) continue
      const hit = maxTraverseIntrusion(field, seg, cutter)
      const index = origins[i]
      if (hit.intrusionMm > 0.001 && (!contacts.has(index) || contacts.get(index)!.intrusionMm < hit.intrusionMm)) {
        contacts.set(index, { index, x: hit.x, y: hit.y, z: Math.min(p.z, q.z), intrusionMm: hit.intrusionMm, materialTopZ: hit.materialTopZ, from: row.moves[index - 1], to: row.moves[index] })
      }
    }
  }
  return [...contacts.values()]
}

function totalLiftMm(moves: ToolpathMove[]): number {
  let lift = 0
  for (let i = 1; i < moves.length; i++) {
    if (isReplayTravel(moves[i]) && moves[i].z > moves[i - 1].z) lift += moves[i].z - moves[i - 1].z
  }
  return lift
}

it('preserves every zero-excursion oracle and checks physical outcomes instead of whole-program byte hashes', () => {
  const old = JSON.parse(readFileSync(fixturePath(`${evidence}/old-paths.json`), 'utf8')) as Row[]
  // Owner 2026-11-23 (#2070 ANSWER 7122045713, TOOLPATH-SPEC Q3): TEST-WRONG
  // to fail on whole-program byte hashes. Keep main's baseline-driven wall
  // guard for every recorded recipe, plus stock-contact and lift outcomes.
  expectStillNeverCuts(old, rows, () => true)
  // Positive control: a synthetic rapid through uncut stock must be caught by the replay oracle.
  const uncutField = ZDexelField.fromBox({ minX: 0, minY: 0, minZ: -6, maxX: 60, maxY: 40, maxZ: 0 }, 0.25)
  expect(maxTraverseIntrusion(uncutField, { x0: 10, y0: 10, z0: -2, x1: 50, y1: 10, z1: -2 }, { kind: 'flat', diameter: 6 }).intrusionMm).toBeGreaterThan(1)

  for (const current of rows) {
    const contacts = replayTravelContacts(current)
    const lift = totalLiftMm(current.moves)
    console.info(`[P4-73] ${current.fixture}: contacts=${contacts.length}, liftMm=${lift.toFixed(2)}`)
    if (BOUNDED_RESIDUAL_STOCK_WITNESSES[current.fixture]) {
      expect(acceptsResidualContacts(current.fixture, contacts), `${current.fixture} outside retained physical envelope: ${JSON.stringify(contacts)}`).toBe(true)
    } else {
      expect(contacts, `${current.fixture} travel stock contacts`).toEqual([])
    }
    const liftBaseline = POST_P1109_LIFT_MM[current.fixture]
    expect(lift, `${current.fixture} totalLiftMm`).toBeLessThanOrEqual(liftBaseline * 1.15 + 10)
  }
  // One negative control for the exemption defect: turn the actual retained
  // segment into a rapid, at its original 2 mm overlap and then 5 mm deep.
  // The former count/nearby-column guard accepted both full-program replays.
  // TEST-WRONG to require a residual contact: P1-133 now cuts this segment as
  // a fed lead. Select its geometry so removing travel contacts stays allowed.
  const islands = rows.find(row => row.fixture === 'islands')!
  const retained = BOUNDED_RESIDUAL_STOCK_WITNESSES.islands[0]
  const same = (a: number, b: number) => Math.abs(a - b) <= 1e-7
  const witnessIndex = islands.moves.findIndex((to, i) => {
    const from = islands.moves[i - 1]
    // By geometry only: the corner load guard (P1-147) posts this lead's feed lower than the 800 it
    // was recorded at (it bites about twice the stepover where it meets the wall).
    return from && to.type === 'feed'
      && same(from.x, retained.fromXY[0]) && same(from.y, retained.fromXY[1]) && same(from.z, retained.floors[0])
      && same(to.x, retained.toXY[0]) && same(to.y, retained.toXY[1]) && same(to.z, retained.floors[0])
  })
  expect(witnessIndex, 'retained arrival needed for the negative control').toBeGreaterThan(0)
  for (const depth of [2, 5]) {
    const moves = islands.moves.map(m => ({ ...m }))
    moves[witnessIndex] = { ...moves[witnessIndex], type: 'rapid', role: 'rapid', feed: undefined, linkPhase: undefined, z: -depth }
    const contacts = replayTravelContacts({ ...islands, moves })
    const changed = contacts.find(hit => hit.index === witnessIndex)!
    expect(changed, 'mutated move must still contact the retained stock column').toBeDefined()
    expect([changed.x, changed.y, changed.intrusionMm]).toEqual([...retained.column, depth])
    expect(acceptsResidualContacts(islands.fixture, contacts), `rapid crossing at ${depth} mm intrusion`).toBe(false)
    console.info(`[P4-73 control] rapid intrusion=${changed.intrusionMm} mm: rejected`)
  }

}, 60_000)
it('checks the whole capsule including short chords, tangencies and island edges', () => {
  const walls = fixtures[1].region.outer
  expect(cutterRouteCutsWall([{ x: 24.752490889948273, y: 22.034092808664074 }, { x: 28.236300809870027, y: 17.557509631995163 }], [walls], 3)).toBe(true)
  expect(cutterRouteCutsWall([{ x: 27, y: 20.01 }, { x: 27.01, y: 19.99 }], [walls], 3)).toBe(true)
  expect(cutterRouteCutsWall([{ x: 3, y: 3 }, { x: 57, y: 3 }], [walls], 3)).toBe(false)
  expect(cutterRouteCutsWall([{ x: 10, y: 12 }, { x: 30, y: 12 }], [box(15, 15, 5, 5)], 3)).toBe(false)
  expect(cutterRouteCutsWall([{ x: 10, y: 12.01 }, { x: 30, y: 12.01 }], [box(15, 15, 5, 5)], 3)).toBe(true)
})
