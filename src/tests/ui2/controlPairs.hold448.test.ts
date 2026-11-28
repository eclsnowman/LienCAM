// Architect hold on #448 (src/tests/evidence/C2-ICONS, "Architect hold"): the Spindle CW/CCW and Mist/Flood
// pairs draw two different kit glyphs in the New UI, and a Control chip that draws a kit glyph keeps a gap
// between the glyph and its label.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { CHROME_GLYPHS } from '../../components/kit/actions/chromeGlyphs'

const src = path.resolve(__dirname, '../..')
const read = (f: string) => readFileSync(path.join(src, f), 'utf8')
const glyphOf = (name: string) => read('components/machine/controlIcons.tsx').match(new RegExp(`export const ${name} = controlIcon\\([^\\n]*'([a-z0-9-]+)'\\)`))?.[1]
const testidUses = (panel: string, testid: string) => panel.slice(panel.indexOf(`data-testid="${testid}"`)).match(/<([A-Z][A-Za-z]+) size=/)?.[1]

describe('Control pairs draw distinct glyphs', () => {
  it.each([['control-spindle-cw', 'control-spindle-ccw'], ['control-coolant-mist', 'control-coolant-flood']])('%s and %s', (a, b) => {
    const panel = read('components/machine/SpindlePanel.tsx')
    const [ga, gb] = [glyphOf(testidUses(panel, a) ?? ''), glyphOf(testidUses(panel, b) ?? '')]
    expect(ga).toBeDefined()
    expect(gb).toBeDefined()
    expect(ga).not.toBe(gb)
    expect(CHROME_GLYPHS[ga!]).not.toBe(CHROME_GLYPHS[gb!])
    expect([ga, gb].filter(g => !(g! in CHROME_GLYPHS))).toEqual([])
  })

  it('a Control chip that draws a kit glyph keeps a gap before its label', () => {
    expect(read('ui2/control/control.css')).toMatch(/\.control-chip-btn:has\(> \.kit-stockswap\)\s*\{\s*column-gap: var\(--sp2\)/)
  })
})
