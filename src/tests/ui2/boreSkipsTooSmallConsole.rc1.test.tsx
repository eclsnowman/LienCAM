// @vitest-environment jsdom
// rc1 (#1129, Architect 11-14) through the production route: a Bore made on the card on the NEMA17
// plate's 22 mm pilot and its two 5.05 mm holes, with the default 6 mm tool, computes through the
// store and the production toolpath worker. The op is ready, the pilot is bored, the two small holes
// are not, and the operator's console says which holes were skipped and why (never fail silently).
// The engine half is src/tests/cam/boreSkipsTooSmall.rc1.test.ts.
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

it('a 6 mm Bore on the 22 mm pilot and two 5.05 mm holes: ready, the pilot bored, the skip named on the console', async () => {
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
    card.useOperationCreateTarget.setState(card.selectDraftLoops(card.useOperationCreateTarget.getState()!, ['pilot', 'm-a', 'm-b']), true)
  })
  let made: ReturnType<typeof card.createFromDraft>
  act(() => { made = card.createFromDraft(card.useOperationCreateTarget.getState()!) })
  expect(made!).toMatchObject({ ok: true })

  const op = () => state().project.setups[0].operations[0]
  await waitFor(() => expect(op().status, op().errorMessage).toBe('ready'), { timeout: 20000 })
  const cuts = (op().toolpathMoves ?? []).filter((m: ToolpathMove) => m.type !== 'rapid' && m.role !== 'rapid' && m.z < 0)
  const near = (m: ToolpathMove, cx: number, cy: number, r: number) => Math.hypot(m.x - cx, m.y - cy) <= r
  expect(cuts.some(m => near(m, 30, 30, 11))).toBe(true)
  for (const [cx, cy] of [[14.5, 14.5], [45.5, 45.5]]) expect(cuts.some(m => near(m, cx, cy, 2.6)), `hole at ${cx},${cy}`).toBe(false)

  const skipped = state().consoleEvents.filter(event => event.entityRef?.id === op().id && /skipped/i.test(event.message))
  expect(skipped.map(event => event.message), JSON.stringify(state().consoleEvents.map(event => event.message))).toHaveLength(1)
  expect(skipped[0].message).toMatch(/2 holes of 5\.05 mm skipped/)
  expect(skipped[0].message).toMatch(/need a tool under 5\.05 mm/)
})
