// M6 replay (Fable review 11-20 + Architect order): the real app on the simulator route, headed (xvfb-run),
// a UCCNC program T1 M6 / G43 H1 ... T2 M6 / G43 H2, with set tool lengths. The TLO register belongs to the
// geometry route (UCCNC bridge), so the simulator is switched to it after connect (capabilities.gcodeText =
// false), as the WO-2810 staged tests do. Two modes:
//   setter - a fixed tool setter at machine X-20 Y-20 and the tool-change macro flagged for it (the opt-in):
//            the mid-program M6 parks at the setter, measures T2 there and applies its length; one stop.
//   unknown - as manual, with no known tool in the spindle (T0 / nothing reported).
//   unmeasured - no setter, T1 in the spindle with no setter reading: no card, the file loads and runs.
//   manual - no setter defined: load with T6 recorded (another tool) keeps the length in force and says so;
//            the mid-program M6 is the hold "fit T2, set its Z zero"; the script zeros Z there and checks the
//            first G1 Z5 after it lands 5 mm above that zero (one stop, one length).
// Usage: xvfb-run -a node tools/capture/m6-stop-replay.mjs <outDir> [baseUrl] [setter|manual|unknown|unmeasured]
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright'
import { dismissMachineModal, CHROMIUM_CAPTURE_ARGS } from './lib/harness.mjs'

const out = path.resolve(process.argv[2] || 'tools/capture/out/m6-stop-replay')
const baseUrl = process.argv[3] || 'http://127.0.0.1:5199/'
const MODE = process.argv[4] || 'setter'
const SETTER = { x: -20, y: -20 }
fs.mkdirSync(out, { recursive: true })
const PROGRAM = [
  '(M6 stop replay: T1 then T2)', 'G90 G94 G17 G21', 'G54', 'T1 M6', 'G43 H1',
  'G0 X0 Y0 Z15', 'G1 Z5 F600', 'G1 X20 Y0 F600', 'G0 Z15',
  'T2 M6', 'G43 H2', 'G0 X0 Y10 Z15', 'G1 Z5 F600', 'G1 X20 Y10 F600', 'G0 Z15', 'M30', '',
].join('\n')
const programPath = path.join(out, 'm6-replay.nc')
fs.writeFileSync(programPath, PROGRAM)

