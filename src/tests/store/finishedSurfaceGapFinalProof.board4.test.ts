// @vitest-environment node
//
// Board #4 (knob Waterline seams, spec S2/L6). The store's final travel proof re-proves every finish
// link. Waterline's own candidate proof leaves the finished solid out of a flight's side gap; the
// final proof did not, so each level seam's short fed step (a few tenths of a mm off the wall just
// cut) was held to the standing-stock gap from that wall and raised: knob Waterline 16 lifts, 15 of
// them seams, with the cutter and the stock clear. Parallel and Steep and Shallow keep owner T5
// (One way output kept; only zigzag renewed; One way is 'climb' or 'conventional').
import { describe, expect, it } from 'vitest'
import { finishedSurfaceGapInFinalProof } from '../../store/finishLinks'

describe('final travel proof: finished-surface gap rule per finish family (board #4, S2/L6, T5)', () => {
  it('Waterline uses the finished-surface gap rule, whatever its direction', () => {
    expect(finishedSurfaceGapInFinalProof({ type: 'waterline_3d', params: {} } as never)).toBe(true)
    expect(finishedSurfaceGapInFinalProof({ type: 'waterline_3d', params: { direction: 'climb' } } as never)).toBe(true)
  })
  it('Parallel and Steep and Shallow: zigzag only (owner T5)', () => {
    for (const type of ['parallel_3d', 'steep_shallow_3d']) {
      expect(finishedSurfaceGapInFinalProof({ type, params: {} } as never)).toBe(true)
      expect(finishedSurfaceGapInFinalProof({ type, params: { direction: 'zigzag' } } as never)).toBe(true)
      expect(finishedSurfaceGapInFinalProof({ type, params: { direction: 'climb' } } as never)).toBe(false)
    }
  })
  it('other families are unchanged', () => {
    for (const type of ['scallop_3d', 'pencil_3d', 'adaptive_3d', 'pocket_2d'])
      expect(finishedSurfaceGapInFinalProof({ type, params: {} } as never)).toBe(false)
  })
})
