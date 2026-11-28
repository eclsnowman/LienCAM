// @vitest-environment jsdom
//
// Rule 11 (say why nothing goes out). After Flip side the new back setup has no operations yet.
// With it the one ticked setup, Export G-code and Send to Control from the Toolpath ribbon used to
// say only "Post export refused: nothing selected", though the setup is ticked, and Send to
// Control called itself an export. They now name the setup and why.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import type { Project, Setup } from '../../types'
import { installFakeIndexedDB, type FakeIndexedDBHandle } from '../helpers/fakeIndexedDB'

const { useCamStore } = await import('../../store')
const { resetDocumentHolder } = await import('../../doc/documentHolder')
const { PostWorkspaceHost } = await import('../../ui2/post/PostSlots')
const { registration: post } = await import('../../ui2/post/registration')
const { browserFrame } = await import('../../ui2/browser/frameState')
const { makeTool, makeOp, makeWcs, makeMachine, makeStock, stampGenerationCurrent } = await import('../post/helpers')

const state = () => useCamStore.getState()

/** Setup 1 with one ready operation; Setup 2 (the flip side) with none, and active. */
function seedFlip(): void {
  const tool = makeTool()
  const op = makeOp({ id: 'op-a', toolId: tool.id })
  const front = { id: 'setup-1', name: 'Setup 1', wcs: makeWcs({ id: 'wcs-1', label: 'G54', fixtureOffset: 54 }), stock: makeStock(), operations: [op], notes: '' }
  const back = { id: 'setup-2', name: 'Setup 2', wcs: makeWcs({ id: 'wcs-2', label: 'G55', fixtureOffset: 55 }), stock: makeStock(), operations: [], notes: '' }
  const project = { ...state().project, name: 'Knob', machine: makeMachine(), setups: [front, back], activeSetupId: 'setup-2' }
  stampGenerationCurrent({ ...project, toolLibrary: [tool] } as unknown as Project, front as unknown as Setup, op, tool)
  useCamStore.setState({ project, toolLibrary: [tool], consoleEvents: [], consoleReadThroughId: 0 } as never)
}

function run(id: string): void {
  const spec = (post.commands ?? []).find(c => c.id === id)
  expect(spec, `command ${id} is registered`).toBeDefined()
  act(() => { void spec?.run({ workspace: 'toolpath' }) })
}

function openCard(): void {
  render(<div><div data-testid="harness-card"><PostWorkspaceHost /></div></div>)
  run('toolpath.post')
  within(screen.getByTestId('harness-card')).getByTestId('post-card')
}

const lastPostWarning = () => state().consoleEvents.filter(e => e.source === 'post' && e.severity === 'warning').at(-1)?.message ?? ''

let idb: FakeIndexedDBHandle
beforeEach(() => {
  resetDocumentHolder()
  idb = installFakeIndexedDB()
  browserFrame.reset()
  localStorage.clear()
  state().newProject()
  useCamStore.setState({ activeModal: null })
  seedFlip()
})
afterEach(() => { cleanup(); idb.restore() })

describe('Export and Send to Control on a setup with no operations yet', () => {
  it('Export G-code names the setup and why', async () => {
    openCard()
    run('post.export')
    await waitFor(() => expect(lastPostWarning()).not.toBe(''))
    expect(lastPostWarning()).toBe('Nothing to post: Setup 2 has no operations yet.')
  })

  it('Send to Control says nothing was sent, and why', async () => {
    openCard()
    run('post.sendToControl')
    await waitFor(() => expect(lastPostWarning()).not.toBe(''))
    expect(lastPostWarning()).toBe('Nothing to send: Setup 2 has no operations yet.')
  })
})
