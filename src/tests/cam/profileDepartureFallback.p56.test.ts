import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import type { PocketWorkerPayload } from '../../lib/cam/types'
import type { ToolpathMove } from '../../types'
import { createClearSpaceStockEnvelope, checkClearSpaceCandidateSweep } from '../../lib/cam/holderClearance'
import { finalProfileDeparture } from '../../lib/cam/profileEntry'

// Ruling 7153615810 / #2274 split review: failure to certify the optional
// departure must preserve the existing ending, with no added console notice.
it('retains the guarded ending when fixtures block the final planar quarter', () => {
  const { payload } = JSON.parse(readFileSync('src/tests/fixtures/P5-6/pocket-request.json', 'utf8')) as { payload: PocketWorkerPayload }
  const tool = { ...payload.tool, diameter: .8, shankDiameter: .8, fluteLength: 1, overallLength: 2,
    holderId: undefined, lengthBelowHolder: undefined }
  const input = {
    tool,
    stock: createClearSpaceStockEnvelope({ minX: 10, minY: 10, minZ: -1, maxX: 11, maxY: 11, maxZ: 1 }, .1, 1000),
    workholding: [-1, 1].map(sign => ({ originX: .5, originY: sign > 0 ? .1 : -.2, cell: .1, nx: 1, ny: 1,
      spanStart: new Uint32Array([0, 2]), spanZ: new Float64Array([0, 1]) })),
    evidence: { stock: 'retained-envelope' as const, frame: 'world' as const, workholding: 'complete' as const },
  }
  const moves: ToolpathMove[] = [
    { type: 'feed', role: 'cut', x: -1, y: 0, z: 0, feed: 100 },
    { type: 'feed', role: 'cut', x: 0, y: 0, z: 0, feed: 100 },
    { type: 'rapid', role: 'retract', x: 0, y: 0, z: 2 },
    { type: 'rapid', role: 'retract', x: 0, y: 0, z: 3 },
  ]
  expect(checkClearSpaceCandidateSweep({ ...input, from: moves[1], to: moves[3] }).status).toBe('clear')
  const before = JSON.stringify(moves)
  expect(finalProfileDeparture(moves, input, 100, true)).toBe(moves)
  expect(JSON.stringify(moves)).toBe(before)
  const contour: ToolpathMove[] = [...moves.slice(0, 2),
    { type: 'feed', role: 'lead_out', x: .2, y: .2, z: 2, feed: 100 },
    { type: 'rapid', role: 'rapid', x: .2, y: .2, z: 3 },
  ]
  expect(checkClearSpaceCandidateSweep({ ...input, from: contour[2], to: contour[3] }).status).toBe('clear')
  expect(finalProfileDeparture(contour, input, 100, false)).toBe(contour)
})
