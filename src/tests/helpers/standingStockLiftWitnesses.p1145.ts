import type { Box3 } from '../../cam3d/stock'
import { maxTraverseIntrusion, removeSweep, ZDexelField } from '../../cam3d/stock'
import { replaySagittaFor, toolpathMovesToLinearSweeps } from '../../cam3d/rough/replayStock'
import { isLoadTravel } from '../../kernel/proof/loadSteps'
import { pointInPolygon } from '../../lib/cam/geometry'
import type { Loop2D, Tool, ToolpathMove } from '../../types'
import { stockCheckCutters } from './toolpathPostCheck'

/** Independent prefix replay for P1-145. A witness challenges a straight
 * floor-hop alternative, not the planner's label or a hypothetical detour.
 * Retained walls/allowance cannot justify the extra standing-stock gap. */
export function standingStockLiftWitnesses(input: {
  moves: readonly ToolpathMove[]
  tool: Tool
  bounds: Box3
  loops: Loop2D[]
  wallAllowanceMm: number
  prior: { moves: readonly ToolpathMove[]; tool: Tool }[]
}) {
  const field = ZDexelField.fromBox(input.bounds, 0.05)
  const sagitta = replaySagittaFor(field)
  const replay = (moves: readonly ToolpathMove[], tool: Tool) => {
    const removal = stockCheckCutters(tool).removal
    if (!removal) return
    for (const sweep of toolpathMovesToLinearSweeps(moves, sagitta)) {
      removeSweep(field, { ...sweep, z0: sweep.z0 + removal.liftMm, z1: sweep.z1 + removal.liftMm }, removal.cutter)
    }
  }
  for (const prior of input.prior) replay(prior.moves, prior.tool)
  const retained = (x: number, y: number) => {
    if (input.loops.filter(loop => pointInPolygon({ x, y }, loop.points)).length % 2 === 0) return true
    // Distance to the authored wall excludes exactly the saved radial leave;
    // do not treat the unfinished skin inside it as an already finished wall.
    for (const loop of input.loops) for (let i = 0; i < loop.points.length; i++) {
      const a = loop.points[i], b = loop.points[(i + 1) % loop.points.length]
      const dx = b.x - a.x, dy = b.y - a.y, length2 = dx * dx + dy * dy
      const t = length2 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / length2)) : 0
      if (Math.hypot(x - a.x - t * dx, y - a.y - t * dy) < input.wallAllowanceMm) return true
    }
    return false
  }
  const { query } = stockCheckCutters(input.tool)
  // Owner 11-25 / P1-109: the 1 mm target may miss by 0.08 mm.
  // Narrow both queries by the grid uncertainty so only resolved hits count.
  const radialResolution = field.cell * Math.SQRT1_2
  const physical = { ...query.cutter, diameter: query.cutter.diameter - 2 * radialResolution }
  const gap = { ...physical, diameter: physical.diameter + 2 * 0.92 }
  const witnesses = []
  let retracts = 0
  for (let i = 1; i < input.moves.length; i++) {
    const from = input.moves[i - 1], move = input.moves[i]
    if (move.type === 'rapid' && move.z > from.z + 1 + 1e-6) {
      retracts++
      let end = i
      while (end + 1 < input.moves.length && isLoadTravel(input.moves[end + 1])) end++
      const to = input.moves[end]
      if (move.liftReason !== 'end-of-op' && from.z === to.z) {
        const lowZ = from.z + 0.3 + query.liftMm
        const sweep = { x0: from.x, y0: from.y, z0: lowZ, x1: to.x, y1: to.y, z1: lowZ }
        const bodyHit = maxTraverseIntrusion(field, sweep, physical)
        const gapHit = maxTraverseIntrusion(field, sweep, gap, retained)
        // Only the NEW class is exempted from P4-14's five-retract budget:
        // physically clear low travel which violates the later stock-gap rule.
        if (bodyHit.intrusionMm <= 0 && gapHit.intrusionMm > 0.05) {
          witnesses.push({ move: i, end, lowZ, from: { x: from.x, y: from.y, z: from.z },
            to: { x: to.x, y: to.y, z: to.z }, bodyIntrusionMm: bodyHit.intrusionMm,
            gapIntrusionMm: gapHit.intrusionMm, stock: { x: gapHit.x, y: gapHit.y, z: gapHit.materialTopZ } })
        }
      }
    }
    // Query before removal: a candidate cannot clear its own evidence.
    replay([from, move], input.tool)
  }
  return { retracts, gapBlocked: witnesses.length, otherRetracts: retracts - witnesses.length, witnesses }
}
