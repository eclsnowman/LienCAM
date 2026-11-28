// Review A-18: an imported drawing's colour is lifted to read on the view's canvas, keeping its hue.
import { describe, expect, it } from 'vitest'
import { readableOnCanvas } from '../../theme/viewportColors'

const lum = (n: number) => { const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(v => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4 }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] }
const ratio = (a: number, b: number) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05)

describe('A-18: drawing colours readable on the view', () => {
  const dark = 0x0f1318
  it('lifts black on the dark canvas to at least 7:1', () => {
    const shown = readableOnCanvas(0x000000, dark)
    expect(ratio(shown, dark)).toBeGreaterThanOrEqual(7)
  })
  it('keeps a colour that already reads unchanged', () => {
    expect(readableOnCanvas(0x00e5ff, dark)).toBe(0x00e5ff)
  })
  it('keeps the hue of a dark blue while lifting it', () => {
    const shown = readableOnCanvas(0x000080, dark)
    expect(shown & 255).toBeGreaterThan((shown >> 16) & 255)
    expect(ratio(shown, dark)).toBeGreaterThanOrEqual(7)
  })
  it('darkens white on a light canvas', () => {
    const light = 0xf4f6f8
    expect(ratio(readableOnCanvas(0xffffff, light), light)).toBeGreaterThanOrEqual(7)
  })
})
