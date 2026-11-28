// @vitest-environment jsdom
// The owner 2026-11-17 at the machine: "the dro cannot absolutely cannot be wrong ... I don't care if
// the CPU is pegged at 100%". A CPU profile put 58.7% of the Control screen's main thread in
// fitInputText, re-run in full on every DRO value (the DRO remounts its input per value).
// The fit for a DRO cell of the same shape must not measure again.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fitInputText } from '../../ui2/control/fitText'

function droCell(value: string, width = 120): HTMLInputElement {
  const el = document.createElement('input')
  el.className = 'control-dro-work'
  el.value = value
  Object.defineProperty(el, 'clientWidth', { configurable: true, get: () => width })
  Object.defineProperty(el, 'scrollWidth', { configurable: true, get: () => width })
  document.body.appendChild(el)
  return el
}

afterEach(() => { document.body.innerHTML = ''; vi.restoreAllMocks() })

describe('DRO fit cost (11-17 DRO lag)', () => {
  it('a remounted DRO cell with the same width and value length is not measured again', () => {
    const spy = vi.spyOn(window, 'getComputedStyle')
    fitInputText(droCell('12.345'))
    const first = spy.mock.calls.length
    expect(first).toBeGreaterThan(0)
    for (const v of ['12.346', '12.351', '13.002', '99.999']) fitInputText(droCell(v))
    expect(spy.mock.calls.length).toBe(first)
  })

  it('a different cell width is fitted on its own', () => {
    const spy = vi.spyOn(window, 'getComputedStyle')
    fitInputText(droCell('1.000', 140))
    const after = spy.mock.calls.length
    fitInputText(droCell('1.000', 90))
    expect(spy.mock.calls.length).toBeGreaterThan(after)
  })
})
