import { describe, expect, it } from 'vitest'
import { isBenignBrowserNotice } from '../../lib/diagnostics'

describe('browser notices that are not crashes', () => {
  it('ignores the ResizeObserver layout notice so a fresh session shows no failure', () => {
    expect(isBenignBrowserNotice('ResizeObserver loop completed with undelivered notifications.')).toBe(true)
    expect(isBenignBrowserNotice('ResizeObserver loop limit exceeded')).toBe(true)
  })
  it('still counts real errors', () => {
    expect(isBenignBrowserNotice('TypeError: x is undefined')).toBe(false)
    expect(isBenignBrowserNotice(undefined)).toBe(false)
  })
})
