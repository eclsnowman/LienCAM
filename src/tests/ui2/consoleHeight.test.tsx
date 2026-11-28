// @vitest-environment jsdom
//
// Owner 11-22: the open Control console's top edge drags its height like the column edges, the
// height is remembered, and the folded console's chevron points up (the console opens upward).
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useUiPrefs } from '../../store/uiPrefs'
import {
  CONSOLE_HEIGHT_KEY, CONSOLE_HEIGHT_MAX, CONSOLE_HEIGHT_MIN, ConsoleHeightHandle, clampConsoleHeight,
} from '../../ui2/control/RunParts'

const stored = () => useUiPrefs.getState().panelSizes[CONSOLE_HEIGHT_KEY]

function mount(bodyHeight = 120) {
  const body = document.createElement('div')
  Object.defineProperty(body, 'offsetHeight', { value: bodyHeight, configurable: true })
  body.getBoundingClientRect = () => ({ height: bodyHeight, width: 0, x: 0, y: 0, top: 0, left: 0, right: 0, bottom: bodyHeight, toJSON: () => ({}) })
  render(<ConsoleHeightHandle body={() => body} />)
  return screen.getByTestId('ui2-console-height-handle')
}

describe('Control console height handle', () => {
  beforeEach(() => useUiPrefs.getState().resetPanelSize(CONSOLE_HEIGHT_KEY))
  afterEach(cleanup)

  it('is a horizontal separator with a label', () => {
    const h = mount()
    expect(h.getAttribute('role')).toBe('separator')
    expect(h.getAttribute('aria-orientation')).toBe('horizontal')
    expect(h.getAttribute('aria-label')).toBeTruthy()
  })

  it('dragging the top edge up makes the console taller and remembers it', () => {
    const h = mount(120)
    fireEvent.pointerDown(h, { button: 0, clientY: 500, pointerId: 1 })
    act(() => { window.dispatchEvent(new MouseEvent('pointermove', { clientY: 400 })) })
    expect(stored()).toBe(220)
    act(() => { window.dispatchEvent(new MouseEvent('pointerup', { clientY: 400 })) })
    expect(stored()).toBe(220)
  })

  it('a cancelled drag goes back to where it was', () => {
    const h = mount(120)
    fireEvent.pointerDown(h, { button: 0, clientY: 500, pointerId: 1 })
    act(() => { window.dispatchEvent(new MouseEvent('pointermove', { clientY: 300 })) })
    act(() => { window.dispatchEvent(new MouseEvent('pointercancel')) })
    expect(stored()).toBeUndefined()
  })

  it('arrow keys step it; Delete and double-click go back to the layout height', () => {
    const h = mount(120)
    fireEvent.keyDown(h, { key: 'ArrowUp' })
    expect(stored()).toBe(136)
    fireEvent.keyDown(h, { key: 'ArrowDown', shiftKey: true })
    expect(stored()).toBe(CONSOLE_HEIGHT_MIN + 12)
    fireEvent.keyDown(h, { key: 'Delete' })
    expect(stored()).toBeUndefined()
    fireEvent.keyDown(h, { key: 'ArrowUp' })
    fireEvent.doubleClick(h)
    expect(stored()).toBeUndefined()
  })

  it('never goes below or above its bounds', () => {
    expect(clampConsoleHeight(5)).toBe(CONSOLE_HEIGHT_MIN)
    expect(clampConsoleHeight(5000)).toBe(CONSOLE_HEIGHT_MAX)
  })

  it('the folded console expands with an up chevron, the open one folds with a down chevron', () => {
    const src = readFileSync(path.resolve(__dirname, '../../components/machine/ControlPage.tsx'), 'utf8')
    const folded = src.slice(src.indexOf('{consoleCollapsed && ('), src.indexOf('{!consoleCollapsed && <div />}'))
    expect(folded).toContain('<ChevronUp size={13} />')
    expect(folded).not.toContain('ChevronRight')
  })
})
