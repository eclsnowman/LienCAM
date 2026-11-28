#!/usr/bin/env node
// Plan P2-11 pictures and proof: open windows over the Control screen (simulator connected) and
// check that nothing of the 3D view (view buttons, view cube, DRO, panel headers) paints over the
// dimmed backdrop. The owner 11-21: "we still have the assets bleeding through modals".
//
//   PW_CHROMIUM=/opt/pw-browsers/chromium node tools/capture/modal-bleed.mjs --out <dir>
//        [--sizes 1680x979,1680x1050,3840x2160] [--port 5234]
//
// For each window it writes <window>-<W>x<H>.png and records in facts.json every point of the
// view chrome that is still the topmost element (a bleed) instead of the window's backdrop.
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const SAMPLE_GCODE = 'examples/gcode/02-toe-clamps-uccnc.nc'

function parseArgs(argv) {
  const o = { out: null, sizes: ['1680x979'], port: 5234 }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], v = () => argv[++i]
    if (a === '--out') o.out = path.resolve(v())
    else if (a === '--sizes') o.sizes = v().split(',')
    else if (a === '--port') o.port = Number(v())
    else throw new Error(`unknown argument ${a}`)
  }
  if (!o.out) throw new Error('--out <dir> is required')
  return o
}

async function openControl(page) {
  const { dismissMachineModal, closeHomeWindow } = await import('./lib/harness.mjs')
  await page.waitForFunction(() => Boolean(window.__camStore), null, { timeout: 180_000 })
  await dismissMachineModal(page)
  await page.getByTestId('ui2-start-window').waitFor({ timeout: 30_000 }).catch(() => {})
  await closeHomeWindow(page)
  await page.evaluate(async () => {
    const { useUiPrefs } = await import('/src/store/uiPrefs.ts')
    useUiPrefs.getState().setUiColorMode('dark')
  })
  await page.getByTestId('ui2-tab-control').click()
  if (await page.getByTestId('control-machine-collapsed-values').count()) await page.getByTestId('control-machine-toggle').click()
  await page.getByTestId('control-kind-select').selectOption('simulator')
  await page.getByTestId('control-connect').click()
  await page.getByTestId('control-disconnect').waitFor()
  if (/CLEAR/.test(await page.getByTestId('control-estop').innerText())) await page.getByTestId('control-estop').click()
  await page.getByTestId('control-file-input').setInputFiles(path.resolve(SAMPLE_GCODE))
}

/** Every visible element of the view chrome whose centre still wins the hit test over the open
 *  window's backdrop. A window that covers the page leaves this list empty. */
function bleeds() {
  const backdrops = [...document.querySelectorAll('.modal-backdrop, .kit-scrim')]
  const top = backdrops.at(-1)
  if (!top) return { open: false, bleeds: [] }
  const chrome = [
    '.ui2-control-preview-cube', '.kit-viewcube', '.ui2-control-display', '.control-preview-wrap > .kit-showcard',
    '.viewport-toolbar', '.view-cube-wrap', '.kit-card-header', '.control-dro', '[data-testid^="control-dro"]',
    '.ui2-appbar', '.ui2-tabs', 'button',
  ]
  const out = []
  const seen = new Set()
  for (const sel of chrome) {
    for (const el of document.querySelectorAll(sel)) {
      if (seen.has(el) || backdrops.some((b) => b.contains(el))) continue
      seen.add(el)
      const r = el.getBoundingClientRect()
      if (r.width < 4 || r.height < 4) continue
      const x = r.left + r.width / 2, y = r.top + r.height / 2
      if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) continue
      const hit = document.elementFromPoint(x, y)
      if (hit && !backdrops.some((b) => b.contains(hit))) {
        out.push({ el: (el.getAttribute('data-testid') ?? el.className?.toString() ?? el.tagName).slice(0, 60), x: Math.round(x), y: Math.round(y) })
      }
    }
  }
  return { open: true, bleeds: out }
}

const WINDOWS = [
  {
    name: 'edit-macros',
    open: async (page) => { await page.getByTestId('control-macros-edit').first().click(); await page.getByTestId('macro-editor-modal').waitFor() },
  },
  {
    name: 'gamepad-setup',
    open: async (page) => { await page.getByTestId('control-jog-gamepad-gear').first().click(); await page.getByTestId('gamepad-setup-window').waitFor() },
  },
]

async function main() {
  const o = parseArgs(process.argv.slice(2))
  mkdirSync(o.out, { recursive: true })
  const { chromium } = await import('playwright')
  const { CHROMIUM_CAPTURE_ARGS } = await import('./lib/harness.mjs')
  const { withViteCaptureServer } = await import('./lib/provenance.mjs')
  const facts = {}
  await withViteCaptureServer({ port: o.port, timeoutMs: 180_000 }, async ({ baseUrl }) => {
    const browser = await chromium.launch({ headless: true, args: CHROMIUM_CAPTURE_ARGS, ...(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {}) })
    try {
      for (const size of o.sizes) {
        const [width, height] = size.split('x').map(Number)
        const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 })
        try {
          await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 120_000 })
          await openControl(page)
          for (const w of WINDOWS) {
            await w.open(page)
            await page.mouse.move(1, 1)
            await page.waitForTimeout(1500)
            await page.screenshot({ path: path.join(o.out, `${w.name}-${size}.png`), animations: 'disabled' })
            const f = await page.evaluate(bleeds)
            facts[`${w.name}-${size}`] = f
            console.log(`${w.name} ${size}: ${f.bleeds.length} bleed(s) ${f.bleeds.map((b) => b.el).join(' | ')}`)
            await page.keyboard.press('Escape')
            await page.waitForTimeout(300)
          }
        } finally { await page.close() }
      }
    } finally { await browser.close() }
  })
  writeFileSync(path.join(o.out, 'facts.json'), JSON.stringify(facts, null, 2) + '\n')
}

main().catch((e) => { console.error(e); process.exit(1) })
