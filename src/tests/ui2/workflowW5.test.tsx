// @vitest-environment jsdom
//
// W5 (workflow plan, ui-m2/workflow/WORKFLOW-PLAN.md steps 8 and 10, decision 4):
// - after the part an operation cuts is edited in Design, the operation's row says
//   "Part changed: regenerate" and its card pill says "Part changed". Since #1308 (owner 11-18, no
//   text under a row) the row says it with its warn dot and a one-line tooltip, and Generate is in
//   the row's menu and on the card, not a line under the row;
// - in the New UI each setup posts as its own program, and Send to Control sends the active setup;
// The Control header ("Bed 1 · Setup A") is proved in controlLoadedSetup.w5.test.tsx.
// The routes are the production ones: the store's model-body sync, the Toolpath Operations
// section and the embedded Post view with its Send.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ModelBodyDisplay, Operation, Project, Setup } from '../../types'
import { typedMock } from '../support/typedMock'

vi.mock('../../lib/stlCache', () => typedMock<typeof import('../../lib/stlCache')>({
  cacheSTL: vi.fn(async () => {}), loadCachedSTL: vi.fn(async () => null), removeCachedSTL: vi.fn(async () => {}),
}))
vi.mock('../../lib/stepCache', () => typedMock<typeof import('../../lib/stepCache')>({
  cacheStep: vi.fn(async () => {}), loadCachedStep: vi.fn(async () => null),
  loadCachedStepDisplay: vi.fn(async () => null), removeCachedStep: vi.fn(async () => {}),
}))

import { installFakeIndexedDB, type FakeIndexedDBHandle } from '../helpers/fakeIndexedDB'

const { useCamStore } = await import('../../store')
const { resetDocumentHolder } = await import('../../doc/documentHolder')
const { OperationsSection } = await import('../../ui2/toolpath/OperationsSection')
const { operationState } = await import('../../ui2/operation-card/operationState')
const { PostWorkspaceHost } = await import('../../ui2/post/PostSlots')
const { registration: post } = await import('../../ui2/post/registration')
const { takeProgramForControl } = await import('../../components/gcode/editedProgram')
const { browserFrame } = await import('../../ui2/browser/frameState')
const { makeTool, makeOp, makeWcs, makeMachine, makeStock, stampGenerationCurrent } = await import('../post/helpers')

const state = () => useCamStore.getState()

function display(top: number): ModelBodyDisplay {
  return { positions: [], normals: [], indices: [], edgePositions: [], edgeOffsets: [], bbox: { min: [-20, -15, 0], max: [20, 15, top] } }
}
function syncBody(version: number, top: number): void {
  state().syncModelBodies({
    live: [{ bodyId: 'BODY-1', name: 'Bracket' }],
    derived: [{ bodyId: 'BODY-1', version, stableIds: ['BODY-1:F0'], display: display(top) }],
  })
}

/** A Design part (a model body) with a ready contour cut from it, in Setup A. */
function seedPartWithReadyOp(): void {
  syncBody(1, 10)
  const geo = state().project.geometry.find(g => g.format === 'model')
  expect(geo, 'the model body has its row').toBeDefined()
  const op = {
    id: 'op-contour', name: 'Contour 1', type: 'contour_2d', enabled: true, status: 'ready',
    toolId: state().toolLibrary[0]?.id ?? 'tool-1', geometrySelections: [],
    heights: {
      clearanceHeight: 15, clearanceHeightMode: 'absolute', retractHeight: 5, feedHeight: 2,
      topHeight: 0, topHeightMode: 'absolute', bottomHeight: -5, bottomHeightMode: 'absolute',
    },
    passes: { stepdown: 2, stepover: 1, stockToLeave: 0, finishPasses: 0, springPasses: 0 },
    linking: {
      entryType: 'plunge', rampAngle: 0, rampLength: 0, leadInRadius: 0, leadOutRadius: 0,

    },
    params: { geometryId: geo!.id, loopIds: [] },
    toolpathMoves: [{ type: 'rapid', x: 0, y: 0, z: 10, role: 'rapid' }],
  } as unknown as Operation
  useCamStore.setState(s => ({
    project: {
      ...s.project,
      setups: [{ id: 'setup-a', name: 'Setup A', operations: [op], wcs: makeWcs(), stock: null, notes: '' } as never],
      activeSetupId: 'setup-a',
    },
  }))
}

const contour = (): Operation => state().project.setups[0].operations.find(o => o.id === 'op-contour')!

let idb: FakeIndexedDBHandle
beforeEach(() => {
  resetDocumentHolder()
  idb = installFakeIndexedDB()
  browserFrame.reset()
  localStorage.clear()
  state().newProject()
  useCamStore.setState({ activeModal: null })
})
afterEach(() => { cleanup(); idb.restore() })

