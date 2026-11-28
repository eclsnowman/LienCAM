import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { chromium, type Browser } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { ToolDiagram } from '../support/newUiSurfaces'
import type { ToolCoating } from '../../types'

import { tokenCss } from '../../theme/tokens'
const drawingCss = readFileSync('src/ui2/tool-library/toolLibrary.css', 'utf8')
let browser: Browser
beforeAll(async () => { browser = await chromium.launch({ headless: true }) }, 15000)
afterAll(async () => { await browser?.close() })
function contrast(a: string, b: string) {
  const luminance = (value: string) => {
    const channels = value.match(/[\d.]+/g)!.slice(0, 3).map(Number).map(c => {
      c /= 255
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    })
    return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722
  }
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

// Owner 2026-11-04 / ADR-0040: the removed Classic drawing's palette is not the New UI drawing.
// Preserve its readable-ink and two physical silhouettes per cutter contracts on the live drawing.
it.each(['light'])('renders every New UI drawing ink at >= 3:1 in %s', async theme => {
  const coatings: ToolCoating[] = ['none', 'tin', 'ticn', 'tialn', 'dlc', 'zrn']
  const markup = coatings.map(coating => renderToStaticMarkup(<ToolDiagram
    type="drill" diameter={10} shankDiameter={12} overallLength={80} fluteLength={35}
    lengthBelowHolder={50} angleFromAxisDeg={59} coating={coating}
  />)).join('')
  const page = await browser.newPage()
  try {
    await page.setContent(`<style>${tokenCss()}${drawingCss}</style><div data-ui2 data-ui2-theme="${theme}" style="background:var(--panel)">${markup}</div>`)
    const result = await page.evaluate(() => {
      const ground = getComputedStyle(document.querySelector('[data-ui2]')!).backgroundColor
      const inks = [...document.querySelectorAll<SVGElement>('.tl-dw path,.tl-dw polygon,.tl-dw text')].flatMap(el => {
        const style = getComputedStyle(el)
        const color = el.tagName.toLowerCase() === 'text' ? style.fill : style.stroke
        return color === 'none' ? [] : [{ name: el.getAttribute('class'), color }]
      })
      return { ground, inks, drawings: document.querySelectorAll('.tl-dw').length,
        silhouettes: document.querySelectorAll('.tl-dw-shank,.tl-dw-flute').length,
        dimensions: document.querySelectorAll('.tl-dw-value').length }
    })
    expect(result.drawings).toBe(6)
    expect(result.silhouettes).toBe(12)
    expect(result.dimensions).toBe(30)
    expect(result.inks.length).toBeGreaterThan(60)
    for (const { name, color } of result.inks) expect(contrast(color, result.ground), `${name}: ${color} on ${result.ground}`).toBeGreaterThanOrEqual(3)
  } finally { await page.close() }
})
