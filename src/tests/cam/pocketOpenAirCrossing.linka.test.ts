// @vitest-environment node
//
// Item (a), spec ST6 / L3 / S1 / S2 / L7: a Pocket whose region runs past the stock edge
// (the soft jaws: a round pocket centred off the jaw) used to feed every ring through the
// open air beyond the edge. Ring stretches the live stock proves cut nothing are now crossed
// through the shared linker's ONE open-air crossing proof (stock gap, G0 at the lower end,
// modelled workholding). Pocket holds no proof of its own.
// Production route: real COMPUTE_POCKET requests through the real toolpath worker.

import { beforeAll, describe, expect, it } from 'vitest'
import type { ToolpathMove } from '../../types'
import { ZDexelField, removeSweep } from '../../cam3d/stock'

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

// The soft jaw: an 80 x 18 x 16 jaw, and a 28 mm pocket centred 10 mm off its back edge.
const STOCK = { min: { x: 0, y: 0, z: 0 }, max: { x: 80, y: 18, z: 16 } }
const CENTRE = { x: 40, y: 28 }, POCKET_RADIUS = 14, TOOL_RADIUS = 3, ALLOWANCE = 0.25
const CIRCLE = Array.from({ length: 180 }, (_, k) => ({
  x: CENTRE.x + POCKET_RADIUS * Math.cos(k * Math.PI / 90), y: CENTRE.y + POCKET_RADIUS * Math.sin(k * Math.PI / 90) }))
// A stop pin in the open air inside the pocket circle, standing above the cut.
const PIN = { minX: 38, maxX: 42, minY: 30, maxY: 34, minZ: 0, maxZ: 30 }

function box(b: typeof PIN) {
  const p = [[b.minX, b.minY, b.minZ], [b.maxX, b.minY, b.minZ], [b.maxX, b.maxY, b.minZ], [b.minX, b.maxY, b.minZ],
    [b.minX, b.minY, b.maxZ], [b.maxX, b.minY, b.maxZ], [b.maxX, b.maxY, b.maxZ], [b.minX, b.maxY, b.maxZ]].flat()
  const i = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]
  return { positions: new Float32Array(p), indices: new Uint32Array(i) }
}

function request(workholding: ReturnType<typeof box>[]) {
  return { type: 'COMPUTE_POCKET', payload: {
    opId: 'pocket', setupId: 'setup', wcsOrigin: { x: 0, y: 0, z: 16 }, wcsLabel: 'G54', noEarlierOperations: true,
    heights: { clearanceHeight: 15, clearanceHeightMode: 'absolute', retractHeight: 5, feedHeight: 5,
      topHeight: 0, topHeightMode: 'absolute', bottomHeight: -4, bottomHeightMode: 'absolute' },
    passes: { stepdown: 2, stepover: 2.1, stockToLeave: 0, floorStockToLeave: 0, finishPasses: 1, springPasses: 0, overlapMm: 0 },
    linking: { entryType: 'ramp_helical', rampAngle: 3, rampLength: 10, leadInRadius: 0, leadOutRadius: 0,
      retractType: 'full', transitionType: 'safe_height' },
    feedrateOverride: { enabled: false, rpm: 10000, feedRate: 800, plungeRate: 150, rampFeedrate: 225,
      leadInFeedrate: 800, leadOutFeedrate: 800, fastTraverseFeedrate: 5000, finishFeedrate: 800 },
    tool: { id: 't', name: '6 mm flat end mill', type: 'flat_end_mill', diameter: 6, shankDiameter: 6, overallLength: 50,
      fluteLength: 18, shoulderLength: 0, numberOfFlutes: 2, cornerRadius: 0, material: 'carbide', coating: 'none',
      toolNumber: 1, cutHand: 'right', feedsAndSpeeds: { default: { rpm: 10000, feedRate: 800, plungeRate: 150,
        depthOfCut: 2, stepover: 2.1, rampAngle: 2, coolant: 'air' } } },
    loops: [{ id: 'circle', closed: true, type: 'contour', points: CIRCLE }],
    stockBlock: STOCK, clearanceAllowanceMm: ALLOWANCE, workholding, machineRapidRate: 5000,
    machineMotion: { axisAccelerations: { x: 1000, y: 1000, z: 1000 }, maxVelocityMmMin: { x: 5000, y: 5000, z: 3000 } },
    machineMaxVelocityMmMin: { x: 5000, y: 5000, z: 3000 },
    params: { loopIds: ['circle'], boundarySource: 'geometry', direction: 'climb', orderStrategy: 'by_region',
      fillStrategy: 'inside_out', floorStockToLeave: 0, finishContour: true, helixDiameter: 90, overlapMm: 1,
      stepoverLeadIn: 'arc', stayDown: false, stayDownLift: 1, heightReference: 'absolute', planeOffset: -4,
      clearanceAllowanceMm: ALLOWANCE },
  } }
}

