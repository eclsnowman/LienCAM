// @vitest-environment jsdom
//
// WO-2810 (Operator 10-14): "on run from line we should run from the line ... we
// can have a notification to inform them they would need to do a tool change
// if it's last known state is with a different tool ... We can inform and pause
// for confirmations they understand, but we don't want hard blockers. Part of
// that pop-up could ask them whether they want to run the tool change sequence
// prior to starting from that point."
//
// The production Program panel on the simulator, through both doors: GRBL's
// text door and the staged file door a UCCNC definition takes. Per case: the
// pop-up's text and choices, and what the machine was handed and ran.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'

const memory = new Map<string, string>()
const storage: Storage = {
  get length() { return memory.size },
  clear: () => memory.clear(),
  getItem: (key) => memory.get(key) ?? null,
  key: (index) => [...memory.keys()][index] ?? null,
  removeItem: (key) => { memory.delete(key) },
  setItem: (key, value) => { memory.set(key, String(value)) },
}
Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true })

const { useCamStore } = await import('../../store')
const { ProgramPanel } = await import('../../components/machine/ProgramPanel')
const { ControlTransportBar } = await import('../../components/machine/ControlTransportBar')
const { useMachineActions } = await import('../../store/machineActionsStore')
const { useMachineControl } = await import('../../store/machineControlStore')
const { useMachineToolTable } = await import('../../store/machineToolTableStore')
const { executeOperatorCycleStart } = await import('../../lib/machine/operatorTransport')
const { positionMacroBody } = await import('../../types')
const {
  __resetEstopInterlockForTest,
  cancelGuidedToolChange,
  connectMachine,
  disconnectMachine,
  getMachineController,
  loadGcodeTextToolpathProgram,
  loadMachineProgram,
  armProgramFromLine,
  pathFidelityReport,
  setWorkOffsetValue,
  setSimulatedPart,
} = await import('../../lib/machine/machineSession')

/** The owner 11-20: the run-from box keeps its title; what the start does first is said in the console. */
const lastRx = (prefix: string) => [...useMachineControl.getState().consoleLines].reverse()
  .find((l) => l.dir === 'rx' && l.text.startsWith(prefix))?.text ?? ''
const runFromSaid = () => lastRx(`Run from line ${LINE}:`)
/** The prelude commands, as the console line after "First:" says them. */
const preludeSaid = () => lastRx('Resume position').split('First:')[1]?.trim() ?? ''

const MACHINE_ID = 'wo2810-simulator'
const PARK = { id: 'm6-pad', label: 'Fixed tool probe', x: 5, y: 5, z: -2 }
// T1 cuts lines 3-4; the T2 M6 on line 5 fits T2 for lines 6-7.
const PROGRAM = ['G21 G90 G54', 'T1 M6', 'G0 X10 Z-1', 'G1 X15 F300', 'T2 M6', 'G0 X20 Z-1', 'G1 X25 F300', 'M30'].join('\n')
const LINE = 7

type Route = 'text' | 'staged'

function configureMachine(route: Route): void {
  const machine = useCamStore.getState().project.machine
  useCamStore.getState().setProjectMachine({
    ...machine,
    id: MACHINE_ID,
    name: 'WO-2810 simulator',
    controller: route === 'staged' ? 'uccnc' : 'grbl',
    controllerDefinition: undefined,
    unsentSettings: undefined,
    travel: { x: 800, y: 800, z: 200 },
    rapidRate: 60000,
    homeConvention: {
      x: { homesToward: 'min', machineZeroAt: 'min' },
      y: { homesToward: 'min', machineZeroAt: 'min' },
      z: { homesToward: 'max', homePositionMm: 129.1 },
    },
    macros: [{
      id: PARK.id,
      name: PARK.label,
      body: positionMacroBody({ x: PARK.x, y: PARK.y, z: PARK.z, zFirst: true }),
      usedForToolChange: true,
    }],
    safeZMachine: PARK.z,
  })
}

async function advance(ms: number): Promise<void> {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms) })
}

function evidence(name: string, value: unknown): void {
  if (process.env.WRITE_EVIDENCE !== '1') return
  const directory = join(process.cwd(), '.test-scratch/src/tests/evidence/WO-2810')
  mkdirSync(directory, { recursive: true })
  writeFileSync(join(directory, name), `${JSON.stringify(value, null, 2)}\n`)
}

