// @vitest-environment node
//
// #1410 (Architect 11-19, board #25): Steep and Shallow with Scallop rings hands its Waterline half
// the stock the rings leave, and the Waterline half cuts only the passes that meet it. A pass along
// wall the rings already finished removes no wall rest, so it is not cut.
import { describe, expect, it } from 'vitest'
import '../../lib/cam/operationManifest'
import { createStockState } from '../../lib/cam/stockState'
import { passesThatCutRest } from '../../cam3d/strategies/waterline/wallRest'
import type { WaterlinePass } from '../../cam3d/strategies/waterline/loops'

const C = { x: 40, y: 40 }, BALL = { kind: 'ball' as const, diameter: 6 }
const R0 = 10, LEVEL = 10, TOP = 20, SKIN = 0.4
const BOX = { minX: 0, minY: 0, minZ: 0, maxX: 80, maxY: 80, maxZ: TOP }
const MOTION = { rapidRate: 8000, feedRate: 800, plungeRate: 300 }

/** A round boss of radius R0, cleared to the floor around it; `restFrom..restTo` degrees of its wall
 *  keep a SKIN of rest standing to the top (the rings did not reach it). */
function linking(restFrom: number, restTo: number) {
  const remaining = createStockState(BOX, 0.1)
  for (let j = 0; j < remaining.ny; j++) for (let i = 0; i < remaining.nx; i++) {
    const x = BOX.minX + (i + 0.5) * 0.1 - C.x, y = BOX.minY + (j + 0.5) * 0.1 - C.y
    const r = Math.hypot(x, y), a = (Math.atan2(y, x) * 180 / Math.PI + 360) % 360
    const rest = r <= R0 + SKIN && a >= restFrom && a <= restTo
    remaining.topZ[j * remaining.nx + i] = r <= R0 || rest ? TOP : 0
  }
  return { remaining, stockBounds: BOX, motion: MOTION }
}
/** An open arc of the level's offset contour (ball centre at R0 + radius) from a0 to a1 degrees. */
function arc(a0: number, a1: number): WaterlinePass {
  const n = 40, xy = new Float64Array(2 * (n + 1)), r = R0 + 3
  for (let k = 0; k <= n; k++) { const a = (a0 + (a1 - a0) * k / n) * Math.PI / 180; xy[2 * k] = C.x + r * Math.cos(a); xy[2 * k + 1] = C.y + r * Math.sin(a) }
  return { xy, z: LEVEL, closed: false, level: 0, materialInside: true, region: 0 }
}

describe('#1410 board #25: Waterline cuts only the wall the Scallop rings leave', () => {
  it('keeps the pass along the rest and drops the pass along the finished wall', () => {
    const rest = arc(0, 80), finished = arc(180, 260)
    const kept = passesThatCutRest([rest, finished], linking(10, 70), BALL, 1.5)
    expect(kept).toEqual([rest])
  })

  it('drops a pass whose rest is no deeper than what the op itself leaves (Fable 11-20)', () => {
    const rest = arc(0, 80)
    expect(passesThatCutRest([rest], linking(10, 70), BALL, 1.5, SKIN / 2)).toEqual([rest])
    expect(passesThatCutRest([rest], linking(10, 70), BALL, 1.5, SKIN + 0.1)).toEqual([])
  })

  it('drops every pass when the rings finished the whole wall', () => {
    expect(passesThatCutRest([arc(0, 80), arc(180, 260)], linking(400, 400), BALL, 1.5)).toEqual([])
  })
})
