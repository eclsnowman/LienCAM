#!/usr/bin/env node
// Plan P2-12 pictures: the Set up gamepad window on the real app, DPR 1, dark theme, before and after
// the contrast change. Two states: asleep (no pad seen yet, what the owner sees on opening it) and awake
// (a browser-only simulated Xbox pad, nothing pressed). No machine, no motion.
//
//   PW_CHROMIUM=/opt/pw-browsers/chromium node tools/capture/gamepad-contrast.mjs --out <dir>
//        [--sizes 1680x979,1680x1050,3840x2160] [--port 5236]
import { mkdirSync } from 'node:fs'
import path from 'node:path'

function parseArgs(argv) {
  const o = { out: null, sizes: ['1680x979'], port: 5236 }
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

const PAD = () => Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [{
  id: 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)',
  index: 0, connected: true, mapping: 'standard', timestamp: performance.now(),
  axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
}] })

async function main() {
  const o = parseArgs(process.argv.slice(2))
  mkdirSync(o.out, { recursive: true })
  const { chromium } = await import('playwright')
  const { CHROMIUM_CAPTURE_ARGS, dismissMachineModal, closeHomeWindow } = await import('./lib/harness.mjs')
  const { withViteCaptureServer } = await import('./lib/provenance.mjs')
  await withViteCaptureServer({ port: o.port, timeoutMs: 180_000 }, async ({ baseUrl }) => {
    const browser = await chromium.launch({ headless: true, args: CHROMIUM_CAPTURE_ARGS, ...(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {}) })
    try {
      for (const state of ['asleep', 'awake']) {
        for (const size of o.sizes) {
          const [width, height] = size.split('x').map(Number)
          const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 })
          try {
            await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 120_000 })
            await page.waitForFunction(() => Boolean(window.__camStore), null, { timeout: 180_000 })
            await dismissMachineModal(page)
            await page.getByTestId('ui2-start-window').waitFor({ timeout: 30_000 }).catch(() => {})
            await closeHomeWindow(page)
            await page.evaluate(async () => {
              const { useUiPrefs } = await import('/src/store/uiPrefs.ts')
              useUiPrefs.getState().setUiColorMode('dark')
            })
            if (state === 'awake') await page.evaluate(PAD)
            await page.getByTestId('ui2-tab-control').click()
            await page.getByTestId('control-jog-gamepad-gear').first().click()
            await page.getByTestId('gamepad-setup-window').waitFor()
            await page.evaluate(() => document.fonts.ready)
            await page.mouse.move(1, 1)
            await page.waitForTimeout(1200)
            await page.screenshot({ path: path.join(o.out, `gamepad-${state}-${size}.png`), animations: 'disabled' })
            console.log(`gamepad-${state}-${size}.png`)
          } finally { await page.close() }
        }
      }
    } finally { await browser.close() }
  })
}

main().catch((e) => { console.error(e); process.exit(1) })
