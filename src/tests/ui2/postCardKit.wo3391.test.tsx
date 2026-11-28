// @vitest-environment jsdom
//
// WO-3391 (W3-4) step (b): the New UI Post card is built from the kit. It no longer mounts the Post
// window's own rows (mform rows, the window footer); its sections are kit Sections, its fields kit
// fields, and its actions kit Buttons. It runs on the window's session (usePostSession), so an edit
// in the card changes the posted program the same way the window would.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { Project, Setup } from '../../types'
import { installFakeIndexedDB, type FakeIndexedDBHandle } from '../helpers/fakeIndexedDB'

const { useCamStore } = await import('../../store')
const { resetDocumentHolder } = await import('../../doc/documentHolder')
const { PostWorkspaceHost } = await import('../../ui2/post/PostSlots')
const { registration: post } = await import('../../ui2/post/registration')
const { browserFrame } = await import('../../ui2/browser/frameState')
const { makeTool, makeOp, makeWcs, makeMachine, makeStock, stampGenerationCurrent } = await import('../post/helpers')

const state = () => useCamStore.getState()

function seed(): void {
  const tool = makeTool()
  const op = makeOp({ id: 'op-a', toolId: tool.id })
  const setup = { id: 'setup-a', name: 'Setup A', wcs: makeWcs({ id: 'wcs-a', label: 'G54', fixtureOffset: 54 }), stock: makeStock(), operations: [op], notes: '' }
  const project = { ...state().project, name: 'Plate', machine: makeMachine(), setups: [setup], activeSetupId: 'setup-a' }
  stampGenerationCurrent({ ...project, toolLibrary: [tool] } as unknown as Project, setup as unknown as Setup, op, tool)
  useCamStore.setState({ project, toolLibrary: [tool], consoleEvents: [], consoleReadThroughId: 0 } as never)
}

function openCard(): HTMLElement {
  render(<div><div data-testid="harness-card"><PostWorkspaceHost /></div></div>)
  const spec = (post.commands ?? []).find(c => c.id === 'toolpath.post')
  act(() => { void spec?.run({ workspace: 'toolpath' }) })
  return within(screen.getByTestId('harness-card')).getByTestId('post-card')
}

let idb: FakeIndexedDBHandle
beforeEach(() => {
  resetDocumentHolder()
  idb = installFakeIndexedDB()
  browserFrame.reset()
  localStorage.clear()
  state().newProject()
  useCamStore.setState({ activeModal: null })
  seed()
})
afterEach(() => { cleanup(); idb.restore() })

describe('usage sweep C9 Post partial results', () => {
  it('warns about selected partial operations without changing the posted program', () => {
    const before = openCard()
    // The embedded LCX timestamp changes on preview assembly; executable lines must stay identical.
    const executable = (text: string | null) => text?.split('\n').filter(line => !line.startsWith('( LCX1')).join('\n')
    const program = executable(within(before).getByTestId('post-gcode-preview').textContent)
    act(() => useCamStore.setState(s => ({ project: { ...s.project, setups: s.project.setups.map(setup => ({
      ...setup, operations: setup.operations.map(op => ({ ...op, reachShortfall: { reachedZ: -0.5, askedZ: -1, uncutMm: 11 } })),
    })) } })))
    const warning = screen.getByTestId('post-partial-result')
    expect(warning.textContent).toContain('partial result')
    expect(warning.textContent).toContain('11.0')
    expect(warning.getAttribute('data-level')).toBe('warning')
    expect(screen.getByTestId('post-diagnostics').textContent).not.toMatch(/No diagnostics/)
    expect(executable(screen.getByTestId('post-gcode-preview').textContent)).toBe(program)
    // Excluding the partial operation removes its summary as well.
    fireEvent.click(within(screen.getByTestId('post-scope-all')).getByRole('checkbox'))
    expect(screen.queryByTestId('post-partial-result')).toBeNull()
  })
})

