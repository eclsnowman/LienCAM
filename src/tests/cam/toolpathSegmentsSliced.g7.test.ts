// Speed G7: the viewport drew the tray scallop's 0.9 M moves in one page task (segments per role,
// one owner object per move, then the garbage). Now a large toolpath's buffers are built a slice
// at a time and a move's owner is worked out from the drawn sections when a pick asks. The buffers
// are the same bytes, and each segment's owner is the one the per-move owner list gave.
import { expect, it } from 'vitest'
import {
  buildToolpathRoleSegmentsIndexed, buildToolpathRoleSegmentsSteps, TOOLPATH_SEGMENT_SLICE, type MoveOwner,
} from '../../lib/viewport/toolpathSegments'
import type { ToolpathMove } from '../../types'

const moves: ToolpathMove[] = []
for (let i = 0; i < 2 * TOOLPATH_SEGMENT_SLICE + 777; i++) {
  const row = Math.floor(i / 250)
  moves.push(i % 250 === 0
    ? { type: 'rapid', x: 0, y: row * 0.4, z: 3, role: 'rapid' }
    : { type: 'feed', x: (i % 250) * 0.3, y: row * 0.4, z: -Math.sin(i / 30), feed: 900, role: i % 7 === 0 ? 'link' : 'cut' })
}
// two operations, the second after a synthetic link at index 60 000 (as the viewport joins sections)
const split = 60_000
const ownerList: (MoveOwner | null)[] = moves.map((_, i) => i < split ? { operationId: 'a', indexInOp: i, moveCount: split }
  : i === split ? null : { operationId: 'b', indexInOp: i - split - 1, moveCount: moves.length - split - 1 })
const lookup = (raw: number): MoveOwner | null => ownerList[raw]

it('sliced buffers equal the one-go buffers byte for byte; looked-up owners equal the listed ones', () => {
  const whole = buildToolpathRoleSegmentsIndexed(moves, ownerList)
  const steps = buildToolpathRoleSegmentsSteps(moves, lookup)
  let pauses = 0
  let step = steps.next()
  while (!step.done) { pauses++; step = steps.next() }
  expect(pauses).toBe(Math.floor((moves.length - 1) / TOOLPATH_SEGMENT_SLICE))
  const sliced = step.value
  expect([...sliced.keys()]).toEqual([...whole.keys()])
  for (const [role, data] of whole) {
    const other = sliced.get(role)!
    expect(Buffer.from(other.positions.buffer).equals(Buffer.from(data.positions.buffer)), role).toBe(true)
    expect(Buffer.from(other.segRawIndex.buffer).equals(Buffer.from(data.segRawIndex.buffer)), role).toBe(true)
    expect(other.segOwners.length).toBe(data.segOwners.length)
    expect([...other.segOwners]).toEqual(data.segOwners)
    expect(other.segOwners[data.segOwners.length - 1]).toEqual(data.segOwners[data.segOwners.length - 1])
  }
})
