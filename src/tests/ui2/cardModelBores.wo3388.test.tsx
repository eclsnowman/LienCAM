// @vitest-environment jsdom
//
// WO-3388 slice 4 (Architect YES, 2026-11-04, with conditions): the Bore card's Find bores, as the
// New Operation window's Detect holes on a Bore.
// - Card vs window, for the same picks (both bores found, the 12 mm one dropped): deep-equal
//   modelReferences (the bore-target reference carries only the kept bore), deep-equal Smart
//   Height, and the same G-code on GRBL and UCCNC (the real toolpath worker, in process). On a
//   modelled part (WO-3169's two-bore part, the Model kernel's answers injected), on the same part
//   with no model item on its row, and on a STEP solid.
// - The found walls ride on the card's draft only: they never reach the stored operation, the
//   part's row or the saved project.
// - The authoring geometry and the reference are built only on a source-identity match (with
//   lineage): bores found on another part, or a binding of another body, build none.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ImportedGeometry, Operation } from '../../types'
import type { WorkerRequestMsg, WorkerResponseMsg } from '../../lib/cam/types'
import * as modelClient from '../../lib/cam/geometry/occt/model/modelClient'
import { GRBL_CONFIG, UCCNC_CONFIG, postProject } from '../../lib/post'
import { setModelBodyFaceSnapshotReader, setModelBodyHoleRecognizer } from '../../lib/cam/modelBodyHoleRecognition'
import { geometry as holePart, placement, setup, snapshots, stock, tool, verdicts } from '../fixtures/WO-3169/fixture'
import { shown } from '../support/oneOpenSection'

const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  get length() { return memory.size }, key: (i: number) => [...memory.keys()][i] ?? null,
  getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => memory.set(k, String(v)),
  removeItem: (k: string) => memory.delete(k), clear: () => memory.clear(),
} })

const { NewOperationModal } = await import('../../components/modals/NewOperationModal')
const { useCamStore, buildProjectFileSnapshot } = await import('../../store')
const card = await import('../../ui2/operation-card')

// ---- the real toolpath worker, in process (camBindingStage5's harness) ----
type WorkerSelf = { postMessage: (m: WorkerResponseMsg) => void; onmessage: ((e: { data: WorkerRequestMsg }) => Promise<void>) | null }
let workerSelf: WorkerSelf
let activeShim: { onmessage: ((e: { data: WorkerResponseMsg }) => void) | null } | null = null
const originalSelf = (globalThis as { self?: unknown }).self
const OrigWorker = (globalThis as { Worker?: unknown }).Worker
beforeAll(async () => {
  ;(globalThis as { self?: unknown }).self = { postMessage: (m: WorkerResponseMsg) => { activeShim?.onmessage?.({ data: m }) }, onmessage: null, location: globalThis.location }
  await import('../../lib/cam/toolpathWorker')
  workerSelf = (globalThis as unknown as { self: WorkerSelf }).self
  ;(globalThis as { Worker?: unknown }).Worker = class {
    onmessage: ((e: { data: WorkerResponseMsg }) => void) | null = null
    onerror: ((e: unknown) => void) | null = null
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- the shim answers on the Worker that asked
    postMessage(data: WorkerRequestMsg): void { activeShim = this; void workerSelf.onmessage!({ data }) }
    terminate(): void { activeShim = null }
  }
})
afterAll(() => {
  ;(globalThis as { self?: unknown }).self = originalSelf
  ;(globalThis as { Worker?: unknown }).Worker = OrigWorker
})

const STEP_BORES = [
  { center: [10, 12] as [number, number], diameter: 8, topZ: 10, bottomZ: 4, through: false, kind: 'bore' as const },
  { center: [22, 8] as [number, number], diameter: 12, topZ: 8, bottomZ: 0, through: true, kind: 'bore' as const },
]
const stepPart = (): ImportedGeometry => ({ ...holePart(), type: 'brep', format: 'step', modelBody: undefined, modelItemId: undefined }) as unknown as ImportedGeometry

function seed(part: ImportedGeometry) {
  useCamStore.setState(s => ({ toolLibrary: [tool], computeOperationToolpath: s.computeOperationToolpath,
    project: { ...s.project, geometry: [part], stocks: [stock as never], setups: [setup()], activeSetupId: 'setup',
      modelItemPlacements: part.type === 'model' ? [placement] : [] } }))
}
beforeEach(() => {
  act(() => { useCamStore.getState().newProject() })
  setModelBodyHoleRecognizer(async () => verdicts())
  setModelBodyFaceSnapshotReader(async (_body, face) => snapshots[face])
  vi.spyOn(modelClient, 'deriveCylinders').mockResolvedValue(structuredClone(STEP_BORES))
  ;(window as unknown as Record<string, unknown>).__cncViewport = {
    setPartPickMode: vi.fn(), setSelectedPart: vi.fn(), setBrepPickMode: vi.fn(), setPickedBrepSelections: vi.fn(), setPickedLoops: vi.fn(), setOperationFocus: vi.fn(),
  }
})
afterEach(() => {
  cleanup()
  act(() => card.cancelOperationCreate())
  vi.restoreAllMocks()
  setModelBodyHoleRecognizer(null)
  setModelBodyFaceSnapshotReader(null)
  delete (window as unknown as Record<string, unknown>).__cncViewport
})

