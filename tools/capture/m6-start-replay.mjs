// Start tool change replay (owner 11-20: every M6, the file's first one too, does the same tool change;
// the tool in the spindle at a start is unknown). The real app on the simulator, switched to the
// geometry route (UCCNC, capabilities.gcodeText = false) as the WO-2810 staged tests do.
//   setter - a fixed setter at machine X-20 Y-20 and the tool-change macro flagged for it: the first
//            CYCLE START parks there for T1, Continue measures it and the program starts; T2 M6 the same.
//   manual - no macro flagged for tool changes: the first CYCLE START stops with "fit T1, set its Z zero,
//            then press CYCLE START"; the script jogs, zeros Z and presses CYCLE START; T2 M6 the same.
// In both, T1 is recorded in the spindle before the start: the change still runs.
// Usage: xvfb-run -a node tools/capture/m6-start-replay.mjs <outDir> [baseUrl] [setter|manual]
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright'
import { dismissMachineModal, CHROMIUM_CAPTURE_ARGS } from './lib/harness.mjs'

const out = path.resolve(process.argv[2] || 'tools/capture/out/m6-start-replay')
const baseUrl = process.argv[3] || 'http://127.0.0.1:5199/'
const MODE = process.argv[4] || 'setter'
const SETTER = { x: -20, y: -20 }
fs.mkdirSync(out, { recursive: true })
const PROGRAM = [
  '(Start tool change replay: T1 then T2)', 'G90 G94 G17 G21', 'G54', 'T1 M6', 'G43 H1',
  'G0 X0 Y0 Z15', 'G1 Z5 F600', 'G1 X20 Y0 F600', 'G0 Z15',
  'T2 M6', 'G43 H2', 'G0 X0 Y10 Z15', 'G1 Z5 F600', 'G1 X20 Y10 F600', 'G0 Z15', 'M30', '',
].join('\n')
const programPath = path.join(out, 'm6-start.nc')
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
    activeTool: s.activeTool, machineState: s.machineState, phase: s.job.phase,
    toolChange: s.toolChange ? { tool: s.toolChange.tool, step: s.toolChange.step } : null,
    g54: s.offsets?.G54 ?? null, wpos: s.wpos, mpos: s.mpos,
  }
})
const consoleLines = () => page.evaluate(async () => {
  const { useMachineControl } = await import('/src/store/machineControlStore.ts')
  return useMachineControl.getState().consoleLines.map(l => `${l.dir} ${l.text}`)
})
let shots = 0
const shot = async (tag) => {
  await page.mouse.move(1, 1); await page.waitForTimeout(400)
  await page.screenshot({ path: path.join(out, `${shots++}-${tag}.png`), animations: 'disabled' })
  say('SHOT', tag, await state())
}
const READING = { 1: -30, 2: -35 }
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
    if (st.machineLibrary.some((x) => x.id === next.id)) useCamStore.getState().updateMachineInLibrary(next.id, next)
  }, { mode: MODE, setter: SETTER })
  await page.getByTestId('control-kind-select').selectOption('simulator')
  await page.getByTestId('control-connect').click()
  await page.getByTestId('control-disconnect').waitFor()
  if (/CLEAR/.test(await page.getByTestId('control-estop').innerText())) await page.getByTestId('control-estop').click()
  await page.getByTestId('control-home').click()
  await page.locator('[data-testid="control-homed-led"].control-led-ok').waitFor({ timeout: 60000 })
  say('SETUP', await page.evaluate(async () => {
    const session = await import('/src/lib/machine/machineSession.ts')
    const ctrl = session.getMachineController()
    ctrl.capabilities.gcodeText = false
    session.setSimulatedPart(null)
    ctrl.setWorkOffset = async (wcs, offset) => {
      ctrl.wco = { ...ctrl.wco, [wcs]: { ...ctrl.wco[wcs], ...offset } }
      return { ok: true, reason: null, offset: { ...ctrl.wco[wcs] } }
    }
    for (const [axis, mm] of [['X', -150], ['Y', -200], ['Z', -60.25]]) session.setWorkOffsetValue('G54', axis, mm)
    const { useMachineToolTable } = await import('/src/store/machineToolTableStore.ts')
    const { useMachineControl } = await import('/src/store/machineControlStore.ts')
    const { useCamStore, controlMachine } = await import('/src/store/index.ts')
    const st = useCamStore.getState()
    const id = (controlMachine ? controlMachine(st) : st.project.machine).id
    const t = useMachineToolTable.getState()
    t.recordProbedZ(id, 1, -30, 1); t.recordProbedZ(id, 2, -35, 1); t.setReference(id, 1)
    // The app last recorded T1 in the spindle; The owner 11-20: that is not trusted at a start.
    useMachineControl.getState().setActiveTool(1)
    return { machine: id, gcodeText: ctrl.capabilities.gcodeText }
  }))
  if (MODE !== 'setter') await page.evaluate(async () => (await import('/src/lib/machine/machineSession.ts')).setSimulatedToolSetter(null))
  const trail = []
  const tracker = setInterval(async () => { try { const n = await state(); trail.push({ m: n.mpos, t: n.activeTool }) } catch {} }, 150)
  await page.getByTestId('control-file-input').setInputFiles(programPath)
  await page.waitForTimeout(3000)
  await shot('loaded-T1-recorded-in-spindle')
  const before = await state()
  await page.getByTestId('control-cyclestart').click()
  say('FIRST CYCLE START')
  await page.waitForTimeout(2500)
  const zeroAt = async (tool) => {
    await shot(`stop-fit-T${tool}-set-Z-zero`)
    await page.evaluate(async () => (await import('/src/lib/machine/machineSession.ts')).getMachineController().jog('Z', -7, 3000))
    await page.waitForTimeout(2000)
    await page.getByTestId('control-zero-z').click()
    await page.waitForTimeout(1200)
    say(`Z ZEROED WITH T${tool}`, await state())
    await page.evaluate(async () => (await import('/src/lib/machine/machineSession.ts')).getMachineController().jog('Z', 20, 3000))
    await page.waitForTimeout(2000)
  }
  const done = new Set()
  let seen = 0
  for (let t = 0; t < 300; t++) {
    const n = await state()
    if (n.phase === 'complete') break
    const all = await consoleLines()
    const recent = all.slice(seen).join(' | ')
    if (n.toolChange?.step === 'awaiting-swap' && await page.getByTestId('control-tc-continue').count()) {
      if (!done.has(`card${n.toolChange.tool}`)) { done.add(`card${n.toolChange.tool}`); await shot(`card-T${n.toolChange.tool}`) }
      await continueCard()
    } else if (n.toolChange === null && (n.phase === 'ready' || n.phase === 'paused') && await page.getByTestId('control-cyclestart').isEnabled()) {
      const asks = /fit T(\d+), set its Z zero/.exec(recent)
      if (MODE === 'manual' && asks && !done.has(`zero${asks[1]}`)) { done.add(`zero${asks[1]}`); await zeroAt(asks[1]) }
      seen = all.length
      await page.getByTestId('control-cyclestart').click()
    }
    await page.waitForTimeout(500)
  }
  await shot('complete')
  clearInterval(tracker)
  const moved = trail.filter((p) => p.m)
  fs.writeFileSync(path.join(out, 'trail.txt'), [...new Set(moved.map((p) => `${p.m.x.toFixed(2)},${p.m.y.toFixed(2)},${p.m.z.toFixed(2)} T${p.t}`))].join('\n') + '\n')
  say('MOVED BEFORE FIRST CHANGE', JSON.stringify(before.mpos))
  say('REACHED SETTER XY', moved.some((p) => Math.abs(p.m.x - SETTER.x) < 0.01 && Math.abs(p.m.y - SETTER.y) < 0.01))
  say('END', await state())
} catch (e) {
  say('ERROR', e.message)
  await page.screenshot({ path: path.join(out, 'error.png') }).catch(() => {})
} finally {
  fs.writeFileSync(path.join(out, 'console.txt'), (await consoleLines().catch(() => [])).join('\n') + '\n')
  fs.writeFileSync(path.join(out, 'replay.log'), log.join('\n') + '\n')
  await browser.close()
}
