#!/usr/bin/env node
// Plan P2-6 card pictures: Control > Main with a shop's worth of macros, some with long names, on
// this checkout's real app (simulator connected and homed, the toe-clamps program loaded, dark theme).
// Shoots the folded panel and, where the branch has one, the panel after "N more" is pressed.
//
//   PW_CHROMIUM=/opt/pw-browsers/chromium node tools/capture/control-macros-fit.mjs --out <dir>
//        [--sizes 1680x979,1680x1050,3840x2160] [--port 5233]
//
// Writes control-macros-<W>x<H>.png (whole screen), macros-crop-<W>x<H>.png (the Macros card),
// the same with -open after the press, and facts.json (shown, rows, buttons cut short).
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const SAMPLE_GCODE = 'examples/gcode/02-toe-clamps-uccnc.nc'
/** Fourteen macros as a shop names them: the six the reference screens use plus eight more. */
export const SHOP_MACROS = [
  'Clamp pause', 'Park 1', 'Park 2', 'Park 3', 'Park 4', 'Tool change',
  'Dust boot up', 'Dust boot down', 'Vacuum table on', 'Spindle warm-up 5 min',
  'Measure tool length', 'Air blast', 'Front for loading', 'Lights',
]

function parseArgs(argv) {
  const o = { out: null, sizes: ['1680x979'], port: 5233 }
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

async function controlWithMacros(page) {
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
  await page.getByTestId('control-home').click()
  await page.locator('[data-testid="control-homed-led"].control-led-ok').waitFor({ timeout: 60_000 })
  await page.evaluate(async (labels) => {
    const { useMachineActions } = await import('/src/store/machineActionsStore.ts')
    const { controlMachine } = await import('/src/store/index.ts')
    const st = window.__camStore.getState()
    const id = (controlMachine ? controlMachine(st)?.id : st.projectMachine?.id) ?? 'default'
    const add = useMachineActions.getState().addCustom
    const colours = ['cyan', 'cyan', 'cyan', 'cyan', 'cyan', 'cyan', 'amber', 'amber', 'green', 'red', 'cyan', 'green', 'cyan', 'amber']
    // addCustom puts each new button first, so add them last to first
    labels.map((label, i) => [label, i]).reverse().forEach(([label, i]) => add(id, { id: `cap-${label}`, label, color: colours[i] ?? 'cyan', lines: ['G4 P0'] }))
  }, SHOP_MACROS)
  if (await page.getByTestId('control-offsets-show-all').count()) await page.getByTestId('control-offsets-show-all').click()
  await page.getByTestId('control-file-input').setInputFiles(path.resolve(SAMPLE_GCODE))
}

/** What the Macros card shows: buttons on screen, which names are cut short, the card's box. */
function macroFacts() {
  const grid = document.querySelector('[data-testid="control-user-macro-grid"]')
  const card = grid?.closest('[data-module="macros"]') ?? grid?.closest('section')
  const col = grid?.closest('.ui2-control-col-scroll')
  const names = [...(grid?.querySelectorAll('.control-macro-btn:not([data-macro-toggle]) .control-macro-name') ?? [])]
  const box = card?.getBoundingClientRect()
  return {
    shown: names.length,
    cutShort: names.filter((n) => n.scrollWidth > n.clientWidth + 1 && !n.dataset.short).map((n) => n.textContent),
    toggle: grid?.querySelector('[data-macro-toggle]')?.textContent ?? null,
    columnOverflow: col ? Math.max(0, col.scrollHeight - col.clientHeight) : null,
    card: box ? { x: box.x, y: box.y, width: box.width, height: box.height } : null,
  }
}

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
          await controlWithMacros(page)
          const shoot = async (suffix) => {
            await page.mouse.move(1, 1)
            await page.waitForTimeout(1500)
            await page.screenshot({ path: path.join(o.out, `control-macros${suffix}-${size}.png`), animations: 'disabled' })
            const f = await page.evaluate(macroFacts)
            if (f.card) {
              const pad = 8
              await page.screenshot({ path: path.join(o.out, `macros-crop${suffix}-${size}.png`), animations: 'disabled',
                clip: { x: Math.max(0, f.card.x - pad), y: Math.max(0, f.card.y - pad), width: Math.min(width, f.card.width + 2 * pad), height: Math.min(height - Math.max(0, f.card.y - pad), f.card.height + 2 * pad) } })
            }
            facts[`${size}${suffix}`] = f
            console.log(`${size}${suffix}: ${f.shown} shown, toggle ${f.toggle ?? '-'}, cut short [${f.cutShort.join(', ')}], column over ${f.columnOverflow}px`)
          }
          await shoot('')
          const more = page.getByTestId('control-macros-more')
          if (await more.count()) {
            await more.click()
            await shoot('-open')
            await page.getByTestId('control-macros-more').click()
          }
        } finally { await page.close() }
      }
    } finally { await browser.close() }
  })
  writeFileSync(path.join(o.out, 'facts.json'), JSON.stringify(facts, null, 2) + '\n')
}

main().catch((e) => { console.error(e); process.exit(1) })
