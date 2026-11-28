// @vitest-environment jsdom
// O67 prep 11-10: setup selection, committed diameter and partial posting (rule 11).
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useCamStore } from '../../store'
import * as card from '../../ui2/operation-card'
import { editLiveDraft } from '../../ui2/operation-card/createTarget'
import { PostCardSlot, PostWorkspaceHost } from '../../ui2/post/PostSlots'
import { registration as post } from '../../ui2/post/registration'
import { resetDocumentHolder } from '../../doc/documentHolder'
import { browserFrame } from '../../ui2/browser/frameState'
import { installFakeIndexedDB } from '../helpers/fakeIndexedDB'
import { makeMachine, makeOp, makeStock, makeTool, makeWcs, stampGenerationCurrent } from '../post/helpers'
import type { ImportedGeometry, Project, Setup } from '../../types'
import { shown } from '../support/oneOpenSection'

const circle = Array.from({ length: 64 }, (_, i) => ({ x: 20 + 6.25 * Math.cos(i * Math.PI / 32), y: 20 + 6.25 * Math.sin(i * Math.PI / 32) }))
const part = { id: 'part', name: 'Bore plate.dxf', filename: 'Bore plate.dxf', type: 'curves_2d', format: 'dxf', loaded: true,
  stockId: 'stock', position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
  boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 40, y: 40, z: 0 } },
  loops: [
    { id: 'outline', name: 'Plate outline', type: 'contour', closed: true, area: 1600, points: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 40 }, { x: 0, y: 40 }] },
    { id: 'hole', name: 'Centre hole', type: 'circle', closed: true, area: Math.PI * 6.25 ** 2, points: circle, circle: { cx: 20, cy: 20, r: 6.25 } },
  ] } as unknown as ImportedGeometry
const state = () => useCamStore.getState()
const realCompute = state().computeOperationToolpath
let idb: ReturnType<typeof installFakeIndexedDB>
beforeEach(() => {
  resetDocumentHolder(); idb = installFakeIndexedDB(); browserFrame.reset(); localStorage.clear()
  state().newProject(); card.cancelOperationCreate()
  const tool = makeTool({ diameter: 3, name: '3 mm flat' })
  const setup = { id: 'setup', name: 'Setup 1', notes: '', stock: makeStock(), wcs: makeWcs({ stockId: 'stock' }), operations: [] } as unknown as Setup
  const stock = { id: 'stock', name: 'Stock', mode: 'explicit', position: { x: 0, y: 0, z: -5 },
    bounds: { min: { x: 0, y: 0, z: -5 }, max: { x: 40, y: 40, z: 0 }, size: { x: 40, y: 40, z: 5 }, center: { x: 20, y: 20, z: -2.5 } } }
  useCamStore.setState({ toolLibrary: [tool], activeModal: null, computeOperationToolpath: vi.fn(),
    project: { ...state().project, machine: makeMachine(), geometry: [part], stocks: [stock], setups: [setup], activeSetupId: 'setup' } } as never)
})
afterEach(() => { cleanup(); card.cancelOperationCreate(); idb.restore(); vi.restoreAllMocks(); delete (window as unknown as Record<string, unknown>).__cncViewport })
function openBore() {
  act(() => { card.requestOperationCreate('bore'); editLiveDraft('params.geometryId', 'part') })
  render(<card.OperationCreateCard />)
}
function createButton() { return screen.getByRole('button', { name: 'Create' }) }

it('F25 preselects only circular loops on an imported part', () => {
  openBore()
  expect((card.useOperationCreateTarget.getState()!.draft.params as { loopIds: string[] }).loopIds).toEqual(['hole'])
  expect(shown('operation-card-loop-count').textContent).toBe('1')
  // Unnamed loops use the closed-loop list's number, even if an open chain comes first.
  const unnamed = { ...part, loops: [{ ...part.loops![0], id: 'open-chain', closed: false },
    ...part.loops!.map(loop => ({ ...loop, name: undefined }))] }
  act(() => {
    useCamStore.setState({ project: { ...state().project, geometry: [unnamed] } })
    card.useOperationCreateTarget.setState(card.selectDraftLoops(card.useOperationCreateTarget.getState()!, ['outline', 'hole']), true)
  })
  expect(shown('operation-card-bore-omission').textContent).toContain('Loop 1 was left out')
})

it('F26 Enter commits 12.5 through Create and a generation failure', async () => {
  openBore()
  const field = screen.getByRole('textbox', { name: 'Target diameter' })
  fireEvent.change(field, { target: { value: '12.5' } }); fireEvent.keyDown(field, { key: 'Enter' })
  await waitFor(() => expect(createButton().getAttribute('aria-disabled')).not.toBe('true'))
  fireEvent.click(createButton())
  const op = state().project.setups[0].operations[0]
  expect(op).toBeDefined()
  expect((op.params as { targetDiameter: number }).targetDiameter).toBe(12.5)
  act(() => state().updateOperation('setup', op.id, { status: 'error', errorMessage: 'Fixture generation failure' }))
  cleanup(); render(<card.OperationPropertiesCard />)
  expect(Number((screen.getByRole('textbox', { name: 'Target diameter' }) as HTMLInputElement).value)).toBe(12.5)
})