describe('WO-3391: the Post card is kit parts', () => {
  // Owner 2026-11-10: restore the reference tabs, filename row and bottom action groups.
  it('keeps the reference tabs and all actions below the full-width filenames', () => {
    const card = openCard()
    const footer = card.querySelector('.ui2-post-footer')!
    expect(Array.from(footer.querySelectorAll('button')).map(b => b.dataset.testid)).toEqual([
      'post-import', 'post-share', 'post-save-as', 'post-cancel', 'post-send-to-control', 'post-download-setup-sheet', 'post-export',
    ])
    const filenames = within(card).getByTestId('post-export-filenames')
    expect(filenames.parentElement).toBe(card)
    expect(filenames.nextElementSibling).toBe(footer)
    expect(screen.getByTestId('post-window').querySelector('.kit-card-header button:not(.kit-card-close)')).toBeNull()
    expect(screen.getByTestId('post-window').textContent).toContain('Post Process — Plate (1 setup, 1 operation)')
    fireEvent.click(within(card).getByRole('tab', { name: 'About this post' }))
    expect(within(card).getByTestId('post-about').textContent).toContain('Built-in')
    fireEvent.click(within(card).getByRole('tab', { name: 'Preview' }))
    expect(card.querySelector('.ui2-post-settings')?.hasAttribute('hidden')).toBe(true)
    expect(card.querySelector('.ui2-post-outputs')?.hasAttribute('hidden')).toBe(false)
    fireEvent.click(within(card).getByRole('tab', { name: 'Properties' }))
    expect(card.querySelector('.ui2-post-settings')?.hasAttribute('hidden')).toBe(false)
  })

  it('draws no Post-window rows and no window footer', () => {
    const card = openCard()
    expect(card.querySelector('.mform-row, .mform-section-header, .modal-footer, .modal-btn')).toBeNull()
  })

  // Owner 2026-11-10, round 3: seven remembered groups; only Post & output scope starts open.
  it('groups settings in the requested order, with a chevron on every header', () => {
    const card = openCard()
    const sections = Array.from(card.querySelectorAll('.ui2-post-settings > [data-kit="Section"]'))
    expect(sections.map(el => el.getAttribute('data-testid'))).toEqual([
      'post-scope', 'disclosure-output-format', 'disclosure-arcs', 'disclosure-work-offsets',
      'disclosure-program-framing', 'post-comments', 'disclosure-post-about',
    ])
    expect(sections.map(el => el.getAttribute('data-open'))).toEqual(['true', 'false', 'false', 'false', 'false', 'false', 'false'])
    expect(sections.every(el => el.querySelector('button[aria-expanded][aria-controls]'))).toBe(true)
    expect(within(sections[0] as HTMLElement).getByTestId('post-definition-select')).toBeTruthy()
  })

  it('remembers independent section choices after the window unmounts and reopens', () => {
    const card = openCard()
    const ids = ['post-scope', 'disclosure-output-format', 'disclosure-arcs', 'disclosure-work-offsets',
      'disclosure-program-framing', 'post-comments', 'disclosure-post-about']
    for (const id of ids) fireEvent.click(within(card).getByTestId(id).querySelector('.kit-section-header')!)
    fireEvent.click(within(card).getByTestId('post-cancel'))
    cleanup()
    const reopened = openCard()
    expect(ids.map(id => within(reopened).getByTestId(id).getAttribute('data-open')))
      .toEqual(['false', 'true', 'true', 'true', 'true', 'true', 'true'])
    fireEvent.click(within(reopened).getByTestId('disclosure-arcs').querySelector('.kit-section-header')!)
    expect(within(reopened).getByTestId('disclosure-output-format').getAttribute('data-open')).toBe('true')
    expect(within(reopened).getByTestId('disclosure-arcs').getAttribute('data-open')).toBe('false')
  })

  it('uses kit fields: the post a Select, Output a Segmented, the context a Toggle with its help', () => {
    const card = openCard()
    expect(within(card).getByTestId('post-definition-select').getAttribute('data-kit')).toBe('Select')
    expect(within(card).getByTestId('post-output-combined').closest('[data-kit]')?.getAttribute('data-kit')).toBe('Segmented')
    expect(within(card).getByTestId('post-include-context').getAttribute('data-kit')).toBe('Toggle')
    expect(within(card).getByTestId('post-include-context-help')).toBeTruthy()
    expect(within(card).getByTestId('post-scope-all').getAttribute('data-kit')).toBe('Toggle')
    // review of #471: the long Fixture offset label sits above its value, so it is never cut off
    fireEvent.click(within(within(card).getByTestId('disclosure-work-offsets')).getAllByRole('button')[0])
    const fixture = within(card).getByText('Fixture offset (from WCS)').closest('[data-kit="PropRow"]')
    expect(fixture?.getAttribute('data-stacked')).toBe('true')
  })

  it('keeps the conditional tool-change and end fields reachable directly from their dropdowns', () => {
    const card = openCard()
    const change = (id: string, value: string) => fireEvent.change(within(within(card).getByTestId(id)).getByRole('combobox'), { target: { value } })
    fireEvent.click(within(card).getByTestId('disclosure-work-offsets').querySelector('.kit-section-header')!)
    fireEvent.click(within(card).getByTestId('disclosure-program-framing').querySelector('.kit-section-header')!)
    change('post-tool-change-mode', 'macro')
    expect(within(card).getByTestId('post-tool-change-macro')).toBeTruthy()
    change('post-tool-change-mode', 'none')
    expect(within(card).queryByTestId('post-tool-change-macro')).toBeNull()
    change('post-program-end-mode', 'machine_coords')
    for (const axis of ['x', 'y', 'z']) expect(within(card).getByTestId(`post-end-machine-${axis}`)).toBeTruthy()
    change('post-program-end-mode', 'home')
    expect(within(card).getByTestId('post-home-command')).toBeTruthy()
    change('post-program-end-mode', 'custom')
    expect(within(card).getByTestId('post-program-end-custom')).toBeTruthy()
  })

  it('ends with kit Buttons: Cancel, then Export as the primary action', () => {
    const card = openCard()
    const cancel = within(card).getByTestId('post-cancel')
    const exportButton = within(card).getByTestId('post-export')
    expect(cancel.closest('[data-kit]')?.getAttribute('data-kit') ?? cancel.getAttribute('data-kit')).toBe('Button')
    expect(exportButton.closest('[data-kit]')?.getAttribute('data-kit') ?? exportButton.getAttribute('data-kit')).toBe('Button')
    expect(cancel.compareDocumentPosition(exportButton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('an edit in the card changes the posted program, as the window would', () => {
    const card = openCard()
    fireEvent.click(within(card).getByTestId('post-view-toggle'))
    const before = within(card).getByTestId('post-gcode-preview').textContent ?? ''
    expect(before).toMatch(/\(/)
    fireEvent.click(within(card).getByTestId('post-comments').querySelector('.kit-section-header')!)
    fireEvent.click(within(within(card).getByTestId('post-comments')).getByRole('checkbox'))
    const after = within(card).getByTestId('post-gcode-preview').textContent ?? ''
    expect(after).not.toBe(before)
  })

  it('Export names its file count with the right plural (review of #482)', () => {
    const card = openCard()
    fireEvent.click(within(card).getByTestId('post-output-separate'))
    expect(within(card).getByTestId('post-export').textContent).toContain('Export 1 file')
    expect(within(card).getByTestId('post-export').textContent).not.toContain('files')
  })

  it('lists the setups and their operations as kit boxes: a setup box takes its operations, its chevron shows them', () => {
    const card = openCard()
    expect(card.querySelector('.scope-tree, .scope-setup-row, .scope-op-row')).toBeNull()
    const setupBox = within(card).getByTestId('post-scope-setup-toggle-setup-a')
    expect(setupBox.getAttribute('data-kit')).toBe('Toggle')
    // the active setup opens with its operations shown; the chevron folds and shows them again
    const chevron = within(card).getByTestId('post-scope-expand-setup-a')
    expect(within(card).queryByTestId('post-scope-op-op-a')).not.toBeNull()
    fireEvent.click(chevron)
    expect(within(card).queryByTestId('post-scope-op-op-a')).toBeNull()
    fireEvent.click(chevron)
    const opBox = within(card).getByTestId('post-scope-op-op-a')
    expect(opBox.getAttribute('data-kit')).toBe('Toggle')
    expect((opBox.querySelector('input') as HTMLInputElement).checked).toBe(true)
    // unticking the setup unticks and locks its operations, with the reason in the tip
    fireEvent.click(setupBox.querySelector('input') as HTMLInputElement)
    expect((opBox.querySelector('input') as HTMLInputElement).checked).toBe(false)
    expect(opBox.querySelector('input')?.getAttribute('aria-disabled')).toBe('true')
  })

  it('the G-code fold is kit chrome around the same program text the Post window shows', () => {
    // the program context stamps the time: pin the clock so the two views can be compared byte for byte
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-04T12:00:00Z'))
    const card = openCard()
    fireEvent.click(within(card).getByTestId('post-output-combined'))
    fireEvent.click(within(card).getByTestId('post-view-toggle'))
    expect(card.querySelector('.preview-pane, .preview-head, .post-expand-btn, .diag-row, .scope-file-selector')).toBeNull()
    expect(within(card).getByTestId('post-gcode-expand').getAttribute('data-kit')).toBe('Button')
    expect(within(card).getByTestId('post-diagnostics').querySelector('li[data-level]')).not.toBeNull()
    const cardText = within(card).getByTestId('post-gcode-preview').textContent ?? ''
    expect(cardText).toMatch(/G[01] /)
    // WO-3463: compare the live New UI preview with its editable text surface.
    fireEvent.click(within(card).getByTestId('post-preview-edit'))
    const editor = within(card).getByTestId('post-gcode-editor-text') as HTMLTextAreaElement
    expect(editor.value).toBe(cardText)
    vi.useRealTimers()
  })

  it('Expand opens the full program in a kit window, every line numbered, and closes it', () => {
    const card = openCard()
    fireEvent.click(within(card).getByTestId('post-view-toggle'))
    fireEvent.click(within(card).getByTestId('post-gcode-expand'))
    const win = screen.getByTestId('post-gcode-window')
    expect(win.getAttribute('data-kit')).toBe('Window')
    const body = within(win).getByTestId('gcode-flyout-body')
    const shown = within(card).getByTestId('post-gcode-preview').textContent ?? ''
    const lines = body.querySelectorAll('.ui2-post-gcode-line')
    expect(lines.length).toBe(shown.replace(/\n$/, '').split('\n').length)
    expect(lines[0].querySelector('.ui2-post-gcode-lineno')?.textContent).toBe('1')
    expect(document.querySelector('.gcode-flyout-backdrop')).toBeNull()
  })
})
