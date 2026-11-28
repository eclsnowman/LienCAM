// DRO readout (owner 11-18): real-app captures of the Control screen and a tight crop of its
// Position card, idle and while a program runs in the simulator.
// Usage: node tools/capture/dro-look.mjs <outDir> [baseUrl]   (SIZES=1680x979,1680x1050)
// The dev server must already run (npx vite --port 5199 --strictPort).
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright'
import { dismissMachineModal, CHROMIUM_CAPTURE_ARGS } from './lib/harness.mjs'

const out = path.resolve(process.argv[2] || 'tools/capture/out/dro-look')
const baseUrl = process.argv[3] || 'http://127.0.0.1:5199/'
const repoRoot = path.resolve('.')
const sizes = (process.env.SIZES || '1680x979').split(',').map(s => s.split('x').map(Number))
const looks = ['dro']
fs.mkdirSync(out, { recursive: true })

async function closeHome(page) {
  const home = page.getByTestId('ui2-start-window')
  try { await home.waitFor({ state: 'visible', timeout: 10000 }) } catch { return }
  await home.locator('[data-kit-close]').click()
}

const facts = () => {
  const over = el => el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1
  const scrollers = [...document.querySelectorAll('.ui2-control-run *')].filter(el => {
    if (!el.getClientRects().length) return false
    const s = getComputedStyle(el)
    return (/auto|scroll/.test(s.overflowY) || /auto|scroll/.test(s.overflowX)) && over(el)
  }).map(el => el.closest('[data-module]')?.dataset.module ?? el.className.toString().slice(0, 60))
  // every DRO value must show whole: an input whose text is wider than its box is clipped
  const clipped = [...document.querySelectorAll('input.control-dro-work, input.control-dro-machine')]
    .filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.dataset.testid)
  const work = document.querySelector('input.control-dro-work')
  const s = work ? getComputedStyle(work) : null
  return {
    pageScroll: document.documentElement.scrollHeight > innerHeight || document.documentElement.scrollWidth > innerWidth,
    scrollers, clipped,
    workFont: s ? `${s.fontWeight} ${s.fontSize} ${s.fontFamily}` : null,
    position: (() => { const r = document.querySelector('[data-module="position"]')?.getBoundingClientRect(); return r ? [r.x, r.y, r.width, r.height].map(Math.round) : null })(),
  }
}


async function shoot(page, tag, report) {
  for (const look of looks) {
    await page.mouse.move(1, 1)
    await page.waitForTimeout(400)
    const name = `${look}-${tag}`
    await page.screenshot({ path: path.join(out, `${name}.png`), animations: 'disabled' })
    await page.locator('[data-module="position"]').screenshot({ path: path.join(out, `${name}-position.png`), animations: 'disabled' })
    const f = await page.evaluate(facts)
    report.push({ name, ...f })
    console.log(name, JSON.stringify(f))
  }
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
    // the operator's own screen, as the Control layout captures: six macros, every work offset shown
    await page.evaluate(async () => {
      const { useMachineActions } = await import('/src/store/machineActionsStore.ts')
      const { controlMachine } = await import('/src/store/index.ts')
      const st = window.__camStore.getState()
      const id = (controlMachine ? controlMachine(st)?.id : st.projectMachine?.id) ?? 'default'
      const add = useMachineActions.getState().addCustom
      for (const label of ['Clamp pause', 'Park 1', 'Park 2', 'Park 3', 'Park 4', 'Tool change'])
        add(id, { id: `cap-${label}`, label, color: 'cyan', lines: ['G4 P0'] })
    })
    if (await page.getByTestId('control-offsets-show-all').count()) await page.getByTestId('control-offsets-show-all').click()
    await page.getByTestId('control-file-input').setInputFiles(path.join(repoRoot, 'examples/gcode/02-toe-clamps-uccnc.nc'))
    await page.waitForTimeout(2500)
    await shoot(page, `idle-${width}x${height}`, report)
    if (process.env.RUN_STATE !== '0') {
      await page.getByTestId('control-cyclestart').click()
      await page.waitForTimeout(12000)
      await shoot(page, `running-${width}x${height}`, report)
    }
    await page.close()
  }
} finally {
  await browser.close()
}
fs.writeFileSync(path.join(out, 'facts.json'), JSON.stringify(report, null, 2) + '\n')