describe('W5: an operation on a part edited in Design says "Part changed: regenerate"', () => {
  it('a Design edit of the part records that the part changed, and the row says so with its dot, tooltip and Generate', () => {
    seedPartWithReadyOp()
    render(<OperationsSection />)
    const row = () => screen.getByTestId('ui2-op-op-contour')
    const tip = () => screen.getByTestId('ui2-op-line-op-contour').getAttribute('data-tooltip')
    expect(tip()).not.toBe('Part changed: regenerate')

    act(() => syncBody(2, 14)) // the part is made taller in Design

    expect(contour().status).toBe('outdated')
    expect(contour().outdatedReason).toEqual({ kind: 'parts' })
    // #1308: one line, a wordless warn dot, and the reason as the row's tooltip; no text under the row
    expect(row().getAttribute('data-status')).toBe('warn')
    expect(row().querySelector('.kit-browserrow-status'), 'the status dot is drawn').not.toBeNull()
    expect(tip()).toBe('Part changed: regenerate')
    expect(screen.queryByText('Part changed: regenerate'), 'no prose under the row').toBeNull()
    // selecting the row makes it the active operation, and the row menu's Generate regenerates it
    fireEvent.click(row())
    expect(state().project.activeOperationId).toBe('op-contour')
    const compute = vi.fn(async () => {})
    useCamStore.setState({ computeOperationToolpath: compute } as never)
    fireEvent.click(within(row()).getByTestId('ui2-op-menu-op-contour'))
    fireEvent.click(screen.getByTestId('ui2-op-generate-op-contour'))
    expect(compute).toHaveBeenCalledWith('setup-a', 'op-contour')
  })

  it("the operation card's pill says Part changed", () => {
    seedPartWithReadyOp()
    act(() => syncBody(2, 14))
    expect(operationState(contour()).pill.label).toBe('Part changed')
  })

  it('an operation out of date for another reason keeps its own words', () => {
    seedPartWithReadyOp()
    act(() => state().updateOperation('setup-a', 'op-contour', { status: 'outdated', outdatedReason: { kind: 'tool' } }))
    render(<OperationsSection />)
    expect(screen.getByTestId('ui2-op-line-op-contour').getAttribute('data-tooltip')).not.toBe('Part changed: regenerate')
    expect(operationState(contour()).pill.label).toBe('Outdated')
  })
})

describe('W5: each setup posts as its own program; Send to Control sends the active setup', () => {
  function seedTwoSetups(): void {
    const tool = makeTool()
    const opA = makeOp({ id: 'op-a', toolId: tool.id })
    const opB = makeOp({ id: 'op-b', toolId: tool.id })
    const setupA = { id: 'setup-a', name: 'Setup A', wcs: makeWcs({ id: 'wcs-a', label: 'G54', fixtureOffset: 54 }), stock: makeStock(), operations: [opA], notes: '' }
    const setupB = { id: 'setup-b', name: 'Setup B', wcs: makeWcs({ id: 'wcs-b', label: 'G55', fixtureOffset: 55 }), stock: makeStock(), operations: [opB], notes: '' }
    const project = { ...state().project, name: 'Bracket', machine: makeMachine(), setups: [setupA, setupB], activeSetupId: 'setup-b' }
    stampGenerationCurrent({ ...project, toolLibrary: [tool] } as unknown as Project, setupA as unknown as Setup, opA, tool)
    stampGenerationCurrent({ ...project, toolLibrary: [tool] } as unknown as Project, setupB as unknown as Setup, opB, tool)
    useCamStore.setState({ project, toolLibrary: [tool], consoleEvents: [], consoleReadThroughId: 0 } as never)
    takeProgramForControl()
  }
  function Harness() {
    return (
      <div>
        <div data-testid="harness-card"><PostWorkspaceHost /></div>
      </div>
    )
  }
  const run = (id: string) => {
    const spec = (post.commands ?? []).find(c => c.id === id)
    expect(spec, `command ${id} is registered`).toBeDefined()
    act(() => { void spec?.run({ workspace: 'toolpath' }) })
  }

  it('the Post view opens on one file per setup, and Send hands Control the active setup', async () => {
    seedTwoSetups()
    render(<Harness />)
    run('toolpath.post')
    const card = within(screen.getByTestId('harness-card')).getByTestId('post-card')
    // WO-3391 repin (rule 7): Output is the kit Segmented now, so a half is a radio that says it is picked
    const separate = within(card).getByRole('radio', { name: 'Per setup' })
    expect(separate.getAttribute('aria-checked')).toBe('true')
    run('post.sendToControl')
    let sent: ReturnType<typeof takeProgramForControl> = null
    await waitFor(() => { sent = takeProgramForControl(); expect(sent).not.toBeNull() }, { timeout: 15_000 })
    const program = sent as unknown as { name: string; text: string }
    // Setup B (the active one) cuts in G55; Setup A's G54 is not in its program
    expect(program.text).toMatch(/\bG55\b/)
    expect(program.text).not.toMatch(/\bG54\b/)
  }, 60_000)
})
