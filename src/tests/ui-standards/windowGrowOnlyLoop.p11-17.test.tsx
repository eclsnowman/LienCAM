// @vitest-environment jsdom
//
// P11-17: the New UI sweep recorded "ResizeObserver loop completed with undelivered
// notifications" on Machine overview/spindle and About licences. The kit Window's grow-only
// size stored the integer-rounded offset size; a fractional window (863.5 px) got min-width
// 864 px inside its own resize callback, resized itself in the same frame and looped.
// The kept minimum must be the window's own fractional layout size.
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Window } from '../../components/kit'

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

it('a growing window keeps its fractional layout size, never a rounded-up one', () => {
  let notify: (() => void) | undefined
  vi.stubGlobal('ResizeObserver', class { constructor(cb: () => void) { notify = cb } observe() {} disconnect() {} })
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(864)
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(365)
  const real = window.getComputedStyle.bind(window)
  vi.spyOn(window, 'getComputedStyle').mockImplementation(el => {
    const style = real(el)
    return el instanceof HTMLElement && el.classList.contains('kit-window')
      ? { width: '863.5px', height: '364.25px' } as CSSStyleDeclaration
      : style
  })
  render(<Window open title="About" closeLabel="Close" onClose={() => {}} testId="w"><p>body</p></Window>)
  const frame = screen.getByTestId('w')
  notify?.()
  expect(frame.style.minWidth).toContain('863.5px')
  expect(frame.style.minHeight).toContain('364.25px')
})