const theOp = () => useCamStore.getState().project.setups[0].operations[0]
const clearOps = () => useCamStore.setState(s => ({ project: { ...s.project, setups: s.project.setups.map(x => ({ ...x, operations: [] })) } }))

async function generatedAndPosted(): Promise<{ op: Operation; programs: Record<string, string> }> {
  // Both Saves start the compute themselves. A second compute here would race the first on a model
  // bore (each re-binds the operation it reads), so this waits for the one the Save started.
  await waitFor(() => expect(['pending', 'computing']).not.toContain(theOp().status), { timeout: 10_000 })
  const op = theOp()
  expect(op.status, op.errorMessage ?? '').toBe('ready')
  expect(op.toolpathMoves?.length ?? 0, 'the operation has motion').toBeGreaterThan(0)
  const programs: Record<string, string> = {}
  for (const dialect of [GRBL_CONFIG, UCCNC_CONFIG]) for (const arcs of [true, false]) {
    const state = useCamStore.getState()
    const project = structuredClone({ ...state.project, toolLibrary: state.toolLibrary })
    const posted = postProject(project, [project.setups[0]], { ...dialect, capabilities: { ...dialect.capabilities, arcs } },
      { mode: 'separate', pauseBetweenSetups: false, baseName: 'job', ext: 'nc' })
    expect(posted.ok, `${dialect.id}: ${posted.ok ? '' : posted.diagnostics.map(d => d.code).join(', ')}`).toBe(true)
    programs[`${dialect.id}-${arcs ? 'arcs' : 'lines'}`] = (posted.ok ? posted.files ?? [] : []).map(f => f.result.gcode).join('\n')
  }
  return { op, programs }
}

/** The window: Bore, the part, Detect holes, the 12 mm bore unticked, the end mill, Save. */
async function windowBore() {
  render(<NewOperationModal />)
  act(() => { useCamStore.getState().openModal('new-operation') })
  fireEvent.click(Array.from(document.querySelectorAll('.op-type-card')).find(c => /^Bore/.test(c.textContent?.trim() ?? ''))!)
  fireEvent.click(Array.from(document.querySelectorAll('button, [role="tab"]')).find(c => /^Geometry$/i.test(c.textContent?.trim() ?? ''))!)
  fireEvent.change(await screen.findByTestId('op-geometry-select'), { target: { value: 'modelbody:F1' } })
  fireEvent.click(await screen.findByTestId('brep-detect-holes'))
  await waitFor(() => expect(document.querySelectorAll('.op-loop-list input[type="checkbox"]')).toHaveLength(2))
  fireEvent.click(document.querySelectorAll('.op-loop-list input[type="checkbox"]')[1])
  fireEvent.click(Array.from(document.querySelectorAll('button')).find(b => /^Tool$/i.test(b.textContent?.trim() ?? ''))!)
  fireEvent.click(await screen.findByText(tool.name))
  await waitFor(() => expect((screen.getByTestId('op-create') as HTMLButtonElement).disabled, document.body.textContent ?? '').toBe(false), { timeout: 5000 })
  fireEvent.click(screen.getByTestId('op-create'))
  await waitFor(() => expect(useCamStore.getState().project.setups[0].operations).toHaveLength(1))
  cleanup()
  act(() => { useCamStore.getState().closeModal?.() })
}

/** The card: Bore, the end mill, the part, Find bores, the 12 mm bores dropped, Create. */
async function cardBore() {
  act(() => card.requestOperationCreate('bore'))
  render(<card.OperationCreateCard />)
  fireEvent.change(shown('operation-card-tool-select').querySelector('select')!, { target: { value: tool.id } })
  act(() => { card.useOperationCreateTarget.setState(card.editDraft(card.useOperationCreateTarget.getState()!, 'params.geometryId', 'modelbody:F1'), true) })
  const find = shown('operation-card-find-bores')
  await act(async () => { fireEvent.click(within(find).queryByRole('button') ?? find) })
  await waitFor(() => expect(screen.queryByTestId('operation-card-bore-group-12')).not.toBeNull())
  const twelve = screen.getByTestId('operation-card-bore-group-12')
  fireEvent.click(twelve.querySelector('input') ?? twelve)
  const target = card.useOperationCreateTarget.getState()!
  expect(((target.draft.params as { loopIds?: string[] }).loopIds ?? []).length, 'one bore kept').toBe(1)
  const sourceSelect = screen.getByTestId('operation-card-geometry-select').querySelector('select')!
  expect(sourceSelect.value, 'the part stays the chosen source').toBe((target.draft.params as { geometryId: string }).geometryId)
  let result: ReturnType<typeof card.createFromDraft> | undefined
  act(() => { result = card.createFromDraft(target) })
  expect(result, 'the card creates the Bore').toEqual({ ok: true, id: expect.any(String) })
  cleanup()
}

