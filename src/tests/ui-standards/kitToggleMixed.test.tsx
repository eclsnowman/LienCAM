// @vitest-environment jsdom
//
// Kit Toggle `mixed` (Architect ruling 11-05, #550/#552: one Toggle shape): a "some but not all"
// value is never shown as checked. Only `on` checks the box; `mixed` alone gives the dash.
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { Toggle } from '../../components/kit'

afterEach(cleanup)

function box(on: boolean, mixed?: boolean): HTMLInputElement {
  render(<Toggle ariaLabel="All" label="All" on={on} mixed={mixed} onChange={() => {}} inputTestId="t" />)
  return document.querySelector('[data-testid="t"]') as HTMLInputElement
}

describe('kit Toggle mixed', () => {
  it('an unknown (mixed) value never renders checked', () => {
    const input = box(false, true)
    expect(input.checked).toBe(false)
    expect(input.indeterminate).toBe(true)
    expect(input.getAttribute('data-state')).toBe('mixed')
  })

  it('on wins over mixed: checked, no dash', () => {
    const input = box(true, true)
    expect(input.checked).toBe(true)
    expect(input.indeterminate).toBe(false)
    expect(input.getAttribute('data-state')).toBe('checked')
  })

  it('mixed false is plain unchecked', () => {
    const input = box(false, false)
    expect(input.checked).toBe(false)
    expect(input.indeterminate).toBe(false)
    expect(input.getAttribute('data-state')).toBe('unchecked')
  })

  it('without mixed the box has no tri-state marker', () => {
    const input = box(false)
    expect(input.indeterminate).toBe(false)
    expect(input.hasAttribute('data-state')).toBe(false)
  })
})
