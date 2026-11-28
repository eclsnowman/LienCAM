// @vitest-environment jsdom
// Retain the live shortcut map and printable download on the New UI Help surface.

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mem = new Map<string, string>()
const memStorage: Storage = {
  get length() { return mem.size },
  clear: () => mem.clear(),
  getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
  key: (i: number) => Array.from(mem.keys())[i] ?? null,
  removeItem: (k: string) => { mem.delete(k) },
  setItem: (k: string, v: string) => { mem.set(k, String(v)) },
}
Object.defineProperty(globalThis, 'localStorage', { value: memStorage, configurable: true })

const { HelpWindow: HelpCenterModal } = await import('../../ui2/help/HelpWindow')
const { openHelpTopic: navigateHelpTopic } = await import('../../help/helpOpen')
const { useCamStore } = await import('../../store')
const { useUiPrefs } = await import('../../store/uiPrefs')
const SELECTED = 'computeOperationToolpath'
const ALL = 'computeAllToolpaths'
const NEWOP = 'openModal:new-operation'
beforeEach(() => {
  mem.clear()
  act(() => {
    useUiPrefs.setState({ commandShortcutOverrides: null })
    useCamStore.setState({ activeModal: null, workspace: 'cam' })
  })
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('Help -> Keyboard shortcuts', () => {
  async function openHelpTopic() {
    act(() => { navigateHelpTopic('keyboard-shortcuts') })
    render(<HelpCenterModal onAbout={() => {}} />)
    await waitFor(() => expect(screen.queryByTestId('cam-shortcut-map')).not.toBeNull())
  }
  const row = (id: string) => screen.getByTestId(`cam-shortcut-map-row-${id}`).textContent ?? ''

  it('shows the map in force, and follows a remap while open', async () => {
    await openHelpTopic()
    expect(row(SELECTED)).toMatch(/G$/)
    expect(row(ALL)).toMatch(/Shift\+G$/)
    expect(row(NEWOP)).toMatch(/N$/)
    act(() => { useUiPrefs.getState().setCamShortcutBinding(SELECTED, { key: 'r', shift: false }) })
    expect(row(SELECTED)).toMatch(/R$/)
    act(() => { useUiPrefs.getState().setCamShortcutBinding(NEWOP, null) })
    expect(row(NEWOP)).toMatch(/Unassigned$/)
  })

  it('downloads the printable text with the current keys and releases the object URL', async () => {
    act(() => { useUiPrefs.getState().setCamShortcutBinding(SELECTED, { key: 'r', shift: false }) })
    await openHelpTopic()
    let blob: Blob | null = null
    const create = vi.fn((b: Blob) => { blob = b; return 'blob:cam-shortcuts' })
    const revoke = vi.fn()
    Object.defineProperty(URL, 'createObjectURL', { value: create, configurable: true, writable: true })
    Object.defineProperty(URL, 'revokeObjectURL', { value: revoke, configurable: true, writable: true })
    const clicked: HTMLAnchorElement[] = []
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { clicked.push(this) })
    fireEvent.click(screen.getByTestId('cam-shortcut-map-download'))
    expect(create).toHaveBeenCalledTimes(1)
    const body = await new Promise<string>((resolve) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.readAsText(blob!)
    })
    expect(body).toMatch(/Generate selected operation: R/)
    expect(body).toMatch(/Generate all toolpaths: Shift\+G/)
    expect(body).toMatch(/New operation: N/)
    expect(clicked[0]?.getAttribute('download')).toMatch(/\.txt$/)
    await waitFor(() => expect(revoke).toHaveBeenCalledWith('blob:cam-shortcuts'))
  })
})
