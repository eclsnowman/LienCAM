// @vitest-environment jsdom
//
// Codex audit BUG-485: Enter on a focused Cancel approved a destructive
// confirm, because ConfirmModal's window keydown handler resolved true on ANY
// Enter. Enter on a focused button is that button's own activation; the
// dialog-wide Enter shortcut applies only when no control has focus.
// Driven through the real ConfirmModal and the store's requestConfirm.

import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react'
import { ConfirmModal } from '../../ui2/confirm/ConfirmModal'
import { useCamStore } from '../../store'

afterEach(() => {
  if (useCamStore.getState().confirmDialog) act(() => useCamStore.getState().resolveConfirm(false))
  cleanup()
})

function openDeleteConfirm(): { settled: { value: boolean | null } } {
  const settled: { value: boolean | null } = { value: null }
  render(<ConfirmModal />)
  act(() => {
    void useCamStore.getState()
      .requestConfirm({ title: 'Delete model item?', body: 'x', confirmLabel: 'Delete', tone: 'danger' })
      .then((v: boolean) => { settled.value = v })
  })
  return { settled }
}

const flush = () => act(async () => { await Promise.resolve() })

describe('BUG-485 ConfirmModal Enter follows the focused control', () => {
  it('uses kit controls for the three choices, preserving order, initial focus and the alternate result', async () => {
    render(<ConfirmModal />)
    let result: string | null = null
    act(() => {
      void useCamStore.getState().requestConfirmChoice({ title: 'Save changes?', body: 'Unsaved work',
        confirmLabel: 'Save', cancelLabel: 'Cancel', altLabel: 'Discard' }).then(v => { result = v })
    })
    const panel = screen.getByTestId('confirm-dialog')
    expect(panel.getAttribute('data-kit')).toBe('Confirm')
    expect(panel.querySelector('[class*="modal-"]')).toBeNull()
    const choices = [...panel.querySelectorAll('[data-kit="Button"]')]
    expect(choices.map(b => b.textContent)).toEqual(['Discard', 'Cancel', 'Save'])
    expect(document.activeElement).toBe(choices[2])
    const alt = screen.getByTestId('confirm-dialog-alt')
    alt.focus()
    fireEvent.keyDown(alt, { key: 'Enter' })
    await flush()
    expect(result).toBeNull()
    fireEvent.click(alt)
    await flush()
    expect(result).toBe('alt')
  })

  it('keeps inner clicks open, cancels from the backdrop and returns focus for repeated requests', async () => {
    render(<ConfirmModal />)
    const opener = document.createElement('button')
    document.body.append(opener)
    try {
      for (let n = 0; n < 2; n++) {
        opener.focus()
        let promise!: Promise<boolean>
        act(() => { promise = useCamStore.getState().requestConfirm({ title: 'Remove?', tone: 'danger' }) })
        const panel = screen.getByTestId('confirm-dialog')
        expect(panel.getAttribute('data-danger')).toBe('true')
        expect(screen.getByTestId('confirm-dialog-confirm').getAttribute('data-emphasis')).toBe('danger')
        expect(screen.queryByTestId('confirm-dialog-body')).toBeNull()
        fireEvent.mouseDown(panel)
        expect(useCamStore.getState().confirmDialog).not.toBeNull()
        fireEvent.mouseDown(screen.getByTestId('confirm-dialog-backdrop'))
        await expect(promise).resolves.toBe(false)
        expect(document.activeElement).toBe(opener)
      }
    } finally { opener.remove() }
  })

  it('Enter on a focused Cancel never approves; its activation cancels', async () => {
    const { settled } = openDeleteConfirm()
    const cancel = screen.getByTestId('confirm-dialog-cancel')
    cancel.focus()
    fireEvent.keyDown(cancel, { key: 'Enter' })
    await flush()
    expect(settled.value).toBe(null)
    expect(useCamStore.getState().confirmDialog).not.toBe(null)
    // jsdom does not synthesise a button's Enter activation; the browser does.
    fireEvent.click(cancel)
    await flush()
    expect(settled.value).toBe(false)
  })

  it('Enter on the close icon does not approve', async () => {
    const { settled } = openDeleteConfirm()
    // Owner 2026-11-10: confirm now uses the New UI kit's close button.
    const close = screen.getByLabelText('Cancel', { selector: 'button.kit-card-close' })
    fireEvent.keyDown(close, { key: 'Enter' })
    await flush()
    expect(settled.value).toBe(null)
  })

  it('Enter with no control focused still confirms, Escape still cancels', async () => {
    const first = openDeleteConfirm()
    fireEvent.keyDown(screen.getByTestId('confirm-dialog'), { key: 'Enter' })
    await flush()
    expect(first.settled.value).toBe(true)
    cleanup()

    const second = openDeleteConfirm()
    fireEvent.keyDown(screen.getByTestId('confirm-dialog-cancel'), { key: 'Escape' })
    await flush()
    expect(second.settled.value).toBe(false)
  })
})
