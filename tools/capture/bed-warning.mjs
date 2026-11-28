import { runEvidencePath } from '../lib/evidence-paths.mjs'
import { chromium } from 'playwright'
import { readFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'

const phase = process.argv[2] ?? 'after'
const out = runEvidencePath('.test-scratch/src/tests/evidence/bed-warning')
mkdirSync(runEvidencePath(out), { recursive: true })
const browser = await chromium.launch({ headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } })
  await page.goto(process.env.BED_CAPTURE_URL ?? 'http://127.0.0.1:5194/?ui=2')
  await page.waitForFunction(() => !!window.__camStore)
  await page.evaluate(async json => {
    await window.__camStore.getState().loadProjectFromFile(json)
    window.__camStore.setState({ machineChoiceRequired: false })
  }, readFileSync('examples/03-soft-jaws/soft-jaws.camproject', 'utf8'))
  await page.getByTestId('ui2-tab-design').click()
  const model = await page.evaluate(() => window.__camStore.getState().project.modelItems[0].id)
  await page.locator(`[data-testid^="design-home-part-"][data-testid$="-${model}"]`).first().click()
  await page.waitForFunction(() => window.__camStore.getState().workspace === 'part')
  await page.waitForTimeout(3000)
  await page.getByTestId('ui2-tab-setup').click()
  await page.waitForFunction(() => window.__camStore.getState().consoleEvents.some(e => e.message.includes("doesn't fit")))
  const first = await page.getByTestId('ui2-console-pill').innerText()
  await page.getByRole('button', { name: 'New bed', exact: true }).first().click()
  await page.locator('[data-testid^="new-bed-machine-"]').first().click()
  await page.waitForFunction(() => window.__camStore.getState().project.activeBedId === 'bed-2')
  await page.waitForTimeout(1500)
  const second = await page.getByTestId('ui2-console-pill').innerText()
  const path = `${out}/${phase}-1920x1080-bed2.png`
  rmSync(runEvidencePath(path), { force: true })
  await page.screenshot({ path: runEvidencePath(path) })
  if (phase === 'after') assert(!second.includes("doesn't fit"), second)
  else assert(second.includes("doesn't fit"), second)
  await page.getByTestId('bed-workspace-bed-1').click()
  await page.waitForTimeout(400)
  const back = await page.getByTestId('ui2-console-pill').innerText()
  assert(back.includes("doesn't fit"), back)
  writeFileSync(runEvidencePath(`${out}/${phase}-readback.json`), JSON.stringify({ first, second, back }, null, 2))
} finally { await browser.close() }
