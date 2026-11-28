// @vitest-environment node
//
// Architect 11-18 (benchmark full, STEP twin move 1272): a finish link's rapid hopped over the
// 0.3 mm rough skin on the boss top at 0.006 mm. A rapid that close to stock is not a proved
// clearance: every rapid of a finish keeps the link gap (spec L3's floor hop) over the standing
// stock, or it is fed. Spec L3, ST3, S1.
import { describe, expect, it } from 'vitest'
import { linkRuntime } from '../../lib/cam/operationManifest'
import { createStockState } from '../../lib/cam/stockState'
import { buildLinkedPath, type ConnectorSampler, type LinkPolicy, type PathBuildHeights } from '../../kernel/linking/finishLinker3d'
import type { IrMove } from '../../kernel/linking/ir'

const BALL = { kind: 'ball' as const, diameter: 3 }
const MOTION = { rapidRate: 8000, feedRate: 800, plungeRate: 300 }
const BOX = { minX: 0, minY: 0, minZ: 0, maxX: 70, maxY: 30, maxZ: 20.3 }
const HEIGHTS: PathBuildHeights = { clearanceZ: 37, retractZ: 29, feedZ: 28, materialTopZ: 20.3 }

/** The twin's shape: a boss top at Z 20 (x 52..60) under the rough's 0.3 mm skin, the floor at Z 0
 *  cleared around it. Rows along X at Y 8 and Y 9 come off the boss down its side; the second row
 *  starts at the far side of the boss. */
function boss(): { passes: Float64Array[]; policy: LinkPolicy; surface: ConnectorSampler } {
  const remaining = createStockState(BOX, 0.1)
  const top = (x: number) => (x >= 52 && x <= 60 ? 20.3 : 0)
  for (let j = 0; j < remaining.ny; j++) for (let i = 0; i < remaining.nx; i++) remaining.topZ[j * remaining.nx + i] = top(BOX.minX + (i + 0.5) * 0.1)
  const surfaceZ = (x: number) => (x >= 50.5 && x <= 61.5 ? (x >= 52 && x <= 60 ? 20 : 20 - Math.min(20, 8 * Math.abs(x < 56 ? 52 - x : x - 60))) : 0)
  const row = (y: number, from: number, to: number) => {
    const out: number[] = []
    for (let k = 0; k <= 40; k++) { const x = from + (to - from) * k / 40; out.push(x, y, surfaceZ(x)) }
    return Float64Array.from(out)
  }
  const passes = [row(8, 61, 50.2), row(9, 60, 50.2)]
  const policy = { stepover: 1, cutterContactRadiusMm: 1.5, cutter: BALL, rampAngleDeg: 10, zigzag: false,
    linking: { remaining, stockBounds: BOX, motion: MOTION } as never } as LinkPolicy
  const surface: ConnectorSampler = xy => Promise.resolve(Float64Array.from({ length: xy.length / 2 }, (_, k) => surfaceZ(xy[2 * k])))
  return { passes, policy, surface }
}

describe('a finish rapid keeps the link gap over standing stock, or is fed (Architect 11-18)', () => {
  it('no rapid passes over the skin closer than the floor hop', async () => {
    const { passes, policy, surface } = boss()
    const moves = await buildLinkedPath(passes, HEIGHTS, policy, surface)
    const hop = linkRuntime().floorHop(MOTION)
    const close: string[] = []
    for (let k = 1; k < moves.length; k++) {
      const a = moves[k - 1], b: IrMove = moves[k]
      if (b.t !== 'rapid' || (a.x === b.x && a.y === b.y && b.z >= a.z)) continue
      // Over the boss's skin (Z 20.3) anywhere along the move, the rapid stays at least `hop` above it.
      const overBoss = Math.max(a.x, b.x) >= 52 - 1.5 && Math.min(a.x, b.x) <= 60 + 1.5
      if (overBoss && Math.min(a.z, b.z) < 20.3 + hop - 1e-6) close.push(`#${k} ${a.x},${a.y},${a.z} -> ${b.x},${b.y},${b.z}`)
    }
    expect(close, `hop ${hop}`).toEqual([])
  })
})
