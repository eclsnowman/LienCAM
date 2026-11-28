import type { IrMove, ToolpathIR } from '../../cam3d/ir/types'
import { irFingerprint } from '../../cam3d/ir/types'

/** Pin both ends of every CUT segment; link/entry routing can change independently. */
export function rasterCutGeometry(program: ToolpathIR): string {
  const moves: IrMove[] = []
  for (let i = 1; i < program.moves.length; i++) {
    const move = program.moves[i]
    if (move.role !== 'cut') continue
    const from = program.moves[i - 1]
    moves.push({t:'rapid',role:'rapid',x:from.x,y:from.y,z:from.z}, move)
  }
  return irFingerprint({moves,meta:{strategyId:'cut-geometry',cutterId:'cut-geometry'}})
}
