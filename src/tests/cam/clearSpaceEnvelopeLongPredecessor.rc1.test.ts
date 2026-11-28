// rc1 (G5 step 5 retake): Contour stalled 180 s in the packaged app after a long Adaptive. The
// profile-entry proof replays every earlier operation into the clear-space envelope
// (createClearSpaceStockEnvelope), and each short move re-measured its whole cutter disc, cells an
// earlier move had already lowered included: the journey's 98,554-move Adaptive took 349 s there
// in node (16 s with the exact skip). No wall-clock limit here (noWallClockLimits.wo2745): this pins
// the envelope an adaptive-like predecessor builds, so the speed-up never changes what material the
// proof sees.
import { describe, expect, it } from 'vitest'
import { createClearSpaceStockEnvelope, type ClearSpacePredecessor } from '../../lib/cam/holderClearance'
import type { Tool, ToolpathMove } from '../../types'

const tool = {
  id: 'em6', name: '6 mm end mill', type: 'flat_end_mill', diameter: 6, shankDiameter: 6, fluteLength: 32,
  overallLength: 75, numberOfFlutes: 2, material: 'carbide', coating: 'none', notes: '',
} as unknown as Tool

/** An adaptive-like clearing: small trochoidal loops (0.3 mm chords) marching across a 100 x 60
 *  block at three depths. */
function trochoidal(count: number): ToolpathMove[] {
  const moves: ToolpathMove[] = [{ type: 'rapid', x: 5, y: 5, z: 5 }]
  for (let k = 0; moves.length < count; k++) {
    const z = -2 - 2 * Math.floor(k / 60000)
    const t = (k % 60000) * 0.05
    const cx = 5 + ((t * 0.4) % 90), cy = 5 + 4 * Math.floor((t * 0.4) / 90) % 50
    moves.push({ type: 'feed', role: 'cut', x: cx + 2 * Math.cos(t * 3), y: cy + 2 * Math.sin(t * 3), z, feed: 1000 } as ToolpathMove)
  }
  return moves
}

const bounds = { minX: 0, minY: 0, minZ: -20, maxX: 100, maxY: 60, maxZ: 0 }
const predecessor = (moves: ToolpathMove[]): ClearSpacePredecessor =>
  ({ tool, cutter: { kind: 'flat', diameter: 6 }, liftMm: 0, moves })
const checksum = (topZ: Float64Array) => { let s = 0; for (let i = 0; i < topZ.length; i++) s += topZ[i] * ((i % 97) + 1); return s }

describe('clear-space envelope with a long earlier operation', () => {
  it('builds the same envelope from an adaptive-like predecessor', () => {
    const envelope = createClearSpaceStockEnvelope(bounds, 0.1, 1_500_000, [predecessor(trochoidal(3000))])
    // Recorded on main before the speed-up.
    expect(checksum(envelope.topZ)).toBeCloseTo(CHECKSUM_3000, 6)
  }, 600_000)
})

const CHECKSUM_3000 = -6424072.553857088
