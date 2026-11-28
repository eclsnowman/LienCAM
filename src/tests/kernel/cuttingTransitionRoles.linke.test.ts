// @vitest-environment node
//
// Architect 11-18 check before READY: the bridge's lead_out / lead_in moves are CUTTING moves
// everywhere downstream (owner 11-13: a link that cuts is a cut, at cut feed). Stock replay
// (the linker's own and the simulation's), the acceptance oracle's replay and load, and the
// post all read them; the post writes the feed the bridge set, not the operation's lead feed.
import { describe, expect, it } from 'vitest'
import { linkRuntime } from '../../lib/cam/operationManifest'
import { createStockState } from '../../lib/cam/stockState'
import { cuttingTransitionSync } from '../../kernel/linking/cuttingTransition'
import { irToToolpathMoves } from '../../cam3d/ir/toToolpathMoves'
import { effectiveMoveRole, isStockCuttingRole } from '../../lib/cam/stockCuttingRoles'
import { isReplayTravel } from '../../lib/analysis/toolpathReplay'
import { emitProgram } from '../../lib/post/emit'
import { UCCNC_CONFIG } from '../../lib/post/dialects/uccnc'
import { resolveFeedrates } from '../../lib/cam/feedrates'
import { resolveSpindle, resolveCoolant } from '../../lib/post/resolve'
import { makeMachine, makeOp, makeTool, makeWcs } from '../post/helpers'
import { ZDexelField, removeSweep } from '../../cam3d/stock'

const BOX = { minX: 0, minY: 0, minZ: 0, maxX: 40, maxY: 40, maxZ: 10 }
const BALL = { kind: 'ball' as const, diameter: 6 }
const CUT_FEED = 1234

function bridge() {
  const remaining = createStockState(BOX, 0.1)
  remaining.topZ.fill(2.3)
  const stock = linkRuntime().stock({ remaining }, BALL)!
  const result = cuttingTransitionSync({
    from: { x: 20, y: 10, z: 2, heading: { x: 0, y: 1 } }, to: { x: 19, y: 15, z: 2, heading: { x: 0, y: 1 } },
    cutter: BALL, stock, cutFeed: CUT_FEED, rampAngleDeg: 10, engagementLimitMm: 1,
  })
  if (!result.ok) throw new Error(result.detail)
  return result.moves
}

/** The operation's lead feeds deliberately differ from the cutting feed. */
const FEEDS = { feedRate: 900, plungeRate: 300, rampRate: 400, leadInRate: 500, leadOutRate: 600, finishRate: 700 }

describe('the bridge is cutting motion downstream (owner 11-13; Architect 11-18)', () => {
  it('toolpath moves keep the bridge feed and read as stock-cutting, never as travel', () => {
    const ir = bridge()
    const moves = irToToolpathMoves({ moves: [{ t: 'rapid', x: 20, y: 10, z: 2, role: 'rapid' }, ...ir], meta: { strategyId: 't', cutterId: 't' } }, FEEDS as never).slice(1)
    expect(new Set(moves.map(m => m.role))).toEqual(new Set(['lead_out', 'lead_in']))
    for (const m of moves) {
      expect(m.feed, 'the bridge feed, not the lead feed').toBe(CUT_FEED)
      expect(isStockCuttingRole(effectiveMoveRole(m)), 'stock replay and simulation remove it').toBe(true)
      expect(isReplayTravel(m), 'the oracle grades it as a cut (load), not travel').toBe(false)
    }
    expect(ir.every(m => linkRuntime().isCutting(m.role!)), 'the linker replays it into its proof stock').toBe(true)
  })

  it('removes what it sweeps when replayed like a cut', () => {
    const ir = bridge()
    const field = ZDexelField.fromBox({ ...BOX, maxZ: 2.3 }, 0.1)
    let at = { x: 20, y: 10, z: 2 }
    for (const m of ir) {
      if (isStockCuttingRole(m.role as never)) removeSweep(field, { x0: at.x, y0: at.y, z0: at.z, x1: m.x, y1: m.y, z1: m.z }, BALL)
      at = m
    }
    const mid = ir[Math.floor(ir.length / 2)]
    const i = Math.floor((mid.x - BOX.minX) / 0.1), j = Math.floor((mid.y - BOX.minY) / 0.1)
    expect(field.top[field.colIndex(i, j)], 'the stock under the bridge is cut to its height').toBeLessThan(2.3 - 0.2)
  })

  it('the post writes the bridge feed on its G1/G2/G3 lines', () => {
    const ir = bridge()
    const moves = irToToolpathMoves({ moves: [{ t: 'rapid', x: 20, y: 10, z: 2, role: 'rapid' }, ...ir], meta: { strategyId: 't', cutterId: 't' } }, FEEDS as never)
    const tool = makeTool({ id: 't1', toolNumber: 1 }), machine = makeMachine()
    const op = makeOp({ id: 'op1', name: 'Bridge', toolId: 't1', toolpathMoves: moves })
    const { lines } = emitProgram({ machine, setup: { wcs: makeWcs(), operations: [{
      op, tool, feeds: resolveFeedrates(tool, op.feedrateOverride, machine.rapidRate),
      spindle: resolveSpindle(op, tool, machine), coolant: resolveCoolant(tool, machine), moves,
    }] } }, UCCNC_CONFIG)
    const motion = lines.filter(l => /^(N\d+ )?G0?[123]\b/.test(l) || /^(N\d+ )?[XYZIJ]/.test(l))
    const feeds = lines.join('\n').match(/F(\d+(\.\d+)?)/g) ?? []
    expect(motion.length).toBeGreaterThan(5)
    expect(feeds.length).toBeGreaterThan(0)
    expect(feeds.every(f => Number(f.slice(1)) === CUT_FEED), `feeds posted: ${[...new Set(feeds)].join(' ')}`).toBe(true)
    expect(lines.some(l => /G[23]\b/.test(l)), 'true arcs reach the program').toBe(true)
  })
})
