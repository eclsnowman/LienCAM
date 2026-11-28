// Control QA 11-27 findings 6 and 7, in the real app on its simulator with the LienCNC V2 machine.
// A two-tool file, staged in parts (no G-code interpreter), runs to the T2 change with overrides at feed 120 / rapid 25 / spindle 90, then the
// operator presses Stop/Reset. Shots: the status line's hover after the stop, and the overrides.
// Usage: node tools/capture/stop-reset-qa1127.mjs <outDir> [baseUrl]
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright'
import { dismissMachineModal, CHROMIUM_CAPTURE_ARGS } from './lib/harness.mjs'

const out = path.resolve(process.argv[2] || 'tools/capture/out/stop-reset-qa1127')
const baseUrl = process.argv[3] || 'http://127.0.0.1:5199/'
fs.mkdirSync(out, { recursive: true })
const PROGRAM = [
  '(two tools, no setter)', 'G90 G94 G17 G21', 'G54', 'T1 M6', 'M3 S12000', 'G0 X10 Y10 Z5', 'G1 Z-1 F300', 'G1 X60 F600', 'G0 Z5', 'M5',
  'T2 M6', 'M3 S12000', 'G0 X10 Y20 Z5', 'G1 Z-1 F300', 'G1 X60 F600', 'G0 Z5', 'M5', 'M30', '',
].join('\n')
const programPath = path.join(out, 'two-tools.nc')
fs.writeFileSync(programPath, PROGRAM)

