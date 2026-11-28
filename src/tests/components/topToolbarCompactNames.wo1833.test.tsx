// @vitest-environment jsdom
import { describe, it, expect, afterEach } from 'vitest'
import { act, render, screen, cleanup } from '@testing-library/react'

// jsdom's built-in localStorage is broken under vitest's node launch flags and
// the Zustand store persists on every set(). Install an in-memory Storage shim
// BEFORE importing the store (same pattern as appHeaderBrand.wo268.test.tsx).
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

const { TopToolbar } = await import('../support/newUiSurfaces')
const { useCamStore } = await import('../../store')

const injectedStyles: HTMLStyleElement[] = []
function injectCss(css: string): void {
  const style = document.createElement('style')
  style.textContent = css
  document.head.appendChild(style)
  injectedStyles.push(style)
}

afterEach(() => {
  cleanup()
  injectedStyles.splice(0).forEach((s) => s.remove())
  act(() => { useCamStore.setState({ canRedo: false, canUndo: false }) })
})

const COMMANDS = ['ui2-save', 'ui2-undo', 'ui2-redo', 'ui2-open-settings', 'ui2-help-menu'] as const
function toolbarButtons() { return COMMANDS.map(id => screen.getByTestId(id)) }

describe('WO-1833: New UI app bar accessible names', () => {
  it('names every icon command without relying on visible content', () => {
    render(<TopToolbar />)
    for (const button of toolbarButtons()) {
      const name = button.getAttribute('aria-label')
      expect(name).toBeTruthy()
      expect(screen.getByRole('button', { name: name! })).toBe(button)
    }
  })
  it('keeps those names when compact labels are hidden', () => {
    render(<TopToolbar />)
    injectCss('.ui2-appbar button span { display: none; }')
    for (const button of toolbarButtons()) {
      expect(screen.getByRole('button', { name: button.getAttribute('aria-label')! })).toBe(button)
    }
  })
  it('control: a hidden content-only label has no accessible name', () => {
    render(<button data-testid="fixture"><span className="fixture-label">FixtureLabel</span></button>)
    injectCss('.fixture-label { display: none; }')
    expect(getComputedStyle(screen.getByTestId('fixture').querySelector('span')!).display).toBe('none')
    expect(screen.queryByRole('button', { name: 'FixtureLabel' })).toBeNull()
  })
  it('keeps the Redo name stable while its availability follows history', () => {
    act(() => useCamStore.setState(s => ({ workspace: 'cam', viewer: { ...s.viewer, mode: 'toolpath' }, canRedo: false })))
    render(<TopToolbar />)
    const redo = screen.getByTestId('ui2-redo')
    const name = redo.getAttribute('aria-label')
    expect(redo.getAttribute('aria-disabled')).toBe('true')
    act(() => useCamStore.setState({ canRedo: true }))
    expect(redo.getAttribute('aria-disabled')).not.toBe('true')
    expect(redo.getAttribute('aria-label')).toBe(name)
  })
})