const span = (a: ToolpathMove, b: ToolpathMove) => Math.hypot(b.x - a.x, b.y - a.y)
/** Feed length whose whole cutter stays more than 1.5 mm past the jaw's back edge: open air. */
function openAirFeedMm(moves: ToolpathMove[]): number {
  let total = 0
  for (let i = 1; i < moves.length; i++) {
    const a = moves[i - 1], b = moves[i]
    if (b.type !== 'rapid' && Math.min(a.y, b.y) - TOOL_RADIUS > STOCK.max.y + 1.5) total += span(a, b)
  }
  return total
}
/** The jaw after the path: every non-rapid move removes its swept flat cutter. */
function jawAfter(moves: ToolpathMove[]): Float32Array {
  const field = ZDexelField.fromBox({ minX: 0, minY: 0, minZ: 0, maxX: 80, maxY: 18, maxZ: 16 }, 0.2, 4_000_000)
  for (let i = 1; i < moves.length; i++) {
    const a = moves[i - 1], b = moves[i]
    if (b.type === 'feed') removeSweep(field, { x0: a.x, y0: a.y, z0: a.z, x1: b.x, y1: b.y, z1: b.z }, { kind: 'flat', diameter: 6 })
  }
  return field.top
}
const sidewaysRapidsBelowTop = (moves: ToolpathMove[]) => moves.flatMap((b, i) => i > 0 && b.type === 'rapid' &&
  Math.min(b.z, moves[i - 1].z) < STOCK.max.z && span(moves[i - 1], b) > 0 ? [{ from: moves[i - 1], to: b }] : [])
/** The fed air links: the ring's own moves, published as fast traverse. */
const airLinks = (moves: ToolpathMove[]) => moves.flatMap((b, i) => i > 0 && b.type !== 'rapid' && b.role === 'fast_traverse' &&
  Math.min(b.z, moves[i - 1].z) < STOCK.max.z ? [{ from: moves[i - 1], to: b }] : [])
const FAST = 5000, CUT = 800
/** Arcs read as 1 degree chords of the same role and feed, so every check walks the real path. */
function expand(moves: ToolpathMove[]): ToolpathMove[] {
  const out: ToolpathMove[] = [moves[0]]
  for (let i = 1; i < moves.length; i++) {
    const a = moves[i - 1], b = moves[i]
    if (b.type !== 'arc_cw' && b.type !== 'arc_ccw') { out.push(b); continue }
    const r = Math.hypot(a.x - b.cx!, a.y - b.cy!), start = Math.atan2(a.y - b.cy!, a.x - b.cx!), sign = b.type === 'arc_cw' ? -1 : 1
    let sweep = (Math.atan2(b.y - b.cy!, b.x - b.cx!) - start) * sign
    while (sweep <= 1e-12) sweep += 2 * Math.PI
    const n = Math.max(1, Math.ceil(sweep / (Math.PI / 180)))
    for (let k = 1; k < n; k++) out.push({ ...b, type: 'feed', cx: undefined, cy: undefined, x: b.cx! + r * Math.cos(start + sign * sweep * k / n), y: b.cy! + r * Math.sin(start + sign * sweep * k / n) })
    out.push({ ...b, type: 'feed', cx: undefined, cy: undefined })
  }
  return out
}

