// Owner 11-18 (Control progress row): the time left is a bare countdown, numbers only.
import { describe, expect, it } from 'vitest'
import { formatCountdownMs } from '../../components/machine/RunClock'

describe('formatCountdownMs', () => {
  it('shows minutes and seconds, and hours only when they apply', () => {
    expect(formatCountdownMs(408_000)).toBe('6:48')
    expect(formatCountdownMs(9_000)).toBe('0:09')
    expect(formatCountdownMs(3_784_000)).toBe('1:03:04')
    expect(formatCountdownMs(0)).toBe('0:00')
    expect(formatCountdownMs(-5)).toBe('0:00')
  })
})
