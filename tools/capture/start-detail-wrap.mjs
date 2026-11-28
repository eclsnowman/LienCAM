// Architect 11-14 (1b, the owner 11-04 "one line when it fits, wrap or grow when narrow, never shrink the text"):
// the Start window job card's detail line wraps instead of ending in an ellipsis. Opens the fixture-plate
// sample, opens Main Home > Start, and saves the job card row at 1680x979, DPR 1 (CAPTURE_TAG=before|after).
import { chromium } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'
import { withViteCaptureServer, CHROMIUM_CAPTURE_ARGS } from './lib/harness.mjs'
import { closeBrowserHome } from '../../src/tests/support/newUiBrowser.mjs'

const out = path.resolve(process.env.CAPTURE_OUT || 'docs/planning/evidence/start-detail-wrap')
fs.mkdirSync(out, { recursive: true })
const tag = process.env.CAPTURE_TAG || 'after'
const app = (page, body) => page.evaluate(`(async () => { const load = (m) => import(m); ${body} })()`)
await withViteCaptureServer({ port: 5191, repoRoot: process.cwd(), timeoutMs: 300000, watch: false }, async ({ baseUrl }) => {
  const browser = await chromium.launch({ headless: true, args: CHROMIUM_CAPTURE_ARGS })
  try {
    const page = await browser.newPage({ viewport: { width: 1680, height: 979 }, deviceScaleFactor: 1 })
    await page.addInitScript(() => { try { localStorage.setItem('liencam.ui2.theme', 'dark') } catch { /* private window */ } })
    await page.goto(new URL('?newui=1', baseUrl).href)
    await page.getByTestId('ui2-view').waitFor({ state: 'visible', timeout: 120_000 })
    await closeBrowserHome(page)
    await app(page, `const text = await (await fetch('/examples/01-fixture-plate/fixture-plate.camproject')).text();
      await (await load('/src/lib/projectOpen/actions.ts')).openProjectText(text, 'fixture-plate.camproject')`)
    await page.waitForTimeout(2000)
    await page.keyboard.press('Escape')
    await page.getByTestId('ui2-home').click()
    await page.getByTestId('ui2-home-start').click()
    await page.getByTestId('ui2-start-window').waitFor({ state: 'visible' })
    await page.mouse.move(1, 500)
    await page.waitForTimeout(800)
    const detail = await page.evaluate(() => [...document.querySelectorAll('[data-testid="ui2-start-job"] .ui2-start-card-text small')].map(s => ({ text: s.textContent, cut: s.scrollWidth > s.clientWidth + 1 || s.scrollHeight > s.clientHeight + 1, lines: Math.round(s.getBoundingClientRect().height / 16) })))
    console.log(tag, JSON.stringify(detail))
    await page.screenshot({ path: path.join(out, `${tag}-1680x979.png`) })
    console.log('START DETAIL CAPTURED')
  } finally { await browser.close() }
})