it.each(['separate', 'combined'])('F27 %s preview names a failed Bore and posts the ready operation', async mode => {
  const tool = state().toolLibrary[0]
  const good = makeOp({ id: 'good', name: 'Ready contour', toolId: tool.id })
  const bad = makeOp({ id: 'bad', name: 'Bore 1', type: 'bore', status: 'error', errorMessage: 'Plate outline is not a sampled circle.', toolId: tool.id, toolpathMoves: undefined })
  const setup = { ...state().project.setups[0], operations: [good, bad] }
  const project = { ...state().project, setups: [setup] }
  stampGenerationCurrent({ ...project, toolLibrary: [tool] } as Project, setup, good, tool)
  act(() => useCamStore.setState({ project }))
  render(<><PostCardSlot /><PostWorkspaceHost /></>)
  act(() => { void post.commands!.find(c => c.id === 'toolpath.post')!.run({ workspace: 'toolpath' }) })
  if (mode === 'combined') fireEvent.click(screen.getByTestId('post-output-combined'))
  // The owner 11-14 (Post dialog audit): Post names the Bore it left out; why is on the Bore's card
  await waitFor(() => expect(screen.getByTestId('post-left-out-operations').textContent).toContain('Bore 1'))
  expect(screen.getByTestId('post-diagnostics').textContent).toMatch(/left out/i)
  expect(screen.getByTestId('post-diagnostics').textContent).not.toContain('Plate outline is not a sampled circle.')
  expect(screen.getByTestId('post-gcode-preview').textContent).toContain('G1')
})


it('F26 the full editor keeps a typed target when a viewport loop pick changes before Create', async () => {
  const { NewOperationModal } = await import('../../components/modals/NewOperationModal')
  const pick = vi.fn()
  ;(window as unknown as Record<string, unknown>).__cncViewport = { setLoopPickMode: pick, setPickedLoops: vi.fn() }
  render(<NewOperationModal />)
  act(() => state().openModal('new-operation'))
  fireEvent.click(screen.getAllByText((text, el) => !!el?.classList.contains('op-type-name') && text.startsWith('Bore'))[0])
  fireEvent.click(screen.getByText('Tool', { exact: true }))
  fireEvent.click(screen.getByText('3 mm flat', { exact: true }))
  fireEvent.click(screen.getByRole('button', { name: 'Geometry' }))
  fireEvent.change(screen.getByTestId('op-geometry-select'), { target: { value: 'part' } })
  fireEvent.click(screen.getByTestId('op-loop-pick-toggle'))
  fireEvent.click(screen.getByRole('button', { name: 'Passes' }))
  const input = screen.getByTestId('bore-target-diameter').querySelector('input')!
  fireEvent.change(input, { target: { value: '12.5' } }); fireEvent.keyDown(input, { key: 'Enter' })
  const callback = pick.mock.calls.findLast(call => typeof call[0] === 'function')![0] as (id: string, selected: boolean) => void
  act(() => { callback('hole', false); callback('hole', true) })
  expect(Number(input.value)).toBe(12.5)
  fireEvent.click(screen.getByRole('button', { name: 'Geometry' }))
  fireEvent.click(screen.getByTestId('op-loop-pick-toggle'))
  await waitFor(() => expect((screen.getByTestId('op-create') as HTMLButtonElement).disabled).toBe(false))
  fireEvent.click(screen.getByTestId('op-create'))
  expect((state().project.setups[0].operations[0].params as { targetDiameter: number }).targetDiameter).toBe(12.5)
  delete (window as unknown as Record<string, unknown>).__cncViewport
})


it('F25 explicitly picking the outline names it and still generates the circle through the production worker', async () => {
  const workerModule = await import('../../lib/cam/toolpathWorker')
  void workerModule
  const handler = self.onmessage!
  let deliver: ((event: MessageEvent) => void) | null = null
  vi.spyOn(self, 'postMessage').mockImplementation(((data: unknown) => deliver?.({ data } as MessageEvent)) as typeof self.postMessage)
  vi.stubGlobal('Worker', class {
    onmessage: ((event: MessageEvent) => void) | null = null
    postMessage(data: unknown) { deliver = event => this.onmessage?.(event); void handler.call(self, { data } as MessageEvent) }
    terminate() { /* in-process worker */ }
  })
  try {
    act(() => useCamStore.setState({ computeOperationToolpath: realCompute }))
    openBore()
    act(() => {
      editLiveDraft('params.targetDiameter', 12.5)
      const target = card.selectDraftLoops(card.useOperationCreateTarget.getState()!, ['outline', 'hole'])
      card.useOperationCreateTarget.setState(target, true)
    })
    expect(shown('operation-card-bore-omission').textContent).toContain('Plate outline')
    expect(shown('operation-card-bore-omission').textContent).toContain('not circular')
    let made: ReturnType<typeof card.createFromDraft>
    act(() => { made = card.createFromDraft(card.useOperationCreateTarget.getState()!) })
    expect(made!).toMatchObject({ ok: true })
    await waitFor(() => expect(state().project.setups[0].operations[0].status).toBe('ready'), { timeout: 15000 })
    expect(state().project.setups[0].operations[0].toolpathMoves!.length).toBeGreaterThan(10)
    expect(state().consoleEvents.some(event => event.message.includes('Plate outline') && event.message.includes('left out'))).toBe(true)
  } finally { vi.unstubAllGlobals() }
})
