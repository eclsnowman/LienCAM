#!/usr/bin/env node
// Real-app pictures of the whole Control Main view (left and right columns) for the
// heading-buttons card (UI-DESIGN-RULES 6.1). Run once on main and once on the branch:
//
//   PW_CHROMIUM=/opt/pw-browsers/chromium node tools/capture/control-heading-buttons.mjs --out <dir> [--port 5233]
//
// Journey: the toe-clamps sample, sent to Control from Toolpath, simulator connected and homed, six macros. Two states at 1680x979 and 1680x1050,
// DPR 1: "full" (six macros) and "empty" (no macros: main's "Add macros" button), plus the
// pointer on the Machine and Macros headings ("hover-*").
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const args = process.argv.slice(2)
const arg = (name, dflt) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : dflt }
const out = path.resolve(arg('--out', 'control-heading-buttons'))
const port = Number(arg('--port', '5233'))
const sizes = arg('--sizes', '1680x979,1680x1050').split(',')
const PROJECT = path.resolve('examples/02-toe-clamps/toe-clamps.camproject')
mkdirSync(out, { recursive: true })

const { chromium } = await import('playwright')
const { CHROMIUM_CAPTURE_ARGS, dismissMachineModal, closeHomeWindow } = await import('./lib/harness.mjs')
const nav = await import('./lib/newui.mjs')
const { withViteCaptureServer } = await import('./lib/provenance.mjs')

const facts = []
async function shot(page, name) {
  await page.mouse.move(1, 1)
  await page.waitForTimeout(1500)
  await page.screenshot({ path: path.join(out, `${name}.png`), animations: 'disabled' })
  facts.push(await page.evaluate(n => ({
    name: n,
    pageScroll: document.documentElement.scrollHeight > innerHeight + 1 || document.documentElement.scrollWidth > innerWidth + 1,
    headings: [...document.querySelectorAll('.ui2-heading-button, .panel-title')].filter(e => e.getClientRects().length)
      .map(e => e.textContent.trim()),
    addMacros: !!document.querySelector('[data-testid="control-macros-empty"]'),
    operationToggle: document.querySelector('[data-testid="control-operation-toggle"]')?.textContent.trim() ?? null,
  }), name))
  console.log(`${name}.png`)
}

async function journey(page, size) {
  await page.waitForFunction(() => Boolean(window.__camStore), null, { timeout: 180_000 })
  await nav.waitForShell(page)
  await dismissMachineModal(page)
  await page.evaluate(async () => {
    const { useUiPrefs } = await import('/src/store/uiPrefs.ts')
    useUiPrefs.getState().setUiColorMode('dark')
  })
  await nav.openKit(page, PROJECT)
  await nav.waitForToolpaths(page)
  await page.getByTestId('ui2-tab-control').click()
  if (await page.getByTestId('control-machine-collapsed-values').count()) await page.getByTestId('control-machine-toggle').click()
  await page.getByTestId('control-kind-select').selectOption('simulator')
  await page.getByTestId('control-connect').click()
  await page.getByTestId('control-disconnect').waitFor()
  if (/CLEAR/.test(await page.getByTestId('control-estop').innerText())) await page.getByTestId('control-estop').click()
  await page.getByTestId('control-home').click()
  await page.locator('[data-testid="control-homed-led"].control-led-ok').waitFor({ timeout: 60_000 })
  // Then Send to Control from the Toolpath ribbon with Post closed: the active setup loads through Control's
  // Load > Setup, so the program carries its operations; the Control tab opens.
  await nav.enterTab(page, 'toolpath')
  await page.getByTestId('ui2-ribbon-send-to-control').click()
  await nav.waitFor(page, () => nav.tabActive(page, 'control'), { timeout: 60_000, label: 'control tab' })
  await page.getByTestId('control-listing').waitFor({ timeout: 60_000 }).catch(() => {})
  const macros = async () => page.evaluate(async () => {
    const { useMachineActions } = await import('/src/store/machineActionsStore.ts')
    const { controlMachine } = await import('/src/store/index.ts')
    const st = window.__camStore.getState()
    const id = (controlMachine ? controlMachine(st)?.id : st.projectMachine?.id) ?? 'default'
    for (const label of ['Clamp pause', 'Park 1', 'Park 2', 'Park 3', 'Park 4', 'Tool change'])
      useMachineActions.getState().addCustom(id, { id: `cap-${label}`, label, color: 'cyan', lines: ['G4 P0'] })
  })
  await shot(page, `empty-${size}`)
  await macros()
  await shot(page, `full-${size}`)
  // the hover state: the pointer on the Machine heading and on the Macros heading (main: the gear
  // and the pen that did those jobs)
  for (const [id, name] of [['control-controller-setup', 'machine'], ['control-macros-edit', 'macros']]) {
    await page.getByTestId(id).first().hover()
    await page.waitForTimeout(600)
    await page.screenshot({ path: path.join(out, `hover-${name}-${size}.png`), animations: 'disabled' })
    console.log(`hover-${name}-${size}.png`)
  }
}

await withViteCaptureServer({ port, timeoutMs: 180_000 }, async ({ baseUrl }) => {
  const browser = await chromium.launch({ headless: true, args: CHROMIUM_CAPTURE_ARGS, ...(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {}) })
  try {
    for (const size of sizes) {
      const [width, height] = size.split('x').map(Number)
      const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 })
      page.on('pageerror', e => console.log('PAGE ERROR', e.message))
      try {
        await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 120_000 })
        await journey(page, size)
      } finally { await page.close() }
    }
  } finally { await browser.close() }
})
writeFileSync(path.join(out, 'facts.json'), JSON.stringify(facts, null, 2) + '\n')
