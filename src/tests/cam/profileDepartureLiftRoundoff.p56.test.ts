import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import type { ToolpathMove } from '../../types'
import type { PocketWorkerPayload } from '../../lib/cam/types'
import { prepareProfileClearSpace } from '../../lib/cam/holderClearanceGate'
import { finalProfileDeparture, profileDepartureReplayRegion } from '../../lib/cam/profileEntry'

it('recognizes one-ULP endpoint rounding as a vertical lift and proves its replacement', () => {
  const fixture = JSON.parse(readFileSync('src/tests/fixtures/P5-6/inside-plunge-main.json', 'utf8')) as {
    request: { payload: PocketWorkerPayload }; moves: ToolpathMove[]
  }
  const payload = fixture.request.payload, moves = structuredClone(fixture.moves)
  let lift = moves.length
  while (lift > 0 && moves[lift - 1].type === 'rapid') lift--
  const end = moves[lift - 1]
  const view = new DataView(new ArrayBuffer(8))
  view.setFloat64(0, end.x)
  view.setBigUint64(0, view.getBigUint64(0) + (end.x >= 0 ? 1n : -1n))
  const rounded = view.getFloat64(0)
  expect(rounded).not.toBe(end.x)
  for (const move of moves.slice(lift)) move.x = rounded
  const prepared = prepareProfileClearSpace({ ...payload, clearSpacePredecessors: [
    ...(payload.clearSpacePredecessors ?? []),
    { tool: payload.tool, cutter: { kind: 'flat', diameter: payload.tool.diameter }, liftMm: 0, moves },
  ] }, true, profileDepartureReplayRegion(moves, payload))
  expect(prepared.input, prepared.reason).toBeDefined()
  const result = finalProfileDeparture(moves, prepared.input!, 300, true)
  expect(result.slice(0, -3)).toEqual(fixture.moves.slice(0, -2))
  const quarter = result.at(-3)!
  expect(['arc_cw', 'arc_ccw']).toContain(quarter.type)
  expect(quarter.z).toBe(end.z)
  expect(result.slice(-2).map(move => move.z)).toEqual(moves.slice(-2).map(move => move.z))
  expect(result.slice(-2).every(move => move.x === quarter.x && move.y === quarter.y)).toBe(true)
})