const log = []
const say = (...a) => { const line = a.map(x => typeof x === 'string' ? x : JSON.stringify(x)).join(' '); log.push(line); console.log(line) }
const browser = await chromium.launch({ headless: false, args: CHROMIUM_CAPTURE_ARGS, ...(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {}) })
const page = await browser.newPage({ viewport: { width: 1680, height: 979 }, deviceScaleFactor: 1 })
page.on('pageerror', e => say('pageerror', e.message))
const state = () => page.evaluate(async () => {
  const { useMachineControl } = await import('/src/store/machineControlStore.ts')
  const s = useMachineControl.getState()
  return {
    activeTool: s.activeTool, tlo: s.tlo, machineState: s.machineState, phase: s.job.phase,
    toolChange: s.toolChange ? { tool: s.toolChange.tool, step: s.toolChange.step } : null,
    g54: s.offsets?.G54 ?? null, wpos: s.wpos, mpos: s.mpos,
  }
})
const consoleLines = () => page.evaluate(async () => {
  const { useMachineControl } = await import('/src/store/machineControlStore.ts')
  return useMachineControl.getState().consoleLines.map(l => `${l.dir} ${l.text}`)
})
const shot = async (tag) => {
  await page.mouse.move(1, 1); await page.waitForTimeout(400)
  await page.screenshot({ path: path.join(out, `${tag}.png`), animations: 'disabled' })
  say('SHOT', tag, await state(), (await page.getByTestId('control-tool-glance').innerText().catch(() => '')).replace(/\s+/g, ' '))
}
try {
  await page.goto(baseUrl)
  await page.waitForFunction(() => !!window.__camStore, null, { timeout: 180000 })
  await dismissMachineModal(page)
  const home = page.getByTestId('ui2-start-window')
  try { await home.waitFor({ state: 'visible', timeout: 10000 }); await home.locator('[data-kit-close]').click() } catch {}
  await page.evaluate(async () => { const { useUiPrefs } = await import('/src/store/uiPrefs.ts'); useUiPrefs.getState().setUiColorMode('dark') })
  await page.getByTestId('ui2-tab-control').click()
  if (await page.getByTestId('control-machine-collapsed-values').count()) await page.getByTestId('control-machine-toggle').click()
  await page.evaluate(async ({ mode, setter }) => {
    const { useCamStore, controlMachine } = await import('/src/store/index.ts')
    const { positionMacroBody } = await import('/src/types/index.ts')
    const st = useCamStore.getState()
    const m = controlMachine ? controlMachine(st) : st.project.machine
    const withSetter = mode === 'setter' ? {
      probing: { ...(m.probing ?? {}), toolSetter: { x: setter.x, y: setter.y, z: -60 } },
      macros: [...(m.macros ?? []).filter((x) => !x.usedForToolChange), {
        id: 'm6-setter', name: 'Tool setter', body: positionMacroBody({ x: setter.x, y: setter.y, z: -5, zFirst: true }),
        usedForToolChange: true,
      }],
      safeZMachine: -2,
    } : { probing: { ...(m.probing ?? {}), toolSetter: undefined }, macros: (m.macros ?? []).filter((x) => !x.usedForToolChange) }
    const next = { ...m, controller: 'uccnc', controllerDefinition: undefined, ...withSetter }
    st.setProjectMachine(next)
    // the park and setter are read from the library record when the machine is in the library
    if (st.machineLibrary.some((x) => x.id === next.id)) useCamStore.getState().updateMachineInLibrary(next.id, next)
  }, { mode: MODE, setter: SETTER })
  await page.getByTestId('control-kind-select').selectOption('simulator')
  await page.getByTestId('control-connect').click()
  await page.getByTestId('control-disconnect').waitFor()
  if (/CLEAR/.test(await page.getByTestId('control-estop').innerText())) await page.getByTestId('control-estop').click()
  await page.getByTestId('control-home').click()
  await page.locator('[data-testid="control-homed-led"].control-led-ok').waitFor({ timeout: 60000 })
  const setup = await page.evaluate(async (mode) => {
    const session = await import('/src/lib/machine/machineSession.ts')
    const ctrl = session.getMachineController()
    ctrl.capabilities.gcodeText = false
    // the cuts are in air: no virtual part, so a setter touch can only meet the setter
    session.setSimulatedPart(null)
    ctrl.setWorkOffset = async (wcs, offset) => {
      ctrl.wco = { ...ctrl.wco, [wcs]: { ...ctrl.wco[wcs], ...offset } }
      return { ok: true, reason: null, offset: { ...ctrl.wco[wcs] } }
    }
    for (const [axis, mm] of [['X', -150], ['Y', -200], ['Z', -60.25]]) session.setWorkOffsetValue('G54', axis, mm)
    const { useMachineToolTable } = await import('/src/store/machineToolTableStore.ts')
    const { useCamStore, controlMachine } = await import('/src/store/index.ts')
    const st = useCamStore.getState()
    const id = (controlMachine ? controlMachine(st) : st.project.machine).id
    const t = useMachineToolTable.getState()
    // the setter readings: T1 the reference, T2 5 mm shorter, T6 2.25 mm shorter
    t.recordProbedZ(id, 1, -30, 1); t.recordProbedZ(id, 2, -35, 1); t.recordProbedZ(id, 6, -32.25, 1); t.setReference(id, 1)
    if (mode === 'unmeasured') t.updateTool(id, 1, { probedMachineZ: null, measuredAt: null })
    return { machine: id, gcodeText: ctrl.capabilities.gcodeText }
  }, MODE)
  say('SETUP', setup)
  await page.waitForTimeout(1500)
  // T6 fitted and its length applied, typed as the operator would
  const mdi = page.getByTestId('control-mdi-input')
  // The simulator models no tool lengths: its setter button sits at the fixed setter XY with its top
  // at the setter reading of the tool being measured, so each touch lands where the real tool's would.
  const READING = { 1: -30, 2: -35, 6: -32.25 }
  const continueCard = async () => {
    const tool = (await state()).toolChange?.tool
    await page.evaluate(async ({ s, z }) => {
      const session = await import('/src/lib/machine/machineSession.ts')
      return session.setSimulatedToolSetter({ x: s.x, y: s.y, topZ: z, diameter: 20 })
    }, { s: SETTER, z: READING[tool] ?? -30 })
    say('CONTINUE ON CARD FOR T' + tool)
    await page.getByTestId('control-tc-continue').click()
    for (let t = 0; t < 120; t++) {
      const n = await state()
      if (n.toolChange === null || n.toolChange.step === 'failed' || (n.toolChange.step === 'awaiting-swap' && n.toolChange.tool !== tool)) break
      await page.waitForTimeout(500)
    }
  }
  const fitted = MODE === 'setter' ? ['T1 M6', 'G43 H1'] : MODE === 'unknown' ? [] : MODE === 'unmeasured' ? ['T1 M6'] : ['T6 M6', 'G43 H6']
  for (const line of fitted) {
    await mdi.fill(line); await mdi.press('Enter'); await page.waitForTimeout(1500)
    if (MODE === 'setter' && (await state()).toolChange?.step === 'awaiting-swap') await continueCard()
  }
  if (MODE === 'unknown') await page.evaluate(async () => {
    const { useMachineControl } = await import('/src/store/machineControlStore.ts')
    useMachineControl.setState({ activeTool: null, toolSetHere: false })
  })
  await shot(`0-${MODE}-${fitted[0]?.split(' ')[0] ?? 'no-known-tool'}-in-spindle`)
  if (MODE !== 'setter') await page.evaluate(async () => (await import('/src/lib/machine/machineSession.ts')).setSimulatedToolSetter(null))
  // machine position trail, so the log shows where the tool went at the change
  const trail = []
  const tracker = setInterval(async () => { try { const n = await state(); trail.push({ m: n.mpos, w: n.wpos, tlo: n.tlo, t: n.activeTool }) } catch {} }, 150)
  const before = await state()
  const linesBefore = (await consoleLines()).length
  await page.getByTestId('control-file-input').setInputFiles(programPath)
  await page.waitForTimeout(3000)
  const atStop = await state()
  say('MOVED BEFORE CARD', JSON.stringify(before.mpos) !== JSON.stringify(atStop.mpos))
  await shot('1-loaded')
  if (MODE === 'unmeasured') {
    // T1 has no setter reading and no setter is defined (Fable 11-20 blocker 1): no card, the
    // length in force stays, and the file runs at the operator's Z zero.
    say('UNMEASURED AT LOAD', { toolChange: (await state()).toolChange, phase: (await state()).phase })
  }
  const run = async () => {
    for (let t = 0; t < 240; t++) {
      const n = await state()
      if (n.phase === 'complete') return n
      if (n.toolChange?.step === 'awaiting-swap' && await page.getByTestId('control-tc-continue').count()) {
        await shot(`3-tool-change-card-T${n.toolChange.tool}`); await continueCard()
      } else if ((n.machineState === 'hold' || n.phase === 'paused' || n.phase === 'ready') && n.toolChange === null
        && await page.getByTestId('control-cyclestart').isEnabled()) {
        const held = (await consoleLines()).slice(-6).join(' | ')
        if (MODE !== 'setter' && /set its Z zero/.test(held) && !zeroed) {
          await shot('3-hold-fit-T2-set-Z-zero')
          // the operator fits T2, jogs down and zeros Z on the part (7 mm lower than where the hold left it)
          await page.evaluate(async () => {
            const session = await import('/src/lib/machine/machineSession.ts')
            const c = session.getMachineController()
            c.jog('Z', -7, 3000)
          })
          await page.waitForTimeout(2000)
          await page.getByTestId('control-zero-z').click()
          await page.waitForTimeout(1200)
          zeroed = await state()
          say('Z ZEROED AT HOLD', zeroed)
          await shot('4-Z-zeroed-with-T2')
          // and raises Z clear again before CYCLE START
          await page.evaluate(async () => {
            const session = await import('/src/lib/machine/machineSession.ts')
            const c = session.getMachineController()
            c.jog('Z', 20, 3000)
          })
          await page.waitForTimeout(2000)
        }
        await page.getByTestId('control-cyclestart').click()
      }
      await page.waitForTimeout(500)
    }
    return state()
  }
  let zeroed = null
  say('RUN END', await run())
  await shot('9-complete')
  clearInterval(tracker)
  const after = await state()
  const xy = trail.filter((p) => p.m).map((p) => `${p.m.x.toFixed(2)},${p.m.y.toFixed(2)},${p.m.z.toFixed(2)} w${p.w?.z?.toFixed(2)} tlo${p.tlo} T${p.t}`)
  fs.writeFileSync(path.join(out, 'trail.txt'), [...new Set(xy)].join('\n') + '\n')
  const atSetter = trail.some((p) => p.m && Math.abs(p.m.x - SETTER.x) < 0.01 && Math.abs(p.m.y - SETTER.y) < 0.01)
  say('REACHED SETTER XY', atSetter)
  if (zeroed) {
    const firstCut = trail.find((p, i) => i > trail.indexOf(trail.find((q) => q.m && zeroed.mpos && q.m.z === zeroed.mpos.z)) && p.w && Math.abs(p.w.z - 5) < 1e-6 && Math.abs(p.w.y - 10) < 1e-6)
    say('SECTION 2 G1 Z5: machine Z', firstCut?.m?.z, 'zero set at machine Z', zeroed.mpos.z, 'difference', firstCut ? +(firstCut.m.z - zeroed.mpos.z).toFixed(4) : null)
  }
  say('G54 BEFORE', before.g54, 'AFTER', after.g54, 'UNTOUCHED', JSON.stringify(before.g54) === JSON.stringify(after.g54))
  const lines = (await consoleLines()).slice(linesBefore)
  fs.writeFileSync(path.join(out, 'console.txt'), lines.join('\n') + '\n')
} catch (e) { if (!e.done) throw e } finally {
  fs.writeFileSync(path.join(out, 'replay.log'), log.join('\n') + '\n')
  await browser.close()
}