describe('Pocket crosses open air through the shared linker (ST6, L3, S1)', () => {
  // Architect ruling 2026-11-18 15:13Z on PR #1309 (quality first): the crossing is the ring
  // itself, followed through the air as a fed link at the operation's fast traverse feed.
  // No G0 at depth, no corner where it leaves or joins the cut.
  it('rings past the stock edge are followed through the air as fast fed links: no G0 at depth, the ring shape kept, 1 mm from the jaw, and the jaw is cut the same', async () => {
    const done = await post(request([]))
    expect(done.type, done.error ?? done.message).toBe('TOOLPATH_COMPLETE')
    // AR5: a run of air on one circle is one true arc, so the machine holds the fast feed round it.
    expect(done.moves!.some(m => m.role === 'fast_traverse' && (m.type === 'arc_cw' || m.type === 'arc_ccw')), 'air links are true arcs').toBe(true)
    const moves = expand(done.moves!)
    const feedMm = moves.reduce((sum, b, i) => i > 0 && b.type !== 'rapid' ? sum + span(moves[i - 1], b) : sum, 0)
    const cutFeedMoves = moves.map((m, i) => i > 0 && m.type !== 'rapid' && m.role !== 'fast_traverse' ? m : { ...m, type: 'rapid' as const })
    // Before item (a): 438 mm ran in open air past the edge at the cutting feed.
    expect(openAirFeedMm(cutFeedMoves), 'cutting-feed length in open air past the stock edge, mm').toBeLessThan(100)
    expect(feedMm).toBeGreaterThan(100)
    expect(sidewaysRapidsBelowTop(moves).length, 'sideways G0 below the stock top').toBe(0)
    const links = airLinks(moves)
    expect(links.length).toBeGreaterThan(0)
    expect(links.reduce((sum, l) => sum + span(l.from, l.to), 0), 'air followed as fast links, mm').toBeGreaterThan(250)
    for (const { from, to } of links) {
      // L3, checked here without the linker: the cutter radius + 1 mm from the jaw as loaded
      // (the jaw's back edge is the only wall it can meet).
      expect(Math.min(from.y, to.y) - TOOL_RADIUS, `air link to (${to.x.toFixed(1)}, ${to.y.toFixed(1)}) gap to the jaw`).toBeGreaterThanOrEqual(STOCK.max.y + 1 - 1e-6)
      expect(to.feed, 'air link feed is the fast traverse feed').toBe(FAST)
      expect(to.z, 'an air link stays at the ring height').toBe(from.z)
    }
    // No corner at either end: an air link is the ring's own next move, so the heading
    // change into and out of every link is the ring's own (under 5 degrees between chords).
    const heading = (a: ToolpathMove, b: ToolpathMove) => Math.atan2(b.y - a.y, b.x - a.x)
    for (let i = 2; i < moves.length; i++) {
      const a = moves[i - 2], b = moves[i - 1], c = moves[i]
      const ring = (m: ToolpathMove) => m.type !== 'rapid' && (m.role === 'cut' || m.role === 'fast_traverse')
      if (!ring(b) || !ring(c) || (b.role === 'fast_traverse') === (c.role === 'fast_traverse') || a.z !== c.z) continue
      if (span(a, b) < 1e-9 || span(b, c) < 1e-9) continue
      let turn = Math.abs(heading(b, c) - heading(a, b)); if (turn > Math.PI) turn = 2 * Math.PI - turn
      expect(turn * 180 / Math.PI, `corner at (${b.x.toFixed(2)}, ${b.y.toFixed(2)})`).toBeLessThanOrEqual(5)
    }
    // Cutting moves keep the cutting feed.
    expect(moves.filter(m => m.role === 'cut').every(m => (m.feed ?? CUT) <= CUT)).toBe(true)
    // The cut is the same cut: the jaw as the cutting moves alone leave it, column for column,
    // against every fed move removing material (the air links remove nothing).
    expect(Array.from(jawAfter(cutFeedMoves))).toEqual(Array.from(jawAfter(moves)))
  })

  it('with a pin in the open air inside the pocket, no link passes within the cutter radius plus allowance of it', async () => {
    const done = await post(request([box(PIN)]))
    expect(done.type, done.error ?? done.message).toBe('TOOLPATH_COMPLETE')
    const moves = expand(done.moves!)
    const hits: string[] = []
    // The level change still links round the pin with the planner's own proved hop; it is checked too.
    for (const { from, to } of [...airLinks(moves), ...sidewaysRapidsBelowTop(moves)].filter(c => Math.min(c.from.z, c.to.z) < PIN.maxZ)) {
      const steps = Math.max(1, Math.ceil(span(from, to) / 0.05))
      for (let k = 0; k <= steps; k++) {
        const x = from.x + (to.x - from.x) * k / steps, y = from.y + (to.y - from.y) * k / steps
        const gap = Math.hypot(Math.max(PIN.minX - x, 0, x - PIN.maxX), Math.max(PIN.minY - y, 0, y - PIN.maxY))
        if (gap < TOOL_RADIUS + ALLOWANCE - 1e-6) { hits.push(`link (${from.x.toFixed(1)}, ${from.y.toFixed(1)}) -> (${to.x.toFixed(1)}, ${to.y.toFixed(1)}) is ${gap.toFixed(2)} mm from the pin`); break }
      }
    }
    expect(hits).toEqual([])
  })

  // The owner 2026-11-18 17:52Z on the soft jaws picture: "Why are some straight lines and some sweeping
  // lead-out/lead-in between rings. That does not make sense to me." Architect ruling the same hour:
  // every ring-to-ring step in Pocket is the same smooth tangent lead from the shared bridge
  // (cuttingTransitionSync); where the bridge refuses, the fallback is counted and named.
  it('every ring-to-ring step is the shared tangent lead: no straight step line, no corner where a step leaves or joins a ring', async () => {
    const steps: Array<{ bridged: boolean; refusal?: string; air?: boolean }> = []
    const { pocketRingStepProbe } = await import('../../kernel/linking/pocketLinker')
    pocketRingStepProbe.on = outcome => steps.push(outcome)
    let done: Done
    try { done = await post(request([])) } finally { pocketRingStepProbe.on = undefined }
    expect(done.type, done.error ?? done.message).toBe('TOOLPATH_COMPLETE')
    expect(steps.filter(s => s.bridged).length, 'ring steps bridged').toBeGreaterThan(5)
    expect(steps.filter(s => !s.bridged).map(s => s.refusal), 'ring steps the bridge refused, by name').toEqual([])
    const moves = expand(done.moves!)
    const entry = (m: ToolpathMove) => m.role === 'plunge' || m.role === 'helix' || m.role === 'ramp'
    // No straight step line: below the stock top, a fed move that is not a ring cut or an entry is
    // a piece of a curve (the ring's 1 degree chords are under 0.6 mm at these radii).
    const straight = moves.flatMap((b, i) => i > 0 && b.type !== 'rapid' && b.role !== 'cut' && !entry(b) && b.z === moves[i - 1].z &&
      b.z < STOCK.max.z && span(moves[i - 1], b) > 1 ? [`${b.role} ${span(moves[i - 1], b).toFixed(1)} mm to (${b.x.toFixed(1)}, ${b.y.toFixed(1)})`] : [])
    expect(straight, 'straight step lines between rings').toEqual([])
    // No corner: wherever a level fed move meets the next and either is not a ring cut.
    const heading = (a: ToolpathMove, b: ToolpathMove) => Math.atan2(b.y - a.y, b.x - a.x)
    const corners: string[] = []
    for (let i = 2; i < moves.length; i++) {
      const a = moves[i - 2], b = moves[i - 1], c = moves[i]
      if (b.type === 'rapid' || c.type === 'rapid' || entry(b) || entry(c) || a.z !== b.z || b.z !== c.z || (b.role === 'cut' && c.role === 'cut')) continue
      if (span(a, b) < 1e-6 || span(b, c) < 1e-6) continue
      let turn = Math.abs(heading(b, c) - heading(a, b)); if (turn > Math.PI) turn = 2 * Math.PI - turn
      if (turn * 180 / Math.PI > 5) corners.push(`${(turn * 180 / Math.PI).toFixed(0)} deg at (${b.x.toFixed(2)}, ${b.y.toFixed(2)}) ${b.role} then ${c.role}`)
    }
    expect(corners, 'corners where a step leaves or joins a ring').toEqual([])
    // A step that cuts is a true arc at the cutting feed, never above it; a step in air runs at the fast traverse feed.
    const cutSteps = done.moves!.filter(m => m.role === 'stepover')
    for (const m of cutSteps) { expect(m.feed).toBeLessThanOrEqual(CUT); expect(m.type === 'arc_cw' || m.type === 'arc_ccw', 'a cutting step is an arc').toBe(true) }
  })

  // Architect 2026-11-18 22:06Z: never two styles in one operation. Step lead-in "None" is the
  // operator's own choice of a straight step (the default is Arc), so no step of that operation
  // is bridged; with Arc every ring-to-ring step is, and only the step off the helix may stay.
  it('a square pocket: Step lead-in None keeps every step straight, Arc bridges every ring-to-ring step', async () => {
    const { pocketRingStepProbe } = await import('../../kernel/linking/pocketLinker')
    const run = async (lead: 'arc' | 'none') => {
      const steps: Array<{ bridged: boolean; refusal?: string; detail?: string }> = []
      const r = request([])
      r.payload.stockBlock = { min: { x: 0, y: 0, z: 0 }, max: { x: 80, y: 60, z: 16 } }
      r.payload.loops = [{ id: 'circle', closed: true, type: 'contour', points: [{ x: 10, y: 10 }, { x: 70, y: 10 }, { x: 70, y: 50 }, { x: 10, y: 50 }] }]
      r.payload.params.stepoverLeadIn = lead
      pocketRingStepProbe.on = outcome => steps.push(outcome)
      try { const done = await post(r); expect(done.type, done.error ?? done.message).toBe('TOOLPATH_COMPLETE'); return { steps, moves: done.moves! } } finally { pocketRingStepProbe.on = undefined }
    }
    const none = await run('none')
    expect(none.steps.filter(s => s.bridged).length, 'steps bridged with Step lead-in None').toBe(0)
    expect(none.moves.some(m => m.role === 'stepover' && m.type !== 'feed'), 'arc steps with Step lead-in None').toBe(false)
    const arc = await run('arc')
    expect(arc.steps.filter(s => s.bridged).length).toBeGreaterThan(10)
    // C10a / P4-90 review 7124414305: the shared asymmetric candidates also
    // prove these two level departures from the helix. Keep every stock and
    // travel assertion above; the old outside-cut refusal pin is stale.
    expect(arc.steps.filter(s => !s.bridged), 'every advance proves its shared curve').toEqual([])
  }, 120000)
})