describe('WO-3388 slice 4: the Bore card finds the bores as the window does', () => {
  // a modelled part whose row names no model item (a part from an older project, as the Full Suite's
  // Extrude F1): its bores' saved identity says import:<row id>, and Generate must find them again
  const ownerless = (): ImportedGeometry => ({ ...holePart(), modelItemId: undefined }) as unknown as ImportedGeometry
  for (const [label, part] of [['a modelled part', holePart], ['a STEP solid', stepPart], ['a modelled part with no model item', ownerless]] as const) {
    it(`${label}: the same reference, Smart Height and G-code as the window's Save`, async () => {
      seed(part())
      await windowBore()
      const fromWindow = await generatedAndPosted()
      clearOps()
      seed(part())
      await cardBore()
      const fromCard = await generatedAndPosted()

      expect(fromCard.op.modelReferences, 'the same model references').toEqual(fromWindow.op.modelReferences)
      if (part().type === 'model') {
        expect(fromCard.op.modelReferences?.[0].stableIds, 'only the kept bore').toEqual(['wall-a'])
        expect(fromCard.op.modelReferences?.[0].boreFeatures?.map(f => f.loopId)).toEqual(['mbore:wall-a'])
      }
      expect(fromCard.op.smartHeight, 'the same Smart Height').toEqual(fromWindow.op.smartHeight)
      expect(fromCard.op.params, 'the same parameters').toEqual(fromWindow.op.params)
      expect(Object.keys(fromCard.programs)).toEqual(['grbl-arcs', 'grbl-lines', 'uccnc-arcs', 'uccnc-lines'])
      for (const [name, text] of Object.entries(fromCard.programs)) expect(text, `${name}: the same G-code`).toBe(fromWindow.programs[name])
    }, 60_000)
  }

  it('the found walls never reach the stored operation, the part or the saved project', async () => {
    seed(holePart())
    const rowBefore = JSON.stringify(useCamStore.getState().project.geometry[0])
    await cardBore()
    const op = theOp()
    expect(Object.keys(op)).not.toContain('modelBoreBinding')
    expect(JSON.stringify(op)).not.toContain('"targets"')
    expect(JSON.stringify(useCamStore.getState().project.geometry[0]), 'the part row is unchanged').toBe(rowBefore)
    const state = useCamStore.getState()
    const saved = JSON.stringify(buildProjectFileSnapshot(state.project, state.toolLibrary, state.toolLibraries ?? [], state.holders ?? []))
    expect(saved, 'the saved project').not.toContain('modelBoreBinding')
    expect(saved).not.toContain('Selected model bore')
  })

  it('bores found on one part build nothing on another (source identity, with lineage)', async () => {
    const other = { ...holePart(), id: 'modelbody:F2', name: 'Other', modelBody: { ...holePart().modelBody!, ref: { ...holePart().modelBody!.ref, bodyId: 'F2' } } } as ImportedGeometry
    seed(holePart())
    useCamStore.setState(s => ({ project: { ...s.project, geometry: [...s.project.geometry, other] } }))
    act(() => card.requestOperationCreate('bore'))
    render(<card.OperationCreateCard />)
    fireEvent.change(shown('operation-card-tool-select').querySelector('select')!, { target: { value: tool.id } })
    act(() => { card.useOperationCreateTarget.setState(card.editDraft(card.useOperationCreateTarget.getState()!, 'params.geometryId', 'modelbody:F1'), true) })
    const find = shown('operation-card-find-bores')
    await act(async () => { fireEvent.click(within(find).queryByRole('button') ?? find) })
    await waitFor(() => expect(screen.queryByTestId('operation-card-bore-group-8')).not.toBeNull())
    // the found bores' binding moved onto the other part's draft: no authoring geometry, no reference
    const target = card.useOperationCreateTarget.getState()!
    const moved = { ...target, draft: { ...target.draft, params: { ...(target.draft.params as object), geometryId: 'modelbody:F2' } } }
    let result: ReturnType<typeof card.createFromDraft> | undefined
    act(() => { result = card.createFromDraft(moved) })
    expect(result, 'no bore geometry on the other part, so its found loop is refused').toEqual({ ok: false, reason: expect.stringContaining("'mbore:wall-a'") })
    expect(useCamStore.getState().project.setups[0].operations, 'nothing stored').toHaveLength(0)
    // and a binding of another body on this part builds none either
    act(() => card.requestOperationCreate('bore'))
    const fresh = card.useOperationCreateTarget.getState()!
    const wrongBody = { ...target.draft, modelBoreBinding: { ...(target.draft as { modelBoreBinding: object }).modelBoreBinding, bodyId: 'F9' } }
    let refused: ReturnType<typeof card.createFromDraft> | undefined
    act(() => { refused = card.createFromDraft({ ...fresh, draft: wrongBody }) })
    expect(refused, 'a binding of another body builds no bore geometry').toEqual({ ok: false, reason: expect.stringContaining("'mbore:wall-a'") })
    expect(useCamStore.getState().project.setups[0].operations, 'nothing stored').toHaveLength(0)
  })
})
