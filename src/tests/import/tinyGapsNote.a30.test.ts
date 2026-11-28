// Workflow review A-30: the stepper mount DXF reported '8 gaps closed (largest 0mm)'.
// A largest gap that rounds to 0 at three decimals now says what it was; every
// other gap line is unchanged.
import { describe, expect, it } from 'vitest'
import { formatDxfImportReport, formatSvgImportReport } from '../../lib/import/importGeometryFile'

const dxf = (gapsClosed: number, largestGapMM: number) =>
  formatDxfImportReport({ gapsClosed, largestGapMM, openChains: 0, skipped: [] })

describe('A-30: tiny gaps are named, not "largest 0mm"', () => {
  it('DXF: gaps under 0.001 mm', () => {
    expect(dxf(8, 0.0002)).toBe('8 tiny gaps closed (all under 0.001 mm)')
    expect(dxf(1, 0)).toBe('1 tiny gap closed (all under 0.001 mm)')
    expect(dxf(8, 0.0002)).not.toContain('0mm')
  })
  it('SVG: gaps under 0.001 mm', () => {
    expect(formatSvgImportReport({ gapsClosed: 3, largestGapMM: 0.0004, openChains: 0 } as never))
      .toBe('3 tiny gaps closed (all under 0.001 mm)')
  })
  it('a measurable gap reads exactly as before', () => {
    expect(dxf(1, 0.03)).toBe('1 gap closed (largest 0.03mm)')
    expect(dxf(2, 0.0005)).toBe('2 gaps closed (largest 0.001mm)')
    expect(formatSvgImportReport({ gapsClosed: 1, largestGapMM: 0.04, openChains: 2 } as never))
      .toBe('1 gap closed (largest 0.04mm), 2 chains left open')
  })
})
