// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

class StubWorker {
  onmessage: ((event: unknown) => void) | null = null
  onerror: ((event: unknown) => void) | null = null
  postMessage(): void {}
  terminate(): void {}
}

const memory = new Map<string, string>()
const memoryStorage: Storage = {
  get length() { return memory.size },
  clear: () => memory.clear(),
  getItem: (key) => memory.get(key) ?? null,
  key: (index) => Array.from(memory.keys())[index] ?? null,
  removeItem: (key) => { memory.delete(key) },
  setItem: (key, value) => { memory.set(key, String(value)) },
}

vi.stubGlobal('Worker', StubWorker)
Object.defineProperty(globalThis, 'localStorage', { value: memoryStorage, configurable: true })

const { createBlankSketch } = await import('../../lib/sketch/blankSketch')
const { TopToolbar } = await import('../support/newUiSurfaces')
const { useCamStore } = await import('../../store')
const realRedo = useCamStore.getState().redo

afterEach(() => {
  cleanup()
  act(() => {
    useCamStore.setState({ redo: realRedo, activeSketch: null, canRedo: false })
  })
})

describe('SKC-38 CAM sketch Redo control', () => {
  it('sits beside Undo and reflects real sketch redo availability, action, and tooltip', () => {
    const redo = vi.fn()
    act(() => {
      useCamStore.setState({
        workspace: 'cam',
        activeSketch: createBlankSketch('skc38-sketch'),
        canUndo: false,
        canRedo: false,
        redo,
      })
    })

    render(<TopToolbar />)
    // WO-1833 repin: these buttons now carry aria-label = the tooltip string
    // (the accessible name survives app.css hiding the label span at compact
    // widths), so the role-name queries below match the tooltip, not the old
    // span text. Behavior under test is unchanged.
    const undoButton = screen.getByTestId('ui2-undo')
    const redoButton = screen.getByTestId('ui2-redo') as HTMLButtonElement

    expect(redoButton.parentElement!.parentElement).toBe(undoButton.parentElement!.parentElement)
    expect(undoButton.parentElement!.nextElementSibling).toBe(redoButton.parentElement)
    expect(redoButton.getAttribute('aria-disabled')).toBe('true')
    expect(document.getElementById(redoButton.getAttribute('aria-describedby')!)?.textContent).toBe('Nothing to redo')
    fireEvent.click(redoButton)
    expect(redo).not.toHaveBeenCalled()

    act(() => {
      useCamStore.setState({ canRedo: true })
    })
    expect(redoButton.getAttribute('aria-disabled')).toBe('false')
    expect(redoButton.getAttribute('aria-label')).toBe('Redo')

    fireEvent.click(redoButton)
    expect(redo).toHaveBeenCalledTimes(1)
  })
})
