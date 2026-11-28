import { expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { prepareProfileClearSpace } from '../../lib/cam/holderClearanceGate'
import type { PocketWorkerPayload } from '../../lib/cam/types'

it('does not cull an unreadable independent part before validating its boundary', () => {
  const { payload } = JSON.parse(readFileSync('src/tests/fixtures/P5-6/pocket-request.json', 'utf8')) as { payload: PocketWorkerPayload }
  const positions = new Float32Array([100,100,0,101,100,0,101,101,0,100,101,0,100,100,1,101,100,1,101,101,1,100,101,1])
  const indices = new Uint32Array([0,2,1,0,3,2,4,5,6,4,6,7,0,1,5,0,5,4,1,2,6,1,6,5,2,3,7,2,7,6,3,0,4,3,4,7])
  indices[0] = 8 // This body's local vertex range ends at seven.
  const prepared = prepareProfileClearSpace({ ...payload, entryPart: { positions, indices } }, true,
    { minX: -1, minY: -1, maxX: 1, maxY: 1 })
  expect(prepared.input).toBeUndefined()
  expect(prepared.reason).toContain('independent part mesh')
})
