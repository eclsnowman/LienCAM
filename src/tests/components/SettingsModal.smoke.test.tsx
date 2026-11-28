// @vitest-environment jsdom
// New UI Settings pages, live persistence and dismissal through the one
// dialog stack. Classic controls and per-window keyboard listeners are gone.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, cleanup, act, fireEvent } from '@testing-library/react'

// jsdom's built-in localStorage is broken under vitest's node launch flags, and
// the Zustand store uses persist() which writes on every set(). Install a
// minimal in-memory Storage shim BEFORE importing the store. Pure test
// scaffolding; no app change.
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

const { SettingsModal } = await import('../support/newUiSurfaces')
const { useCamStore } = await import('../../store')
const { AboutWindow } = await import('../../ui2/about/AboutWindow')
const { useAboutWindow } = await import('../../ui2/home/aboutWindow')
const { APP_VERSION } = await import('../../version')
const { createCommandRegistry, createShortcutManager, dialogStack, installShortcutListener } = await import('../../commands')
let stopKeys: () => void
beforeEach(() => {
  act(() => { useCamStore.getState().closeModal(); useAboutWindow.getState().hide() })
  stopKeys = installShortcutListener(document, createShortcutManager({
    registry: createCommandRegistry(), dialogs: dialogStack, context: () => ({ workspace: 'setup' }),
  }))
})
afterEach(() => { cleanup(); stopKeys(); vi.restoreAllMocks() })

function show() {
  render(<SettingsModal />)
  act(() => useCamStore.getState().openModal('settings'))
}
function page(name: string) {
  const nav = screen.getByTestId('settings2-window').querySelector('nav')!
  fireEvent.click(Array.from(nav.querySelectorAll('button')).find(b => b.textContent?.startsWith(name))!)
}
function pickPreset(value: string) {
  fireEvent.change(screen.getByTestId('settings2-projection-preset').querySelector('select')!, { target: { value } })
}

// Owner 2026-10-31 / ADR-0040: Settings now has pages and joins the one dialog
// stack. Done saves live settings; Enter in a field belongs to that field.
describe('New UI Settings smoke and live settings', () => {
  it('opens and closes across a real closed-to-open render transition', () => {
    render(<SettingsModal />)
    expect(screen.queryByTestId('settings2-window')).toBeNull()
    act(() => useCamStore.getState().openModal('settings'))
    expect(screen.getByTestId('settings2-window')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(screen.queryByTestId('settings2-window')).toBeNull()
  })
  it('opens the Nesting page and commits both stock defaults', () => {
    show()
    page('Nesting')
    for (const [id, value] of [['settings2-stock-thickness', '18'], ['settings2-stock-padding', '3']]) {
      const field = screen.getByTestId(id).querySelector('input')!
      fireEvent.focus(field)
      fireEvent.change(field, { target: { value } })
      fireEvent.blur(field)
    }
    expect(useCamStore.getState().appSettings.defaultStockThicknessMm).toBe(18)
    expect(useCamStore.getState().appSettings.defaultStockPaddingXYMm).toBe(3)
  })
  it('applies Import quality presets and reflects a custom tolerance', () => {
    act(() => useCamStore.getState().setProjectionToleranceDefault(0.02))
    show()
    page('Import and projection')
    const select = () => screen.getByTestId('settings2-projection-preset').querySelector('select')!
    expect(select().value).toBe('standard')
    pickPreset('draft')
    expect(useCamStore.getState().appSettings.projectionToleranceDefault).toBe(0.1)
    act(() => useCamStore.getState().setProjectionToleranceDefault(0.037))
    expect(select().value).toBe('custom')
  })
  it('binds the startup splash toggle to the persisted setting', () => {
    act(() => useCamStore.getState().setShowSplash(true))
    show()
    const toggle = screen.getByTestId('settings2-splash').querySelector('input')!
    expect(toggle.checked).toBe(true)
    fireEvent.click(toggle)
    expect(useCamStore.getState().appSettings.showSplash).toBe(false)
  })
  it('opens the moved About window with the real app version and build identity', () => {
    show()
    page('About')
    expect(useAboutWindow.getState().open).toBe(true)
    expect(screen.queryByTestId('settings2-window')).toBeNull()
    render(<AboutWindow open onClose={() => {}} />)
    expect(screen.getByTestId('about-about').textContent).toContain(APP_VERSION)
    expect(screen.getByTestId('about-about').querySelector('dl')!.textContent).toContain('Build commit')
  })
  it.each(['Done', 'Escape'])('%s closes once and preserves live-applied settings', route => {
    const close = vi.spyOn(useCamStore.getState(), 'closeModal')
    show()
    close.mockClear()
    page('Import and projection')
    pickPreset('fine')
    if (route === 'Done') fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    else fireEvent.keyDown(document, { key: 'Escape' })
    expect(close).toHaveBeenCalledTimes(1)
    expect(useCamStore.getState().appSettings.projectionToleranceDefault).toBe(0.005)
    expect(screen.queryByTestId('settings2-window')).toBeNull()
  })
  it('leaves composing, prevented and consumed keys alone, and routes unclaimed multiline Escape through Done', () => {
    const close = vi.spyOn(useCamStore.getState(), 'closeModal')
    show()
    const textarea = document.createElement('textarea')
    screen.getByTestId('settings2-window').append(textarea)
    fireEvent.keyDown(textarea, { key: 'Escape', isComposing: true })
    textarea.addEventListener('keydown', e => e.preventDefault(), { once: true })
    fireEvent.keyDown(textarea, { key: 'Escape' })
    textarea.addEventListener('keydown', e => e.stopPropagation(), { once: true })
    fireEvent.keyDown(textarea, { key: 'Escape' })
    fireEvent.keyDown(textarea, { key: 'Enter' })
    expect(close).not.toHaveBeenCalled()
    fireEvent.keyDown(textarea, { key: 'Escape' })
    expect(close).toHaveBeenCalledTimes(1)
  })
})
