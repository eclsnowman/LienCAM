// @vitest-environment jsdom
//
// The Post card's Output toggle (the owner: "the combiner buttons look ugly and have weird word wrap").
// In the New UI the two halves carry short labels that fit on one line in all four languages,
// the full meaning is in each half's hover tip, the pressed half says so, and pressing a half
// still switches between one combined file and one file per setup. The card's CSS keeps every
// toggle in the card on one line and gives it the full width under its label.
// The classic Post window keeps its own long labels.
// WO-3391 (W3-4) repin (rule 7): the card is now kit parts, so Output is the kit Segmented (the one
// segmented control, spec 6.5): a half is a radio whose aria-checked says it is picked, its tip is the
// kit tooltip on hover, and the kit lays its halves out (nowrap, full width under a stacked label).
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { Project, Setup } from '../../types'
import { installFakeIndexedDB, type FakeIndexedDBHandle } from '../helpers/fakeIndexedDB'

const { useCamStore } = await import('../../store')
const { useUiPrefs } = await import('../../store/uiPrefs')
const { resetDocumentHolder } = await import('../../doc/documentHolder')
const { PostWorkspaceHost } = await import('../../ui2/post/PostSlots')
const { registration: post } = await import('../../ui2/post/registration')
const { browserFrame } = await import('../../ui2/browser/frameState')
const { TOOLTIP_DELAY_MS } = await import('../../components/kit')
const { makeTool, makeOp, makeWcs, makeMachine, makeStock, stampGenerationCurrent } = await import('../post/helpers')

const state = () => useCamStore.getState()

function seedTwoSetups(): void {
  const tool = makeTool()
  const opA = makeOp({ id: 'op-a', toolId: tool.id })
  const opB = makeOp({ id: 'op-b', toolId: tool.id })
  const setupA = { id: 'setup-a', name: 'Setup A', wcs: makeWcs({ id: 'wcs-a', label: 'G54', fixtureOffset: 54 }), stock: makeStock(), operations: [opA], notes: '' }
  const setupB = { id: 'setup-b', name: 'Setup B', wcs: makeWcs({ id: 'wcs-b', label: 'G55', fixtureOffset: 55 }), stock: makeStock(), operations: [opB], notes: '' }
  const project = { ...state().project, name: 'Bracket', machine: makeMachine(), setups: [setupA, setupB], activeSetupId: 'setup-a' }
  stampGenerationCurrent({ ...project, toolLibrary: [tool] } as unknown as Project, setupA as unknown as Setup, opA, tool)
  stampGenerationCurrent({ ...project, toolLibrary: [tool] } as unknown as Project, setupB as unknown as Setup, opB, tool)
  useCamStore.setState({ project, toolLibrary: [tool], consoleEvents: [], consoleReadThroughId: 0 } as never)
}
function Harness() {
  return (
    <div>
      <div data-testid="harness-card"><PostWorkspaceHost /></div>
    </div>
  )
}
/** The kit tooltip a hover over `el` shows. */
async function tipOf(el: HTMLElement): Promise<string> {
  vi.useFakeTimers()
  try {
    fireEvent.mouseEnter(el)
    // Flush the actual kit delay and React update; wall-clock sleep raced paint.
    await act(async () => { await vi.advanceTimersByTimeAsync(TOOLTIP_DELAY_MS) })
    const text = document.querySelector('.kit-tooltip')?.textContent ?? ''
    fireEvent.mouseLeave(el)
    return text
  } finally {
    vi.useRealTimers()
  }
}
/** One half of the Output toggle; a missing half fails at this assertion. */
function half(card: HTMLElement, id: 'post-output-combined' | 'post-output-separate'): HTMLElement {
  const el = within(card).queryByTestId(id)
  expect(el, `the Output toggle has ${id}`).not.toBeNull()
  return el as HTMLElement
}
function openCard() {
  render(<Harness />)
  const spec = (post.commands ?? []).find(c => c.id === 'toolpath.post')
  expect(spec, 'command toolpath.post is registered').toBeDefined()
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
  seedTwoSetups()
})
afterEach(() => { act(() => useUiPrefs.getState().setLanguage('en')); cleanup(); idb.restore() })

const LABELS = {
  en: ['One file', 'Per setup'],
  de: ['Eine Datei', 'Je Aufspannung'],
  es: ['Un archivo', 'Por configuración'],
  fr: ['Un fichier', 'Par montage'],
} as const

