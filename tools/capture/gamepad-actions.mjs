#!/usr/bin/env node
// Plan P2-13 pictures: Set up gamepad with action buttons (View -> Home all, Menu -> Safe Z, a shop
// macro on the left stick press), on the real app, DPR 1, dark theme, a browser-only simulated Xbox
// pad, nothing pressed. Shoots the window, then the same with one action list open. No machine, no motion.
//
//   PW_CHROMIUM=/opt/pw-browsers/chromium node tools/capture/gamepad-actions.mjs --out <dir>
//        [--sizes 1680x979,1680x1050,3840x2160] [--port 5237]
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

function parseArgs(argv) {
  const o = { out: null, sizes: ['1680x979'], port: 5237 }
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

async function main() {
  const o = parseArgs(process.argv.slice(2))
  mkdirSync(o.out, { recursive: true })
  const { chromium } = await import('playwright')
  const { CHROMIUM_CAPTURE_ARGS, dismissMachineModal, closeHomeWindow } = await import('./lib/harness.mjs')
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
          await page.waitForFunction(() => Boolean(window.__camStore), null, { timeout: 180_000 })
          await dismissMachineModal(page)
          await page.getByTestId('ui2-start-window').waitFor({ timeout: 30_000 }).catch(() => {})
          await closeHomeWindow(page)
          await page.evaluate(async () => {
            const { useUiPrefs } = await import('/src/store/uiPrefs.ts')
            const { standardGamepadJogPrefs } = await import('/src/lib/machine/gamepadJogInput.ts')
            const { useMachineActions } = await import('/src/store/machineActionsStore.ts')
            const { controlMachine } = await import('/src/store/index.ts')
            useUiPrefs.getState().setUiColorMode('dark')
            const st = window.__camStore.getState()
            const id = (controlMachine ? controlMachine(st)?.id : st.projectMachine?.id) ?? 'default'
            useMachineActions.getState().addCustom(id, { id: 'cap-dust-boot-up', label: 'Dust boot up', color: 'cyan', lines: ['G4 P0'] })
            const machine = controlMachine(window.__camStore.getState())
            const macro = (machine.macros ?? []).find((m) => m.name === 'Dust boot up')
            useUiPrefs.getState().setGamepadJog({
              ...standardGamepadJogPrefs(null),
              buttonActions: {
                action1: { input: { kind: 'button', index: 8 }, action: 'homeAll' },
                action2: { input: { kind: 'button', index: 9 }, action: 'safeZ' },
                action3: { input: { kind: 'button', index: 10 }, action: macro ? `macro:${macro.id}` : 'gotoXY0' },
              },
            })
            Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [{
              id: 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)',
              index: 0, connected: true, mapping: 'standard', timestamp: performance.now(),
              axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
            }] })
          })
          await page.getByTestId('ui2-tab-control').click()
          await page.getByTestId('control-jog-gamepad-gear').first().click()
          await page.getByTestId('gamepad-setup-window').waitFor()
          await page.evaluate(() => document.fonts.ready)
          await page.mouse.move(1, 1)
          await page.waitForTimeout(1200)
          await page.screenshot({ path: path.join(o.out, `gamepad-actions-${size}.png`), animations: 'disabled' })
          facts[size] = await page.evaluate(() => {
            const modal = document.querySelector('[data-testid="gamepad-setup-window"]')
            const teach = document.querySelector('[data-testid="gamepad-setup-teach-rows"]')
            const cut = [...modal.querySelectorAll('[data-testid^="gamepad-setup-row-action"] > *')]
              .filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.textContent)
            return {
              teachColumnScrolls: teach.scrollHeight > teach.clientHeight + 1,
              actionCellsCut: cut,
              actionText: [...modal.querySelectorAll('[data-testid^="gamepad-setup-row-action"]')].map((r) => r.textContent),
              pageScroll: document.documentElement.scrollHeight > innerHeight,
            }
          })
          console.log(size, JSON.stringify(facts[size]))
          await page.getByTestId('gamepad-setup-action-action1').click()
          await page.waitForTimeout(500)
          await page.screenshot({ path: path.join(o.out, `gamepad-actions-list-${size}.png`), animations: 'disabled' })
        } finally { await page.close() }
      }
    } finally { await browser.close() }
  })
  writeFileSync(path.join(o.out, 'facts.json'), JSON.stringify(facts, null, 2) + '\n')
}

main().catch((e) => { console.error(e); process.exit(1) })