/** What the machine was handed: every load, with its prelude when it has one. */
function recordLoads() {
  const ctrl = getMachineController() as unknown as Record<string, (...args: unknown[]) => unknown>
  const loads: { via: string; startLine?: number; prelude?: string[] }[] = []
  for (const via of ['loadJob', 'loadJobFrom', 'loadProgram'] as const) {
    if (typeof ctrl[via] !== 'function') continue
    const original = ctrl[via].bind(ctrl)
    vi.spyOn(ctrl, via).mockImplementation((...args: unknown[]) => {
      loads.push(via === 'loadJobFrom' ? { via, startLine: args[1] as number, prelude: [...(args[2] as string[])] } : { via })
      return original(...args)
    })
  }
  return loads
}

/** CYCLE START, then play the operator to the end: Continue on a tool-change
 *  card, CYCLE START on a plain hold. Records each tool change it met. */
async function runToEnd(start = true): Promise<{ toolChanges: (number | null)[]; phase: string; x: number | undefined }> {
  const toolChanges: (number | null)[] = []
  if (start) await act(async () => {
    expect(await executeOperatorCycleStart(), useMachineControl.getState().consoleLines.map(l => l.text).join('\n')).toBe(true)
  })
  for (let tick = 0; tick < 80; tick++) {
    await advance(500)
    const s = useMachineControl.getState()
    if (s.job.phase === 'complete' && s.machineState === 'idle' && s.toolChange === null) break
    if (toolChanges.length > 4) break
    if (s.toolChange?.step === 'awaiting-swap') {
      toolChanges.push(s.toolChange.tool)
      fireEvent.click(screen.getByTestId('control-tc-continue'))
      await advance(20000)
    } else if ((s.machineState === 'hold' || s.job.phase === 'paused') && s.toolChange === null) {
      await act(async () => { expect(await executeOperatorCycleStart()).toBe(true) })
    }
  }
  const end = useMachineControl.getState()
  return { toolChanges, phase: end.job.phase, x: end.wpos?.x }
}

async function planLine(line: number): Promise<void> {
  fireEvent.change(screen.getByTestId('control-runfrom-input'), { target: { value: String(line) } })
  await act(async () => { fireEvent.click(screen.getByTestId('control-runfrom-plan')) })
  await advance(300)
}