describe('Post card Output toggle: short labels, detail in the hover tip', () => {
  it('shows short labels with a hover tip each, and the pressed half says so', async () => {
    const card = openCard()
    const one = half(card, 'post-output-combined')
    const per = half(card, 'post-output-separate')
    expect(one.textContent).toBe('One file')
    expect(per.textContent).toBe('Per setup')
    expect(await tipOf(one)).toBe('All setups in one file')
    expect(await tipOf(per)).toBe('One file per setup')
    // the New UI opens on one file per setup (W5)
    expect(per.getAttribute('aria-checked')).toBe('true')
    expect(one.getAttribute('aria-checked')).toBe('false')
    expect(within(card).queryByText('Separate files (one per setup)')).toBeNull()
    expect(within(card).queryByText('Combined (one file)')).toBeNull()
  })

  it('pressing a half still switches the output', () => {
    const card = openCard()
    const one = half(card, 'post-output-combined')
    fireEvent.click(one)
    expect(one.getAttribute('aria-checked')).toBe('true')
    // Pause between setups only applies to one combined file: it shows again
    expect(within(card).queryByTestId('post-pause-between-setups')).not.toBeNull()
    const per = half(card, 'post-output-separate')
    fireEvent.click(per)
    expect(per.getAttribute('aria-checked')).toBe('true')
    expect(within(card).queryByTestId('post-pause-between-setups')).toBeNull()
  })

  it.each(Object.entries(LABELS))('in %s the labels are the short ones', async (lang, [one, per]) => {
    const card = openCard()
    act(() => useUiPrefs.getState().setLanguage(lang))
    await waitFor(() => {
      expect(half(card, 'post-output-combined').textContent).toBe(one)
      expect(half(card, 'post-output-separate').textContent).toBe(per)
    }, { timeout: 10_000 })
    // the short label stays short (the card fits about 18 characters a half at 1024 x 600)
    expect(one.length).toBeLessThanOrEqual(18)
    expect(per.length).toBeLessThanOrEqual(18)
  })

  it("the card's CSS keeps every toggle's labels on one line, full width under its label", () => {
    const css = readFileSync(path.resolve(__dirname, '../../ui2/post/post.css'), 'utf8')
    const rule = css.match(/\.ui2-post-kit \.kit-segment \{([^}]*)\}/)
    expect(rule, 'the card has a rule for its toggles').not.toBeNull()
    expect(rule![1]).toMatch(/white-space:\s*nowrap/)
    // the Output row puts its label above the toggle (a stacked kit row)
    const card = openCard()
    expect(within(card).getByTestId('post-output-row').getAttribute('data-stacked')).toBe('true')
  })
})

// Owner 2026-11-10: operators choose accessory omissions at Post time, per machine.
describe('Post air cut choices', () => {
  it('resets both omissions on New and Open while retaining them within the project', async () => {
    let card = openCard()
    const spindle = () => within(card).getByTestId('post-no-spindle').querySelector('input')!
    const coolant = () => within(card).getByTestId('post-no-coolant').querySelector('input')!
    const saved = JSON.stringify({ ...state().project, id: 'opened-project', toolLibrary: state().toolLibrary })
    const machine = state().project.machine
    fireEvent.click(spindle())
    fireEvent.click(coolant())
    act(() => state().closeModal())
    act(() => { void post.commands!.find(c => c.id === 'toolpath.post')!.run({ workspace: 'toolpath' }) })
    expect(spindle().checked).toBe(true)
    expect(coolant().checked).toBe(true)
    act(() => state().newProject())
    act(() => seedTwoSetups())
    // Keep the machine identical: project lifetime, not machine identity, owns the reset.
    act(() => state().setProjectMachine(machine))
    cleanup()
    act(() => state().closeModal())
    card = openCard()
    expect(spindle().checked).toBe(false)
    expect(coolant().checked).toBe(false)
    fireEvent.click(spindle())
    fireEvent.click(coolant())
    await act(async () => { await state().loadProjectFromFile(saved) })
    expect(state().project.id).toBe('opened-project')
    expect(spindle().checked).toBe(false)
    expect(coolant().checked).toBe(false)
  })

  it('defaults off and remembers independently per machine across remounts', async () => {
    let card = openCard()
    const spindle = () => within(card).getByTestId('post-no-spindle').querySelector('input')!
    const coolant = () => within(card).getByTestId('post-no-coolant').querySelector('input')!
    expect(spindle().checked).toBe(false)
    expect(coolant().checked).toBe(false)
    fireEvent.click(spindle())
    fireEvent.click(coolant())
    expect(within(card).getByTestId('post-gcode-preview').textContent).toContain('air cut: no spindle, no coolant')
    expect(spindle().checked).toBe(true)
    expect(coolant().checked).toBe(true)
    const { readPostAccessoryChoices } = await import('../../store/postAccessoryPreferences')
    expect(readPostAccessoryChoices()[state().project.machine.id]).toEqual({noSpindle:true,noCoolant:true})
    const original = state().project.machine
    act(() => useCamStore.setState(s => ({project:{...s.project,machine:{...original,id:'other-machine'}}})))
    expect(spindle().checked).toBe(false)
    expect(coolant().checked).toBe(false)
    fireEvent.click(coolant())
    act(() => useCamStore.setState(s => ({project:{...s.project,machine:original}})))
    expect(spindle().checked).toBe(true)
    expect(coolant().checked).toBe(true)
    cleanup()
    act(() => state().closeModal())
    card = openCard()
    expect(spindle().checked).toBe(true)
    expect(coolant().checked).toBe(true)
    act(() => useCamStore.setState(s => ({project:{...s.project,machine:{...original,id:'other-machine'}}})))
    expect(spindle().checked).toBe(false)
    expect(coolant().checked).toBe(true)
  })
})
