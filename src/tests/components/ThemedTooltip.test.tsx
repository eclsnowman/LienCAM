// @vitest-environment jsdom
// ADR-0040: the kit Tooltip owns each control; the Classic document singleton is gone.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Tooltip, TOOLTIP_DELAY_MS } from '../../components/kit/surfaces/tooltip'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks() })

function Harness() {
  return <div data-ui2="">
    <Tooltip text="Toggle stock"><button data-testid="btn-a">A</button></Tooltip>
    <Tooltip text="Rotate the part"><button data-testid="btn-b">B</button></Tooltip>
    <Tooltip text=""><button data-testid="btn-empty">empty</button></Tooltip>
  </div>
}
const tip = () => screen.queryByRole('tooltip')
const advance = (ms = TOOLTIP_DELAY_MS) => act(() => { vi.advanceTimersByTime(ms) })
function shown() {
  render(<Harness />)
  const button = screen.getByTestId('btn-a')
  fireEvent.focus(button)
  expect(tip()?.textContent).toBe('Toggle stock')
  return button
}

describe('New UI kit tooltip', () => {
  it('opens after the single hover delay and renders the full text', () => {
    render(<Harness />)
    fireEvent.mouseEnter(screen.getByTestId('btn-a'))
    advance(TOOLTIP_DELAY_MS - 1)
    expect(tip()).toBeNull()
    advance(1)
    expect(tip()?.textContent).toBe('Toggle stock')
    expect(tip()?.closest('[data-ui2]')).not.toBeNull()
  })
  it('each new control uses the hover delay', () => {
    render(<Harness />)
    fireEvent.mouseEnter(screen.getByTestId('btn-a'))
    advance()
    expect(tip()).not.toBeNull()
    fireEvent.mouseLeave(screen.getByTestId('btn-a'))
    fireEvent.mouseEnter(screen.getByTestId('btn-b'))
    expect(tip()).toBeNull()
    advance()
    expect(tip()?.textContent).toBe('Rotate the part')
  })
  it('leaving cancels a pending tip and closes a visible one', () => {
    render(<Harness />)
    const button = screen.getByTestId('btn-a')
    fireEvent.mouseEnter(button)
    fireEvent.mouseLeave(button)
    advance()
    expect(tip()).toBeNull()
    fireEvent.mouseEnter(button)
    advance()
    expect(tip()).not.toBeNull()
    fireEvent.mouseLeave(button)
    expect(tip()).toBeNull()
  })
  it('empty text never opens a tooltip', () => {
    render(<Harness />)
    fireEvent.mouseEnter(screen.getByTestId('btn-empty'))
    advance()
    fireEvent.focus(screen.getByTestId('btn-empty'))
    expect(tip()).toBeNull()
  })
  it('keyboard focus opens immediately and connects the accessible description', () => {
    const button = shown()
    expect(button.getAttribute('aria-describedby')).toBe(tip()?.id)
    fireEvent.blur(button)
    expect(tip()).toBeNull()
    expect(button.hasAttribute('aria-describedby')).toBe(false)
  })
  it('a mouse press closes the tip and the ensuing focus does not reopen it', () => {
    const button = shown()
    fireEvent.mouseDown(button)
    fireEvent.focus(button)
    expect(tip()).toBeNull()
  })
  it('Escape closes a shown tooltip', () => {
    const button = shown()
    fireEvent.keyDown(button, { key: 'Escape' })
    expect(tip()).toBeNull()
  })
  it('moving the control closes its tip on the next animation frame', () => {
    const button = shown()
    vi.spyOn(button, 'getBoundingClientRect').mockReturnValue({ left: 20, top: 20 } as DOMRect)
    advance(20)
    expect(tip()).toBeNull()
  })
  it('unmount removes the tooltip portal', () => {
    shown()
    cleanup()
    expect(tip()).toBeNull()
  })
})
