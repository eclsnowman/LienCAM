// Tool length in the Tool panel (owner 11-18): real-app captures of the Control screen and its
// left column, idle (no program) and with a program that runs in G54 and G55, in the simulator.
// Usage: node tools/capture/tool-length-left.mjs <outDir> [baseUrl]   (SIZES=1680x979,1680x1050)
// The dev server must already run (npx vite --port 5199 --strictPort).
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright'
import { dismissMachineModal, CHROMIUM_CAPTURE_ARGS } from './lib/harness.mjs'

const out = path.resolve(process.argv[2] || 'tools/capture/out/tool-length-left')
const baseUrl = process.argv[3] || 'http://127.0.0.1:5199/'
const repoRoot = path.resolve('.')
const sizes = (process.env.SIZES || '1680x979,1680x1050').split(',').map(s => s.split('x').map(Number))
const program = path.join(repoRoot, 'examples/gcode/03-soft-jaws-grbl.nc') // G54 and G55, for the sample GRBL machine
fs.mkdirSync(out, { recursive: true })

async function closeHome(page) {
  const home = page.getByTestId('ui2-start-window')
  try { await home.waitFor({ state: 'visible', timeout: 10000 }) } catch { return }
  await home.locator('[data-kit-close]').click()
}

const facts = () => {
  const box = el => { const r = el?.getBoundingClientRect(); return r ? [r.x, r.y, r.width, r.height].map(Math.round) : null }
  const over = el => el.scrollHeight > el.clientHeight + 1
  const left = document.querySelector('[data-module="tool"]')?.closest('aside') ?? null
  const tool = document.querySelector('[data-module="tool"]')
  const scrollers = [...document.querySelectorAll('.ui2-control-run *')].filter(el => {
    if (!el.getClientRects().length) return false
    const s = getComputedStyle(el)
    return /auto|scroll/.test(s.overflowY) && over(el)
  }).map(el => el.closest('[data-module]')?.dataset.module ?? el.className.toString().slice(0, 60))
  const toolBox = tool?.getBoundingClientRect()
  return {
    leftColumn: box(left),
    leftOverflowPx: left ? Math.max(0, left.scrollHeight - left.clientHeight) : null,
    toolPanel: box(tool),
    toolFullyOnScreen: toolBox ? toolBox.bottom <= innerHeight && toolBox.top >= 0 : null,
    offsetRows: [...document.querySelectorAll('[data-testid="control-offsets-table"] .control-offsets-row:not(.control-offsets-head)')]
      .map(r => r.querySelector('.control-offsets-label')?.textContent?.trim()),
    toolText: document.querySelector('[data-testid="control-tool-glance"]')?.innerText.replace(/\s+/g, ' ').trim() ?? null,
    toolRows: document.querySelectorAll('.control-tool-list .control-tool-row:not(.control-tool-row-head)').length,
    offsetsFooter: document.querySelector('.control-offsets-meta')?.innerText.replace(/\s+/g, ' ').trim() ?? null,
    scrollers,
  }
}

async function shoot(page, tag, report) {
  await page.mouse.move(1, 1)
  await page.waitForTimeout(500)
  await page.screenshot({ path: path.join(out, `control-${tag}.png`), animations: 'disabled' })
  // the whole left column from its top to the bottom of the window, so the space below shows too
  const aside = await page.locator('[data-module="tool"]').locator('xpath=ancestor::aside[1]').boundingBox()
  const vp = page.viewportSize()
  await page.screenshot({ path: path.join(out, `left-${tag}.png`), animations: 'disabled',
    clip: { x: 0, y: aside.y, width: Math.ceil(aside.x + aside.width + 8), height: vp.height - aside.y } })
  const f = await page.evaluate(facts)
  report.push({ name: tag, ...f })
  console.log(tag, JSON.stringify(f))
}

const browser = await chromium.launch({ headless: true, args: CHROMIUM_CAPTURE_ARGS, ...(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {}) })
const report = []
try {
  for (const [width, height] of sizes) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 })
    page.on('pageerror', e => console.log('pageerror', e.message))
    await page.goto(baseUrl)
    await page.waitForFunction(() => !!window.__camStore, null, { timeout: 180000 })
    await dismissMachineModal(page)
    await closeHome(page)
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
    await page.locator('[data-testid="control-homed-led"].control-led-ok').waitFor({ timeout: 60000 })
    // the operator's own screen, as the Control layout captures: six macros
    await page.evaluate(async () => {
      const { useMachineActions } = await import('/src/store/machineActionsStore.ts')
      const { controlMachine } = await import('/src/store/index.ts')
      const st = window.__camStore.getState()
      const id = (controlMachine ? controlMachine(st)?.id : st.projectMachine?.id) ?? 'default'
      const add = useMachineActions.getState().addCustom
      for (const label of ['Clamp pause', 'Park 1', 'Park 2', 'Park 3', 'Park 4', 'Tool change'])
        add(id, { id: `cap-${label}`, label, color: 'cyan', lines: ['G4 P0'] })
    })
    // a tool in the spindle with a length in force (T6 then M6, so the controller's own T word agrees), and a G55 zero, typed as the operator would in MDI
    const mdi = page.getByTestId('control-mdi-input')
    for (const line of ['T6', 'M6', 'G43.1 Z-12.345', 'G10 L2 P2 X-150 Y-243 Z-60.25']) {
      if (!(await mdi.count())) break
      await mdi.fill(line)
      await mdi.press('Enter')
      await page.waitForTimeout(1200)
    }
    // the default view: no "All" pressed
    await shoot(page, `idle-${width}x${height}`, report)
    await page.getByTestId('control-file-input').setInputFiles(program)
    await page.waitForTimeout(3000)
    // the program's tools as the operator types their setter readings in the Tools tab table, T2 the reference
    await page.getByTestId('control-view-tools').click()
    await page.waitForTimeout(800)
    for (const [tool, z] of [[2, '-40.00'], [3, '-37.50'], [1, '-42.25']]) {
      const cell = page.getByTestId(`control-tool-len-${tool}`)
      if (!(await cell.count())) { console.log('no length cell for', tool); continue }
      await cell.fill(z)
      await cell.press('Enter')
    }
    if (await page.getByTestId('control-tool-ref-2').count()) await page.getByTestId('control-tool-ref-2').click()
    await page.getByTestId('control-view-main').click()
    await page.waitForTimeout(800)
    await shoot(page, `program-g54-g55-${width}x${height}`, report)
    // a system the program does not use, picked in the selector: its row shows too
    if (await page.getByTestId('control-wcs-g57').count()) {
      await page.getByTestId('control-wcs-g57').click()
      await page.waitForTimeout(800)
      await shoot(page, `program-picked-g57-${width}x${height}`, report)
      await page.getByTestId('control-wcs-g54').click()
      await page.waitForTimeout(500)
    }
    if (await page.getByTestId('control-offsets-show-all').count()) {
      await page.getByTestId('control-offsets-show-all').click()
      await shoot(page, `program-all6-${width}x${height}`, report)
      await page.getByTestId('control-offsets-show-active').click()
    }
    await page.close()
  }
} finally {
  await browser.close()
}
fs.writeFileSync(path.join(out, 'facts.json'), JSON.stringify(report, null, 2) + '\n')