const log = []
const say = (...a) => { const line = a.map(x => typeof x === 'string' ? x : JSON.stringify(x)).join(' '); log.push(line); console.log(line) }
const browser = await chromium.launch({ args: CHROMIUM_CAPTURE_ARGS, ...(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {}) })
const page = await browser.newPage({ viewport: { width: 1680, height: 979 }, deviceScaleFactor: 1 })
page.on('pageerror', e => say('pageerror', e.message))
const state = () => page.evaluate(async () => {
  const { useMachineControl } = await import('/src/store/machineControlStore.ts')
  const { currentOperatorTransport } = await import('/src/lib/machine/operatorTransport.ts')
  const s = useMachineControl.getState()
  const v = currentOperatorTransport()
  return {
    machineState: s.machineState, phase: s.job.phase, activeTool: s.activeTool, overrides: s.overrides,
    toolChange: s.toolChange ? { tool: s.toolChange.tool, step: s.toolChange.step } : null,
    verdict: { enabled: v.cycleStartEnabled, next: v.nextAction },
    bar: document.querySelector('[data-testid="control-next-action-sentence"]')?.textContent ?? null,
  }
})
const mdiRun = async (lines) => {
  const mdi = page.getByTestId('control-mdi-input')
  for (const line of lines) { await mdi.fill(line); await mdi.press('Enter'); await page.waitForTimeout(3000) }
}
const until = async (pred, ms = 90000) => {
  for (let t = 0; t < ms; t += 250) { const s = await state(); if (pred(s)) return s; await page.waitForTimeout(250) }
  throw new Error('timeout ' + JSON.stringify(await state()))
}
let failed = false
try {
  await page.goto(baseUrl)
  await page.waitForFunction(() => !!window.__camStore, null, { timeout: 180000 })
  await page.evaluate(async () => {
    const { createLienCncMachine } = await import('/src/lib/machine/liencncSeed.ts')
    const m = createLienCncMachine()
    const s = window.__camStore.getState()
    s.addMachineToLibrary(m)
    s.setProjectMachine(m)
    window.__camStore.setState({ machineChoiceRequired: false })
  })
  await dismissMachineModal(page)
  const home = page.getByTestId('ui2-start-window')
  try { await home.waitFor({ state: 'visible', timeout: 8000 }); await home.locator('[data-kit-close]').click() } catch {}
  await page.evaluate(async () => { const { useUiPrefs } = await import('/src/store/uiPrefs.ts'); useUiPrefs.getState().setUiColorMode('dark') })
  await page.getByTestId('ui2-tab-control').click()
  await page.getByTestId('control-kind-select').selectOption('simulator')
  await page.getByTestId('control-connect').click()
  await page.getByTestId('control-disconnect').waitFor()
  await page.waitForTimeout(2000)
  if (/CLEAR/.test(await page.getByTestId('control-estop').innerText())) await page.getByTestId('control-estop').click()
  await page.getByTestId('control-home').click()
  await page.locator('[data-testid="control-homed-led"].control-led-ok').waitFor({ timeout: 90000 })
  await page.waitForTimeout(1500)
  say('HOMED', await state())
  // The work offset and T1's length, as the session tests seed them, then the staged-program
  // route (a controller with no G-code interpreter, as the bridge): the file runs in parts and its
  // tool change holds between them - the route finding 6 was seen on.
  await page.evaluate(async () => {
    const session = await import('/src/lib/machine/machineSession.ts')
    const { useMachineToolTable } = await import('/src/store/machineToolTableStore.ts')
    for (const [axis, mm] of [['X', 300], ['Y', 300], ['Z', 60]]) session.setWorkOffsetValue('G54', axis, mm)
    const id = window.__camStore.getState().project.machine.id
    const tools = useMachineToolTable.getState()
    tools.addTool(id, 1); tools.recordProbedZ(id, 1, -100, Date.now()); tools.setReference(id, 1)
  })
  await page.waitForTimeout(1500)
  await page.evaluate(async () => {
    const session = await import('/src/lib/machine/machineSession.ts')
    session.getMachineController().capabilities.gcodeText = false
  })
  await page.getByTestId('control-file-input').setInputFiles(programPath)
  await page.waitForTimeout(3000)
  say('LOADED', await state())
  await page.getByTestId('control-cyclestart').click()
  await page.waitForTimeout(3000)
  say('FIRST START', await state())
  // the overrides the QA run used
  await page.evaluate(async () => {
    const session = await import('/src/lib/machine/machineSession.ts')
    const c = session.getMachineController()
    c.setOverride({ kind: 'feed', to: 'percent', percent: 120 })
    c.setOverride({ kind: 'spindle', to: 'percent', percent: 90 })
  })
  await page.getByTestId('control-ovr-rapid-25').click().catch((e) => say('rapid btn', e.message))
  await page.waitForTimeout(1000)
  if ((await state()).phase !== 'streaming') {
    await until((s) => s.verdict.enabled, 20000)
    await page.getByTestId('control-cyclestart').click()
  }
  await until((s) => s.phase === 'paused' && /held/i.test(s.bar ?? ''), 120000)
  await page.waitForTimeout(1500)
  say('AT T2', await state())
  await page.mouse.move(1, 1)
  await page.screenshot({ path: path.join(out, 'held-at-T2-1680x979.png') })
  await page.getByTestId('control-stop-reset').click()
  await page.waitForTimeout(4000)
  const after = await state()
  say('AFTER STOP', after)
  await page.getByTestId('control-next-action').hover()
  await page.waitForTimeout(900)
  await page.screenshot({ path: path.join(out, 'after-stop-hover-1680x979.png') })
  await page.mouse.move(1, 1); await page.waitForTimeout(500)
  await page.screenshot({ path: path.join(out, 'after-stop-1680x979.png') })
} catch (e) { failed = true; say('ERROR', e.message); await page.screenshot({ path: path.join(out, 'error.png') }).catch(() => {}) } finally {
  const lines = await page.evaluate(async () => {
    const { useMachineControl } = await import('/src/store/machineControlStore.ts')
    return useMachineControl.getState().consoleLines.map(l => `${l.dir} ${l.text}`)
  }).catch(() => [])
  fs.writeFileSync(path.join(out, 'console.txt'), lines.join('\n') + '\n')
  fs.writeFileSync(path.join(out, 'replay.log'), log.join('\n') + '\n')
  await browser.close()
}
process.exitCode = failed ? 1 : 0
