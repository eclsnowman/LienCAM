// @vitest-environment jsdom
// Speed S5 A1 (Architect 11-14): a generated result is sealed on the page before the store takes
// it. The list and every move are frozen, so no code - today's or a later one - can write the
// stored path in place (a write throws), and an operation update carries the sealed list by
// reference instead of structuredClone-copying millions of moves on the page.
import { act, cleanup, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useCamStore } from '../../store'
import * as card from '../../ui2/operation-card'
import { editLiveDraft } from '../../ui2/operation-card/createTarget'
import { resetDocumentHolder } from '../../doc/documentHolder'
import { browserFrame } from '../../ui2/browser/frameState'
import { installFakeIndexedDB } from '../helpers/fakeIndexedDB'
import { makeMachine, makeStock, makeTool, makeWcs } from '../post/helpers'
import type { ImportedGeometry, Setup, ToolpathMove } from '../../types'

const ring = (cx: number, cy: number, d: number) =>
  Array.from({ length: 64 }, (_, i) => ({ x: cx + d / 2 * Math.cos(i * Math.PI / 32), y: cy + d / 2 * Math.sin(i * Math.PI / 32) }))
const hole = (id: string, name: string, cx: number, cy: number, d: number) =>
  ({ id, name, type: 'circle', closed: true, area: Math.PI * (d / 2) ** 2, points: ring(cx, cy, d), circle: { cx, cy, r: d / 2 } })
// The NEMA17 plate's layout: a 22 mm pilot at the centre, two 5.05 mm holes on the 31 mm pattern.
const part = { id: 'plate', name: 'NEMA17 plate.dxf', filename: 'NEMA17 plate.dxf', type: 'curves_2d', format: 'dxf', loaded: true,
  stockId: 'stock', position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
  boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 60, y: 60, z: 0 } },
  loops: [
    hole('pilot', 'Pilot', 30, 30, 22),
    hole('m-a', 'Hole A', 14.5, 14.5, 5.05),
    hole('m-b', 'Hole B', 45.5, 45.5, 5.05),
  ] } as unknown as ImportedGeometry
const state = () => useCamStore.getState()
let idb: ReturnType<typeof installFakeIndexedDB>

beforeEach(() => {
  resetDocumentHolder(); idb = installFakeIndexedDB(); browserFrame.reset(); localStorage.clear()
  state().newProject(); card.cancelOperationCreate()
  const tool = makeTool({ diameter: 6, name: '6 mm flat' })
  const setup = { id: 'setup', name: 'Setup 1', notes: '', stock: makeStock(), wcs: makeWcs({ stockId: 'stock' }), operations: [] } as unknown as Setup
  const stock = { id: 'stock', name: 'Stock', mode: 'explicit', position: { x: 0, y: 0, z: -4 },
    bounds: { min: { x: 0, y: 0, z: -4 }, max: { x: 60, y: 60, z: 0 }, size: { x: 60, y: 60, z: 4 }, center: { x: 30, y: 30, z: -2 } } }
  useCamStore.setState({ toolLibrary: [tool], activeModal: null,
    project: { ...state().project, machine: makeMachine(), geometry: [part], stocks: [stock], setups: [setup], activeSetupId: 'setup' } } as never)
})
afterEach(() => { cleanup(); card.cancelOperationCreate(); idb.restore(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

it('a generated result is sealed: frozen list and moves, writes throw, and an update carries it by reference', async () => {
  await import('../../lib/cam/toolpathWorker')
  const handler = self.onmessage!
  let deliver: ((event: MessageEvent) => void) | null = null
  vi.spyOn(self, 'postMessage').mockImplementation(((data: unknown) => deliver?.({ data } as MessageEvent)) as typeof self.postMessage)
  vi.stubGlobal('Worker', class {
    onmessage: ((event: MessageEvent) => void) | null = null
    postMessage(data: unknown) { deliver = event => this.onmessage?.(event); void handler.call(self, { data } as MessageEvent) }
    terminate() { /* in-process worker */ }
  })
  act(() => {
    card.requestOperationCreate('bore')
    editLiveDraft('params.geometryId', 'plate')
    card.useOperationCreateTarget.setState(card.selectDraftLoops(card.useOperationCreateTarget.getState()!, ['pilot']), true)
  })
  act(() => { expect(card.createFromDraft(card.useOperationCreateTarget.getState()!)).toMatchObject({ ok: true }) })
  const op = () => state().project.setups[0].operations[0]
  await waitFor(() => expect(op().status, op().errorMessage).toBe('ready'), { timeout: 20000 })

  const moves = op().toolpathMoves as ToolpathMove[]
  expect(moves.length).toBeGreaterThan(10)
  // Nothing can write the result after the seal: the list and every move are frozen, and a
  // write (ES modules are strict) throws instead of silently changing the stored path.
  expect(Object.isFrozen(moves)).toBe(true)
  expect(moves.every(move => Object.isFrozen(move))).toBe(true)
  expect(() => { (moves[1] as { x: number }).x = 999 }).toThrow(TypeError)
  expect(() => { moves.push(moves[0]) }).toThrow(TypeError)
  expect(() => { moves.length = 0 }).toThrow(TypeError)
  // An update carries the sealed list itself; no page copy of every move (Speed S5 A1).
  act(() => { state().executeCamCommands([{ kind: 'operation.update', setupId: 'setup', operationId: op().id, patch: { toolpathMoves: moves } }]) })
  expect(op().toolpathMoves).toBe(moves)
})
