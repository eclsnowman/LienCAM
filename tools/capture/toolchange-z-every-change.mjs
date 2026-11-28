// The owner 11-26 (beta safety): every tool change on a machine with no tool setter waits for the new
// tool's Z zero. The real app on its own simulator (the machine a new project opens with, GRBL text
// route), a plain file T1 M6 ... T2 M6: the start asks for T1's Z zero (zeroed with the DRO button),
// then the program runs to T2's change. Shots: the start stop, the T2 change, and what CYCLE START does
// there (it must stay dark until a Z zero is set at the change).
// Usage: node tools/capture/toolchange-z-every-change.mjs <outDir> [baseUrl]
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright'
import { dismissMachineModal, CHROMIUM_CAPTURE_ARGS } from './lib/harness.mjs'

const out = path.resolve(process.argv[2] || 'tools/capture/out/toolchange-z-every-change')
const baseUrl = process.argv[3] || 'http://127.0.0.1:5199/'
fs.mkdirSync(out, { recursive: true })
const PROGRAM = [
  '(two tools, no setter)', 'G90 G94 G17 G21', 'G54', 'T1 M6', 'M3 S12000', 'G0 X10 Y10 Z5', 'G1 Z-1 F300', 'G1 X30 F600', 'G0 Z5', 'M5',
  'T2 M6', 'M3 S12000', 'G0 X10 Y20 Z5', 'G1 Z-1 F300', 'G1 X30 F600', 'G0 Z5', 'M5', 'M30', '',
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
    activeTool: s.activeTool, machineState: s.machineState, phase: s.job.phase,
    toolChange: s.toolChange ? { tool: s.toolChange.tool, step: s.toolChange.step } : null,
    g54z: s.wpos && s.mpos ? +(s.mpos.z - s.wpos.z).toFixed(3) : null, wz: s.wpos?.z, mz: s.mpos?.z,
    verdict: { action: v.action, enabled: v.cycleStartEnabled, next: v.nextAction },
  }
})
const consoleLines = () => page.evaluate(async () => {
  const { useMachineControl } = await import('/src/store/machineControlStore.ts')
  return useMachineControl.getState().consoleLines.map(l => `${l.dir} ${l.text}`)
})
const shot = async (tag) => {
  await page.mouse.move(1, 1); await page.waitForTimeout(400)
  await page.screenshot({ path: path.join(out, `${tag}.png`), animations: 'disabled' })
  say('SHOT', tag, await state(), 'button enabled', await page.getByTestId('control-cyclestart').isEnabled())
}
const mdiRun = async (lines) => {
  const mdi = page.getByTestId('control-mdi-input')
  for (const line of lines) { await mdi.fill(line); await mdi.press('Enter'); await page.waitForTimeout(2500) }
}
const until = async (pred, ms = 60000) => {
  for (let t = 0; t < ms; t += 200) { const s = await state(); if (pred(s)) return s; await page.waitForTimeout(200) }
  throw new Error('timeout ' + JSON.stringify(await state()))
}
let failed = false
try {
  await page.goto(baseUrl)
  await page.waitForFunction(() => !!window.__camStore, null, { timeout: 180000 })
  await dismissMachineModal(page)
  const home = page.getByTestId('ui2-start-window')
  try { await home.waitFor({ state: 'visible', timeout: 10000 }); await home.locator('[data-kit-close]').click() } catch {}
  await page.evaluate(async () => { const { useUiPrefs } = await import('/src/store/uiPrefs.ts'); useUiPrefs.getState().setUiColorMode('dark') })
  await page.getByTestId('ui2-tab-control').click()
  await page.getByTestId('control-kind-select').selectOption('simulator')
  await page.getByTestId('control-connect').click()
  await page.getByTestId('control-disconnect').waitFor()
  await page.waitForTimeout(2000)
  if (/CLEAR/.test(await page.getByTestId('control-estop').innerText())) await page.getByTestId('control-estop').click()
  await page.getByTestId('control-home').click()
  await page.locator('[data-testid="control-homed-led"].control-led-ok').waitFor({ timeout: 60000 })
  const info = await page.evaluate(async () => {
    const session = await import('/src/lib/machine/machineSession.ts')
    return { needsZ: session.toolChangeNeedsZZero(), gcodeText: session.getMachineController().capabilities.gcodeText }
  })
  say('SETUP', info)
  await mdiRun(['G53 G0 X-200 Y-200', 'G10 L20 P1 X0 Y0'])
  await page.getByTestId('control-file-input').setInputFiles(programPath)
  await page.waitForTimeout(3000)
  await page.getByTestId('control-cyclestart').click()
  await page.waitForTimeout(1500)
  await shot('1-start-asks-T1-zero')
  // the operator touches T1 off on the part, 60 mm down
  await mdiRun(['G53 G0 Z-60'])
  await page.getByTestId('control-zero-z').click()
  await page.waitForTimeout(1500)
  await mdiRun(['G53 G0 Z-40'])
  await page.waitForTimeout(1500)
  await page.getByTestId('control-cyclestart').click()
  const t2 = await until((s) => s.machineState === 'hold' && s.activeTool === 1 && s.phase !== 'complete', 60000)
  await page.waitForTimeout(1500)
  await shot('2-held-at-T2')
  const atT2 = await state()
  say('AT T2', atT2)
  if (process.env.TCZ_DEBUG) say('DEBUG', await page.evaluate(async () => {
    const session = await import('/src/lib/machine/machineSession.ts')
    const ot = await import('/src/lib/machine/operatorTransport.ts')
    const input = ot.currentOperatorTransportInput()
    return { needs: session.toolChangeNeedsZZero(), programHold: input.programHold ?? null, toolChange: input.toolChange,
      hasText: input.programText !== null, holdsSeen: input.holdsSeen, manual: input.manualToolChangeZ,
      owed: session.manualToolChangeZOwed({ line: 11, tool: 2 }, input.programText, false) }
  }))
  if (atT2.verdict.enabled) {
    failed = true
    say('GAP: CYCLE START is lit at T2 with no new Z zero')
    await page.getByTestId('control-cyclestart').click()
    let minZ = Infinity
    for (let t = 0; t < 60; t++) { const s = await state(); if (s.wz < -0.5 && s.mz < minZ) minZ = s.mz; if (s.phase === 'complete') break; await page.waitForTimeout(250) }
    say('T2 CUT AT MACHINE Z', minZ, 'on G54 Z', (await state()).g54z)
    await shot('3-pressed-T2-cut-on-old-zero')
  } else {
        await shot('3a-T2-dark-before-zero')
    // a press does nothing: the program stays at the change
    await page.getByTestId('control-cyclestart').click({ force: true }).catch(() => {})
    await page.waitForTimeout(1000)
    say('PRESSED WHILE DARK', await state())
    // the operator fits T2 and jogs one step down onto the part (the jog takes the kept stop), then zeros Z
    if (await page.getByTestId('control-jog-step-mode').count()) await page.getByTestId('control-jog-step-mode').click().catch(() => {})
    await page.getByTestId('control-jog-z-minus').click()
    await until((st) => st.machineState === 'idle', 20000)
    await page.waitForTimeout(800)
    say('JOGGED', await state())
    await page.getByTestId('control-zero-z').click()
    await page.waitForTimeout(2000)
    await shot('3-T2-zero-set')
    await until((st) => st.verdict.enabled, 20000)
    await page.getByTestId('control-cyclestart').click()
    let minZ = Infinity
    for (let t = 0; t < 120; t++) { const s = await state(); if (s.wz < -0.5 && s.mz < minZ) minZ = s.mz; if (s.phase === 'complete') break; await page.waitForTimeout(250) }
    say('T2 CUT AT MACHINE Z', minZ, 'on G54 Z', (await state()).g54z)
    await shot('4-complete')
  }
} catch (e) { failed = true; say('ERROR', e.message) } finally {
  fs.writeFileSync(path.join(out, 'console.txt'), (await consoleLines().catch(() => [])).join('\n') + '\n')
  fs.writeFileSync(path.join(out, 'replay.log'), log.join('\n') + '\n')
  await browser.close()
}
process.exitCode = failed ? 1 : 0
