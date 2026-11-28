// M9 census, the self-clip rule (the Architect, #571): text an element cuts off itself (its own ellipsis)
// passes ONLY when its full text can be read on hover (data-tooltip, title or aria-label). The same text
// is then seen only inside its own box, so a cut name beside its meta (the Bed row) is not an overlap.
// Negative controls: the same ellipsis with no hover text, or with a hover text that is not the full
// text, is still a clip; two boxes that really cross are still an overlap.
import { chromium, type Browser, type Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { measureLayoutInPage } from './support/layoutCensus'

let browser: Browser
let page: Page
beforeAll(async () => {
  browser = await chromium.launch({ headless: true })
  page = await browser.newPage({ viewport: { width: 800, height: 400 } })
  // esbuild names functions with a __name helper; the census function runs in the page
  await page.addInitScript(() => { (globalThis as { __name?: unknown }).__name = (f: unknown) => f })
}, 60_000) // WO-2745: a hang guard, never a speed limit
afterAll(async () => { await browser?.close() })

const ROW = 'display:flex;align-items:center;gap:8px;width:200px;font:12px/1 sans-serif'
const NAME = 'flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap'
const LONG = 'Bed 1 · Sample hobby router (GRBL) with a long name'

async function census(body: string) {
  await page.setContent(`<!doctype html><body style="margin:0"><div class="ui2-shell">${body}</div></body>`)
  return page.evaluate(measureLayoutInPage, null)
}

describe('the census: self-clipped text', () => {
  it('passes a cut name whose full text is on hover, and does not call it an overlap with its meta', async () => {
    const { measured, findings } = await census(`<div style="${ROW}" data-tooltip="${LONG}"><span style="${NAME}">${LONG}</span><span>1 setup</span></div>`)
    expect(measured).toBeGreaterThan(0)
    expect(findings).toEqual([])
  }, 60_000)

  it('also takes the full text from title or aria-label', async () => {
    for (const attr of ['title', 'aria-label']) {
      const { findings } = await census(`<div style="${ROW}"><span style="${NAME}" ${attr}="${LONG}">${LONG}</span><span>1 setup</span></div>`)
      expect(findings, attr).toEqual([])
    }
  }, 60_000)

  it('NEGATIVE: the same cut name with no hover text is a clip', async () => {
    const { findings } = await census(`<div style="${ROW}"><span style="${NAME}">${LONG}</span><span>1 setup</span></div>`)
    expect(findings).toHaveLength(1)
    expect(findings[0]).toMatch(/^clip: span .*\(ellipsis without the full text in its tooltip\)$/)
  }, 60_000)

  it('NEGATIVE: a hover text that is not the full text does not excuse the cut', async () => {
    const { findings } = await census(`<div style="${ROW}" data-tooltip="Bed 1"><span style="${NAME}">${LONG}</span><span>1 setup</span></div>`)
    expect(findings.some(f => f.startsWith('clip: span'))).toBe(true)
  }, 60_000)

  it('NEGATIVE: text cut with no ellipsis is a clip even with hover text', async () => {
    const { findings } = await census(`<div style="${ROW}" data-tooltip="${LONG}"><span style="flex:1;min-width:0;overflow:hidden;white-space:nowrap">${LONG}</span><span>1 setup</span></div>`)
    expect(findings.some(f => f.startsWith('clip: span'))).toBe(true)
  }, 60_000)

  it('NEGATIVE: text that really runs over its neighbour is still an overlap', async () => {
    const { findings } = await census(`<div style="${ROW}"><span style="flex:1;min-width:0;white-space:nowrap">${LONG}</span><span style="flex:none">1 setup</span></div>`)
    expect(findings.some(f => f.startsWith('overlap:'))).toBe(true)
  }, 60_000)
})

// M9 census, the scrolled-row rule (the Architect, M9 Toolpath and Control): a row scrolled out of
// sight passes ONLY when its nearest clipping ancestor really scrolls (overflow auto or scroll, with
// more content than its box) and the row fits whole in that box once scrolled to.
const SCROLLER = 'width:240px;height:60px;font:12px/20px sans-serif'
const rows = (n: number) => Array.from({ length: n }, (_, i) => `<div style="height:20px;white-space:nowrap">Work offset row ${i + 1}</div>`).join('')

describe('the census: rows scrolled out of a scroller', () => {
  it('passes rows a real scroller holds below its fold', async () => {
    const { measured, findings } = await census(`<div style="${SCROLLER};overflow-y:auto">${rows(8)}</div>`)
    expect(measured).toBeGreaterThan(0)
    expect(findings).toEqual([])
  }, 60_000)

  it('NEGATIVE: the same rows cut by overflow:hidden are clips', async () => {
    const { findings } = await census(`<div style="${SCROLLER};overflow:hidden">${rows(8)}</div>`)
    expect(findings.filter(f => f.startsWith('clip:')).length).toBeGreaterThan(0)
  }, 60_000)

  it('NEGATIVE: a row taller than its scroller is a clip, though the scroller scrolls', async () => {
    const tall = `<div style="width:200px">${'A long line of probing help that wraps. '.repeat(8)}</div>`
    const { findings } = await census(`<div style="${SCROLLER};overflow-y:auto">${tall}${rows(2)}</div>`)
    expect(findings.some(f => f.startsWith('clip: div'))).toBe(true)
  }, 60_000)
})

// M9 census, the down slack (the Architect, #579): only the font's own glyph overhang past a tight
// line-height is allowed; a line cut by a real share of its height is a clip.
describe('the census: lines cut at the top or bottom', () => {
  it('passes a tight line-height whose glyphs only overhang the line box', async () => {
    const { measured, findings } = await census(`<div style="font:12px/1 sans-serif;height:12px;overflow:hidden;white-space:nowrap;width:200px">Tight line</div>`)
    expect(measured).toBeGreaterThan(0)
    expect(findings).toEqual([])
  }, 60_000)

  it('NEGATIVE: a line cut by about 30 % of its height is a clip', async () => {
    // a 20 px line in a 14 px box: 6 px (30 %) of the line is cut off
    const { findings } = await census(`<div style="font:12px/20px sans-serif;height:14px;overflow:hidden;white-space:nowrap;width:200px">Cut line</div>`)
    expect(findings.some(f => f.startsWith('clip: div'))).toBe(true)
  }, 60_000)
})

it('measures a program text scroller inside its own box without overlapping its caption', async () => {
  const { measured, findings } = await census(`<div style="width:240px;overflow:hidden">
    <pre style="height:40px;margin:0;overflow:auto;font:12px/20px monospace">${'G1 X10 Y10\n'.repeat(30)}</pre>
    <span style="display:block;height:20px">Diagnostics</span>
  </div>`)
  expect(measured).toBeGreaterThan(0)
  expect(findings).toEqual([])
}, 60_000)