for (const route of ['text', 'staged'] as Route[]) describe(`WO-2810 run from line on the ${route === 'text' ? 'GRBL text' : 'UCCNC staged'} door`, () => {
  beforeEach(async () => {
    vi.useFakeTimers()
    memory.clear()
    useCamStore.getState().newProject()
    useMachineActions.setState({ byMachine: {}, macroArrangementByMachine: {} })
    useMachineToolTable.setState({ byMachine: {} })
    configureMachine(route)
    useMachineControl.setState({ activeTool: null, toolChange: null })
    const connected = connectMachine('simulator', 115200)
    await vi.advanceTimersByTimeAsync(300)
    await connected
    setSimulatedPart(null)
    useMachineControl.getState().clearConsole()
    act(() => { __resetEstopInterlockForTest() })
    getMachineController().home()
    await vi.advanceTimersByTimeAsync(2000)
    for (const [axis, mm] of [['X', 0], ['Y', 0], ['Z', -10]] as const) {
      expect(setWorkOffsetValue('G54', axis, mm)).toBe(true)
      await vi.advanceTimersByTimeAsync(50)
    }
    if (route === 'staged') {
      const ctrl = getMachineController() as unknown as { capabilities: { gcodeText: boolean }; wco: Record<string, Record<string, number>>; setWorkOffset: (wcs: string, offset: Record<string, number>) => Promise<unknown> }
      ctrl.capabilities.gcodeText = false
      ctrl.setWorkOffset = async (wcs, offset) => {
        ctrl.wco = { ...ctrl.wco, [wcs]: { ...ctrl.wco[wcs], ...offset } }
        return { ok: true, reason: null, offset: { ...ctrl.wco[wcs] } }
      }
    }
    const tools = useMachineToolTable.getState()
    tools.recordProbedZ(MACHINE_ID, 1, -42, 1)
    // Owner 2026-11-18: planning starts from measured file tools.
    tools.recordProbedZ(MACHINE_ID, 2, -42, 1)
    tools.recordProbedZ(MACHINE_ID, 3, -42, 1)
    tools.recordProbedZ(MACHINE_ID, 6, -42, 1)
    tools.setReference(MACHINE_ID, 1)
    tools.setProbeConfig(MACHINE_ID, { maxTravel: 50 })
    render(createElement(ProgramPanel))
    if (route === 'text') loadMachineProgram('wo2810.nc', PROGRAM)
    else expect(loadGcodeTextToolpathProgram('wo2810.nc', PROGRAM, { publishListing: true }).ok).toBe(true)
    await advance(3000)
    expect(useMachineControl.getState().job.phase).toBe('ready')
  })

  afterEach(async () => {
    cleanup()
    cancelGuidedToolChange()
    const disconnected = disconnectMachine()
    await vi.advanceTimersByTimeAsync(100)
    await disconnected
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('the same tool: no pop-up, the plan is armed from the line as before', async () => {
    useMachineControl.setState({ activeTool: 2 })
    await planLine(LINE)
    expect(screen.queryByTestId('control-runfrom-toolask')).toBeNull()
    expect(screen.getByTestId('control-runfrom-planbox')).toBeTruthy()
    expect(screen.getByTestId('control-runfrom-title').textContent).toBe(`Run from line ${LINE} (T2)`)
    expect(runFromSaid()).toMatch(/Tool at this line: T2\b/)
    const run = await runToEnd()
    expect(run).toMatchObject({ toolChanges: [], phase: 'complete' })
    expect(run.x).toBeCloseTo(25, 1)
  })

  it('a different last known tool: one pop-up names both tools and arms nothing until it is answered', async () => {
    useMachineControl.setState({ activeTool: 1 })
    const loads = recordLoads()
    const before = { mpos: { ...useMachineControl.getState().mpos }, armed: useMachineControl.getState().armedFromLine }
    await planLine(LINE)
    const ask = screen.getByTestId('control-runfrom-toolask')
    expect(screen.getByTestId('control-runfrom-toolask-title').textContent).toBe(`Line ${LINE} runs with T2 in the spindle.`)
    expect(screen.getByTestId('control-runfrom-toolask-lastknown').textContent).toBe('The last known tool in the spindle is T1.')
    expect(screen.getByTestId('control-runfrom-toolask-owner').textContent)
      .toBe(`Starting part-way through a program is your call: from line ${LINE} the machine cuts with whatever tool is fitted.`)
    expect([...ask.querySelectorAll('button')].map(b => b.textContent)).toEqual([
      `Run the tool change for T2 first, then start from line ${LINE}`,
      `Start from line ${LINE} now`,
      'Cancel',
    ])
    expect(screen.queryByTestId('control-runfrom-planbox')).toBeNull()
    expect(loads).toEqual([])
    expect(useMachineControl.getState().armedFromLine).toBe(before.armed)
    evidence(`${route}-popup.json`, { text: ask.textContent, buttons: [...ask.querySelectorAll('button')].map(b => b.textContent) })

    // Cancel sends nothing and moves nothing.
    await act(async () => { fireEvent.click(screen.getByTestId('control-runfrom-toolask-cancel')) })
    await advance(1000)
    expect(screen.queryByTestId('control-runfrom-toolask')).toBeNull()
    expect(loads).toEqual([])
    expect(useMachineControl.getState().mpos).toEqual(before.mpos)
    expect(useMachineControl.getState().toolChange).toBeNull()
    expect(useMachineControl.getState().armedFromLine).toBe(before.armed)
  })

  it('an unknown last tool asks too, and says it is not known', async () => {
    await planLine(LINE)
    expect(screen.getByTestId('control-runfrom-toolask-lastknown').textContent).toBe('The tool in the spindle is not known.')
  })

  if (route === 'staged') it('Cycle Start consumes the open question and defaults an empty entry to line 1 instead of an older slice', async () => {
    // First leave a later operation armed behind the next tool question.
    useMachineControl.setState({ activeTool: 2 })
    await planLine(LINE)
    expect(useMachineControl.getState().armedFromLine).toBe(LINE)
    await planLine(4)
    expect(screen.getByTestId('control-runfrom-toolask')).toBeTruthy()
    fireEvent.change(screen.getByTestId('control-runfrom-input'), { target: { value: '' } })
    const ctrl = getMachineController() as Required<Pick<ReturnType<typeof getMachineController>, 'loadProgram'>>
    const loads = vi.spyOn(ctrl, 'loadProgram')
    render(createElement(ControlTransportBar))
    await act(async () => { fireEvent.click(screen.getByTestId('control-cyclestart')) })
    await advance(300)
    expect(screen.queryByTestId('control-runfrom-toolask')).toBeNull()
    expect(useMachineControl.getState().armedFromLine).toBeNull()
    // The controller receives the first operation's X15 cut again.
    expect(loads.mock.calls.flatMap(([program]) => program.steps)
      .some(step => step.kind === 'line' && !step.rapid && step.to.x === 15)).toBe(true)
    const run = await runToEnd(false)
    expect(run).toMatchObject({ toolChanges: [2], phase: 'complete' })
    expect(run.x).toBeCloseTo(25, 1)
    expect(screen.queryByTestId('control-runfrom-toolask')).toBeNull()
    expect(useMachineControl.getState().consoleLines.map(l => l.text).join('\n'))
      .not.toContain('answer the open start-from-line question first')
  })

  if (route === 'staged') {
    // Two-frame AIR restart: the last G54 point must not become a G55
    // restart destination. A final newline terminates line 15.
    const air = [
      '(two-frame two-tool AIR)', 'G90 G94 G17 G21', 'T1 M6', 'G54',
      'G0 X0 Y0 Z15', 'G1 Z5 F600', 'G1 X20 Y0 F600', 'G0 Z15', 'T6 M6',
      'G55', 'G0 X0 Y0 Z15', 'G1 Z5 F600', 'G1 X20 Y0 F600', 'G0 Z15', 'M30',
    ].join('\n') + '\n'
    async function loadAir(): Promise<void> {
      for (const [wcs, x, y, z] of [['G54', 300, 250, 63.8], ['G55', 420, 300, 63.8]] as const) {
        for (const [axis, mm] of [['X', x], ['Y', y], ['Z', z]] as const) {
          expect(setWorkOffsetValue(wcs, axis, mm)).toBe(true)
          await advance(100)
        }
      }
      const loaded = loadGcodeTextToolpathProgram('midstart-air.nc', air, { publishListing: true })
      expect(loaded.ok, JSON.stringify(loaded)).toBe(true)
      await advance(500)
      getMachineController().selectWcs('G55')
      await advance(500)
      useMachineControl.setState({ activeTool: 1 })
    }

    it('selecting the file frame during re-arm does not report a false execution-position change', async () => {
      await loadAir()
      const ctrl = getMachineController()
      const active = ctrl.hasActiveJob.bind(ctrl)
      // A staged bridge job is active only after Start, unlike the native
      // simulator's ready queue. Exercise that controller contract here.
      vi.spyOn(ctrl, 'hasActiveJob').mockImplementation(() => ctrl.jobProgress().phase === 'ready' ? false : active())
      expect((await armProgramFromLine(1)).ok).toBe(true)
      useMachineControl.getState().clearConsole()
      await act(async () => { expect(await executeOperatorCycleStart()).toBe(true) })
      await advance(100)
      expect(useMachineControl.getState().consoleLines.map(l => l.text).join('\n')).not.toContain('was read again')
    })

    it('a closing newline leaves a 15-line listing and restart range of 1-15', async () => {
      await loadAir()
      expect(screen.getByTestId('control-runfrom-input').getAttribute('max')).toBe('15')
      const refused = await armProgramFromLine(16)
      expect(refused).toMatchObject({ ok: false, reason: 'Line 16 is outside the program (1-15).' })
    })

    it('a G55-only line 11 start never stages the old G54 point or a G54 hold', async () => {
      await loadAir()
      const ctrl = getMachineController()
      const selections = vi.spyOn(ctrl, 'selectWcs')
      // S1 from rf1228: type 11, no Plan, CYCLE START.
      fireEvent.change(screen.getByTestId('control-runfrom-input'), { target: { value: '11' } })
      const run = await runToEnd()
      expect(run).toMatchObject({ toolChanges: [], phase: 'complete' })
      expect(selections.mock.calls.some(([wcs]) => wcs === 'G54')).toBe(false)
      const said = useMachineControl.getState().consoleLines.map(l => l.text).join('\n')
      expect(said).not.toContain('Set up for G54')
      expect(said).not.toContain('File section 1 (G54) started')
      expect(said).not.toContain('was read again')
      expect(useMachineControl.getState().mpos).toMatchObject({ x: 440, y: 300, z: 78.8 })
    })

    it('Plan then Cycle Start keeps the original Section 2 and G55 while its remainder runs', async () => {
      await loadAir()
      useMachineControl.setState({ activeTool: 6 })
      await planLine(11)
      // Re-plan a remainder, as the explicit routes do after an earlier run.
      // The retained listing still has the original file's move ids.
      await planLine(11)
      await act(async () => { expect(await executeOperatorCycleStart()).toBe(true) })
      await advance(100)
      expect(screen.getByTestId('control-program-context').textContent).toContain('File section 2 (G55)')
      expect((await runToEnd(false)).phase).toBe('complete')
    })

    it('line 5 start-now selects reconstructed G54 before the lift and names the real G55 section', async () => {
      await loadAir()
      useMachineControl.setState({ activeTool: 6 })
      await planLine(5)
      expect(screen.getByTestId('control-runfrom-toolask')).toBeTruthy()
      // S3: CYCLE START answers the open question with start-now.
      await act(async () => { expect(await executeOperatorCycleStart()).toBe(true) })
      await advance(10000)
      const said = useMachineControl.getState().consoleLines.map(l => l.text).join('\n')
      expect(said).not.toContain('Set up for G54')
      expect(useMachineControl.getState().toolChange).toBeNull()
      await runToEnd(false)
      const finished = useMachineControl.getState().consoleLines.map(l => l.text).join('\n')
      expect(finished).toContain('running "Section 2 (G55)" in G55')
    })

    it('the path check assesses a mid-program slice and catches an extra traverse to the old G54 point', async () => {
      await loadAir()
      const armed = await armProgramFromLine(11, 'start-now')
      expect(armed.ok).toBe(true)
      const run = await runToEnd()
      expect(run.phase, JSON.stringify({ run, console: useMachineControl.getState().consoleLines.map(l => l.text) })).toBe('complete')
      expect(pathFidelityReport()?.verdict).toBe('clean')
      const ctrl = getMachineController() as Required<Pick<ReturnType<typeof getMachineController>, 'loadProgram'>>
      const load = ctrl.loadProgram.bind(ctrl)
      vi.spyOn(ctrl, 'loadProgram').mockImplementation(program => {
        const sent = structuredClone(program)
        const across = sent.steps.find(step => step.kind === 'line' && step.to.x !== undefined && step.to.y !== undefined)
        if (across?.kind === 'line') across.to = { x: -100, y: -50, z: 15 }
        return load(sent)
      })
      expect((await armProgramFromLine(11, 'start-now')).ok).toBe(true)
      expect((await runToEnd()).phase).toBe('complete')
      expect(pathFidelityReport()?.verdict).toBe('divergence')
    })
  }

  it('Start now runs from the line: no tool change, no prelude M6', async () => {
    useMachineControl.setState({ activeTool: 1 })
    const loads = recordLoads()
    await planLine(LINE)
    await act(async () => { fireEvent.click(screen.getByTestId('control-runfrom-toolask-now')) })
    await advance(1000)
    expect(screen.queryByTestId('control-runfrom-toolask')).toBeNull()
    const prelude = preludeSaid()
    expect(prelude).not.toBe('')
    expect(prelude).not.toMatch(/M0?6\b/)
    expect(useMachineControl.getState().toolChange).toBeNull()
    const run = await runToEnd()
    evidence(`${route}-start-now.json`, { prelude, loads, run, console: useMachineControl.getState().consoleLines.map(l => l.text) })
    expect(run).toMatchObject({ toolChanges: [], phase: 'complete' })
    expect(run.x).toBeCloseTo(25, 1)
    expect(loads.flatMap(load => load.prelude ?? []).some(cmd => /M0?6\b/.test(cmd))).toBe(false)
  })

  it('Run the tool change first runs the program\'s T2 change, then starts from the line', async () => {
    useMachineControl.setState({ activeTool: 1 })
    await planLine(LINE)
    await act(async () => { fireEvent.click(screen.getByTestId('control-runfrom-toolask-change')) })
    await advance(1000)
    expect(screen.queryByTestId('control-runfrom-toolask')).toBeNull()
    const toolChanges: (number | null)[] = []
    if (route === 'text') {
      // The text door runs the guided change now; its card arms the line.
      await advance(10000)
      expect(useMachineControl.getState().toolChange).toMatchObject({ mode: 'toolChange', tool: 2, step: 'awaiting-swap', resumeLine: LINE })
      toolChanges.push(2)
      fireEvent.click(screen.getByTestId('control-tc-continue'))
      await advance(20000)
      expect(useMachineControl.getState().toolChange, useMachineControl.getState().consoleLines.map(l => l.text).join('\n'))
        .toMatchObject({ step: 'ready', tool: 2 })
      expect(useMachineControl.getState().toolChange!.message).toContain(`armed at line ${LINE}`)
    } else {
      // The staged door arms the line behind the program's own M6.
      const prelude = preludeSaid()
      expect(screen.getByTestId('control-runfrom-planbox')).toBeTruthy()
      expect(prelude).toContain('T2 M6')
    }
    const run = await runToEnd()
    evidence(`${route}-tool-change-first.json`, { run, toolChanges: [...toolChanges, ...run.toolChanges], console: useMachineControl.getState().consoleLines.map(l => l.text) })
    expect([...toolChanges, ...run.toolChanges]).toEqual([2])
    expect(run.phase, JSON.stringify({ run, console: useMachineControl.getState().consoleLines.map(l => l.text) })).toBe('complete')
    expect(run.x).toBeCloseTo(25, 1)
    if (route === 'staged') expect(useMachineControl.getState().consoleLines.map(l => l.text).join('\n'))
      .toContain('M6 on line 5:')
  })

  // Fix round 1 (astra audit, 10-14): Start now leaves T1 fitted, so the
  // remainder must not read as if T2 were - its own later M6 to T2 still runs.
  for (const [kind, m6] of [['an explicit T2 M6', 'T2 M6'], ['a bare M6 (T2 preselected)', 'M6']] as const) {
    it(`Start now with T1 fitted: ${kind} later in the program still runs its tool change`, async () => {
      const later = ['G21 G90 G54', 'T1 M6', 'G0 X10 Z-1', 'G1 X15 F300', 'T2 M6', 'G0 X20 Z-1', 'G1 X25 F300', m6, 'G1 X30 F300', 'M30'].join('\n')
      if (route === 'text') loadMachineProgram('wo2810-later.nc', later)
      else expect(loadGcodeTextToolpathProgram('wo2810-later.nc', later, { publishListing: true }).ok).toBe(true)
      await advance(3000)
      expect(useMachineControl.getState().job.phase).toBe('ready')
      useMachineControl.setState({ activeTool: 1 })
      await planLine(LINE)
      await act(async () => { fireEvent.click(screen.getByTestId('control-runfrom-toolask-now')) })
      await advance(1000)
      expect(useMachineControl.getState().toolChange).toBeNull()
      const run = await runToEnd()
      evidence(`${route}-start-now-later-${m6 === 'M6' ? 'bare' : 'explicit'}-m6.json`, { run, console: useMachineControl.getState().consoleLines.map(l => l.text) })
      expect(run.toolChanges, useMachineControl.getState().consoleLines.map(l => l.text).join('\n')).toEqual([2])
      expect(run.phase, JSON.stringify({ run, console: useMachineControl.getState().consoleLines.map(l => l.text) })).toBe('complete')
      expect(run.x).toBeCloseTo(30, 1)
    })
  }
})

// The owner 11-20: every start runs the tool change for its first tool. This file's subject comes after the
// start, so the operator's answer to that change is given here; the change itself is pinned in
// startToolChange.test.tsx.
beforeEach(async () => { (await import('../../lib/machine/machineSession')).__answerStartToolChangesForTest(true) })
