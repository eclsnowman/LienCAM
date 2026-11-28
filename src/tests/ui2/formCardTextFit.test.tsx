// @vitest-environment jsdom
//
// Clean-UI rule (the owner 11-05, "Am I being too wordy?"): the Form card's status line says what is
// selected, in a few words. How to select (click a point, edge or face; drag a box; Shift adds, Ctrl
// removes) is on the "?" hover beside it, not two always-on lines. The "Form opened" line is short
// enough not to be clipped.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen, within } from '@testing-library/react'
import { InModeCard } from '../../components/model3d/runtime/modeSlot'
import { FormPanel } from '../../components/model3d/form/FormPanel'
import { useFormStore } from '../../form/formStore'
import { textFor } from '../../i18n'
import type { FormSession } from '../../components/model3d/form/useFormSession'

afterEach(() => { cleanup(); useFormStore.setState({ transformMode: 'translate' }) })

const session = { cancel: vi.fn(), finish: vi.fn() } as unknown as FormSession
/** Focus shows a kit tooltip at once; its text is the one the control is described by. */
function tipOf(help: HTMLElement): string {
  act(() => { help.focus() })
  return document.getElementById(help.getAttribute('aria-describedby') ?? '')?.textContent ?? ''
}
const words = (s: string) => s.trim().split(/\s+/).length

describe('Form card: few words on screen, how-to on hover', () => {
  it('the status line is "Nothing selected" and the how-to is on the "?" hover', () => {
    useFormStore.setState({ transformMode: 'translate' })
    render(<InModeCard><FormPanel session={session} /></InModeCard>)
    const status = screen.getByTestId('form-status')
    expect(screen.getByTestId('form-selection').textContent).toBe('Nothing selected')
    // the old always-on sentences are not on screen
    expect(status.textContent).not.toMatch(/click a point|Drag a box/i)
    expect(words(status.textContent ?? '')).toBeLessThanOrEqual(3)
    const help = within(status).getByTestId('form-select-hint')
    expect(help.getAttribute('data-kit')).toBe('FieldHelp')
    const tip = tipOf(help)
    expect(tip).toContain('Move: click a point, edge or face to select it')
    expect(tip).toContain('Drag a box to select many points')
  })

  it('the hover names the mode: Rotate and Scale say how they pick', () => {
    for (const [mode, start] of [['rotate', 'Rotate:'], ['scale', 'Scale:']] as const) {
      useFormStore.setState({ transformMode: mode })
      render(<InModeCard><FormPanel session={session} /></InModeCard>)
      expect(tipOf(screen.getByTestId('form-select-hint'))).toMatch(new RegExp(`^${start}`))
      cleanup()
    }
  })

  it('the "Form opened" line is a few words: drag points, then Finish Form', () => {
    const line = String(textFor('sketch-and-model-workbench')('SolidsWorkbenchPage.formOpened' as never))
    expect(line).toBe('Form: drag points, then Finish Form.')
    expect(words(line)).toBeLessThanOrEqual(6)
  })
})
