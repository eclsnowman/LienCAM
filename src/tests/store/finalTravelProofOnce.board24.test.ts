// @vitest-environment node
//
// Board #24 step 1 (one field, one proof). The store's final travel proof proves the FINAL finish path once,
// after every change made to it, with one context at every store site:
// - no change after the op's own linker (no dropped run, no feed made a rapid, no reach trim) AND that linker
//   was handed this very field: the op's proof of that path stands, and no second proof can disagree with it
//   (#1418, #1423 were such disagreements);
// - fail closed: no field handed to the op linker, a different field, or passes that threw: proved here;
// - any change: the whole final path goes through the shared proof once;
// - the context always carries the finished part (it used to for Steep and Shallow and Waterline only).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Operation, Tool, ToolpathMove } from '../../types'
import type { StockState } from '../../lib/cam/stockState'
import type { RasterLinkContext } from '../../lib/cam/operationManifest'
import { typedMock } from '../support/typedMock'

const calls = { proof: 0, rapided: 0, throws: false }
vi.mock('../../lib/cam/operationManifest', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/cam/operationManifest')>()
  return typedMock<typeof actual>({ ...actual, linkFaceMoves: (moves) => { calls.proof++; return [...moves, { type: 'rapid', role: 'rapid', x: 0, y: 0, z: 99 }] } })
})
vi.mock('../../cam3d/integration/airFeedOverRemovedStock', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../cam3d/integration/airFeedOverRemovedStock')>()
  return typedMock<typeof actual>({
    ...actual,
    dropFinishRunsEarlierSweepsReached: ({ moves }) => {
      if (calls.throws) throw new Error('earlier-stock pass failed')
      return { moves: [...moves], candidates: 0, dropped: 0 }
    },
    rapidAirFeedsOverRemovedStock: ({ moves }) => {
      const out = [...moves]
      if (calls.rapided > 0) out[2] = { type: 'rapid', role: 'rapid', x: out[2].x, y: out[2].y, z: out[2].z }
      return { moves: out, candidates: 1, rapided: calls.rapided }
    },
  })
})

const { finalTravelProofContext, lowerFinishLinksAfterEarlierOperations } = await import('../../store/finishLinks')

const feed = (x: number, z: number): ToolpathMove => ({ type: 'feed', role: 'cut', x, y: 0, z })
const moves: ToolpathMove[] = [{ type: 'rapid', role: 'rapid', x: 0, y: 0, z: 10 }, feed(0, 0), feed(5, 0), feed(10, 0)]
const remaining = { bounds: { minX: -1, minY: -1, minZ: -5, maxX: 11, maxY: 1, maxZ: 1 } } as unknown as StockState
const tool = { id: 't', name: 'ball 6', type: 'ball_end_mill', diameter: 6, fluteLength: 20 } as unknown as Tool
const op = { id: 'op', type: 'parallel_3d', params: { direction: 'zigzag', tolerance: 0.05 } } as unknown as Operation
const run = (reachTrimmed?: boolean, linkedField: StockState | null = remaining) => lowerFinishLinksAfterEarlierOperations({
  op, tool, moves, remaining, clearanceZ: 15, workholding: [], operationLabel: 'Parallel 3D', reachTrimmed, opLinkedAgainst: linkedField ?? undefined,
  travelProof: { context: {} as RasterLinkContext, retractZ: 12, reach: {} as never },
})

describe('final travel proof: once, on the final path (board #24 step 1)', () => {
  beforeEach(() => { calls.proof = 0; calls.rapided = 0; calls.throws = false })

  it('an op path nothing changed keeps the op linker\'s proof: no second proof', () => {
    const out = run()
    expect(calls.proof).toBe(0)
    expect(out.moves).toEqual(moves)
    expect(out.dependsOnEarlierOperations).toBe(false)
  })

  it('a feed made a rapid over removed stock: the final path is proved once', () => {
    calls.rapided = 1
    const out = run()
    expect(calls.proof).toBe(1)
    expect(out.moves.at(-1)?.z).toBe(99)
    expect(out.moves[2].type).toBe('rapid')
  })

  it('a reach-trimmed path is proved once even when the passes here change nothing', () => {
    run(true)
    expect(calls.proof).toBe(1)
  })

  // Fable review (fail closed): the skip needs the op's linker to have proved against THIS field.
  it('fail closed: an op linker not handed a field (no link context) leaves the proof to run', () => {
    run(false, null)
    expect(calls.proof).toBe(1)
  })

  it('fail closed: an op linker handed a different field (an equal copy is not this field) leaves the proof to run', () => {
    run(false, { ...remaining })
    expect(calls.proof).toBe(1)
  })

  it('fail closed: earlier-stock passes that throw leave the proof to run on the unchanged path', () => {
    calls.throws = true
    const out = run()
    expect(calls.proof).toBe(1)
    expect(out.moves.at(-1)?.z).toBe(99)
  })

  it('one context at every store site: the finished part is always handed to the proof', () => {
    const part = { positions: new Float32Array(9), indices: new Uint32Array([0, 1, 2]) }
    const context = { proofResolutionMm: 0.05 } as RasterLinkContext
    expect(finalTravelProofContext(context, part)).toEqual({ proofResolutionMm: 0.05, finishedPart: part })
    expect(context).not.toHaveProperty('finishedPart')
  })
})
