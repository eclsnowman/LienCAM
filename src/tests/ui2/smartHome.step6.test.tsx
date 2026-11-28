// @vitest-environment jsdom
//
// Design redo step 6 (8-smart-home-per-tab.png, 9-main-home.png): one Home button, a home for each
// tab, and Main Home one click further.
// - Setup home: the beds, each with its machine, and the setups under each bed; New setup, New bed
//   and Import part.
// - Design home: the parts grouped by bed › setup, the loose ones last; Find a part, New part, Import.
// - Toolpath home: each setup with its op count and state (needs recalculating, ready to post), with
//   Generate, Simulate, Post and Send on the row; Generate all and Post.
// - Control home: the machine and its connection, the loaded program, the setups ready to send, the
//   tools the program needs and the recent runs; Connect and Machine settings.
// - Main Home: recent jobs show their machining state; your machines; the run log (what each machine
//   ran, how long, where a stopped run stopped); the app items in a rail at the left.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { createElement as h } from 'react'
import { useCamStore } from '../../store'
import { useMachineControl, type MachineJobState } from '../../store/machineControlStore'
import { useProjectPicker } from '../../lib/projectOpen/picker'
import type { Operation, Setup } from '../../types'
import type { RunLogEntry } from '../../ui2/home/runLog'
import type { JobSummary } from '../../ui2/home/tabHomeModel'
import { StartWindow } from '../../ui2/home/StartWindow'
import { enterWorkspace } from '../../ui2/shell/workspaces'
import { getMachineWindowState, closeMachineWindow } from '../../ui2/machine/windowState'

// The step's own modules load at run time, so a tree without them fails at an assertion (the proof's
// old run), not at an import.
async function optional<T>(load: Promise<T>): Promise<Partial<T>> { try { return await load } catch { return {} } }
/** Loads a module by its path at run time (not at transform time). */
const loadAt = (path: string): Promise<unknown> => import(/* @vite-ignore */ path)
const view = await optional(loadAt('/src/ui2/home/TabHome.tsx') as Promise<typeof import('../../ui2/home/TabHome')>)
const homeState = await optional(loadAt('/src/ui2/home/tabHomeState.ts') as Promise<typeof import('../../ui2/home/tabHomeState')>)
const runs = await optional(loadAt('/src/ui2/home/runLog.ts') as Promise<typeof import('../../ui2/home/runLog')>)
const ledger = await optional(loadAt('/src/ui2/home/jobLedger.ts') as Promise<typeof import('../../ui2/home/jobLedger')>)
const model = await optional(loadAt('/src/ui2/home/tabHomeModel.ts') as Promise<typeof import('../../ui2/home/tabHomeModel')>)
function need<T>(value: T | undefined): T {
  expect(value, 'Design redo step 6 is built').toBeDefined()
  return value as T
}
const TabHome = () => need(view.TabHome)
const openTabHome = () => need(homeState.openTabHome)()
const hideTabHome = () => homeState.useTabHome?.getState().hide()
const tabHomeOpen = () => need(homeState.useTabHome).getState().open

const state = () => useCamStore.getState()

const op = (id: string, status: Operation['status'], enabled = true) => ({ id, name: id, type: 'face', enabled, status }) as unknown as Operation

function seed(): void {
  act(() => {
    state().newProject()
    state().addSetup({ id: 's1', name: 'Setup A', notes: '', operations: [] } as unknown as Setup)
    state().addSetup({ id: 's2', name: 'Setup B', notes: '', operations: [] } as unknown as Setup)
    state().addSetup({ id: 's3', name: 'Setup C', notes: '', operations: [] } as unknown as Setup)
  })
  act(() => {
    useCamStore.setState(s => ({
      project: {
        ...s.project,
        name: 'Leadscrew mounts',
        setups: s.project.setups.map(st => ({
          ...st,
          operations: st.id === 's1' ? [op('a', 'ready'), op('b', 'outdated')]
            : st.id === 's2' ? [op('c', 'ready'), op('d', 'error', false)] : [],
        })),
      },
    }))
  })
}

const job = (over: Partial<MachineJobState>): MachineJobState => ({
  phase: 'empty', name: null, totalLines: 0, sentLines: 0, ackedLines: 0, ackedSourceLine: 0, sentSourceLine: 0,
  startedAt: null, pausedAt: null, error: null, toolChanges: [], ...over,
} as unknown as MachineJobState)

describe('Design redo step 6: smart Home', () => {
  beforeEach(() => {
    localStorage.clear()
    runs.resetRunLogForTest?.()
    ledger.resetJobLedgerForTest?.()
    act(() => { hideTabHome(); useProjectPicker.getState().close() })
  })
  afterEach(() => { cleanup(); act(() => { hideTabHome(); useProjectPicker.getState().close(); closeMachineWindow() }) })

  it('a setup reads as needs recalculating, errors, ready, or no operations; a suppressed operation does not count', () => {
    seed()
    const { setupState, setupRows, bedRows } = { setupState: need(model.setupState), setupRows: need(model.setupRows), bedRows: need(model.bedRows) }
    const [a, b, c] = state().project.setups
    expect(setupState(a)).toBe('needs-recalc')
    expect(setupState(b)).toBe('ready')
    expect(setupState(c)).toBe('no-ops')
    expect(setupRows(state().project).map(r => [r.name, r.ops, r.state])).toEqual([
      ['Setup A', 2, 'needs-recalc'], ['Setup B', 1, 'ready'], ['Setup C', 0, 'no-ops'],
    ])
    const beds = bedRows(state().project)
    expect(beds.length).toBeGreaterThan(0)
    expect(beds.flatMap(bed => bed.setups.map(s => s.name))).toEqual(['Setup A', 'Setup B', 'Setup C'])
    expect(beds[0].machine).toBe(state().project.machine.name)
  })

  it('Home opens the home of the tab on screen, and each tab has its own', () => {
    seed()
    render(h(TabHome()))
    const cases: [Parameters<typeof enterWorkspace>[0], string, string][] = [
      ['setup', 'Setup home', 'ui2-tabhome-beds'],
      ['toolpath', 'Toolpath home', 'ui2-tabhome-setups'],
      ['control', 'Control home', 'ui2-tabhome-machine'],
    ]
    for (const [workspace, title, marker] of cases) {
      act(() => { enterWorkspace(workspace); openTabHome() })
      const win = screen.getByTestId('ui2-tabhome-window')
      expect(within(win).getAllByText(title).length).toBeGreaterThan(0)
      expect(within(win).queryByTestId(marker)).not.toBeNull()
      expect(within(win).queryByTestId('ui2-tabhome-main')).not.toBeNull()
      act(() => hideTabHome())
    }
    // Design redo step 3: Design's home is the Design home screen itself (with no part open Design
    // already shows it, so Home goes on to Main Home); no window opens over it
    act(() => { enterWorkspace('sketch'); openTabHome() })
    expect(screen.queryByTestId('ui2-tabhome-window')).toBeNull()
  })

  it('Setup home lists each bed with its machine and its setups; a setup row opens that setup', () => {
    seed()
    act(() => { enterWorkspace('setup'); openTabHome() })
    render(h(TabHome()))
    const beds = screen.getByTestId('ui2-tabhome-beds')
    expect(within(beds).getByText(state().project.machine.name)).toBeTruthy()
    for (const name of ['Setup A', 'Setup B', 'Setup C']) expect(within(beds).getByText(name)).toBeTruthy()
    for (const id of ['ui2-tabhome-new-setup', 'ui2-tabhome-new-bed', 'ui2-tabhome-import']) expect(screen.queryByTestId(id)).not.toBeNull()
    fireEvent.click(screen.getByTestId('ui2-tabhome-setup-s2'))
    expect(tabHomeOpen()).toBe(false)
  })

  it('Toolpath home shows each setup with its op count and state, and the actions that fit it', () => {
    seed()
    act(() => { enterWorkspace('toolpath'); openTabHome() })
    render(h(TabHome()))
    const a = screen.getByTestId('ui2-tabhome-tp-s1')
    const b = screen.getByTestId('ui2-tabhome-tp-s2')
    expect(a.textContent).toContain('2 ops · Needs recalculating')
    expect(a.getAttribute('data-status')).toBe('warn')
    expect(b.textContent).toContain('1 op · Ready to post')
    expect(b.getAttribute('data-status')).toBe('ok')
    expect(screen.getByTestId('ui2-tabhome-tp-s3').textContent).toContain('No operations')
    // Generate where it needs recalculating; Post and Send where it is ready
    expect(screen.queryByTestId('ui2-tabhome-gen-s1')).not.toBeNull()
    expect(screen.queryByTestId('ui2-tabhome-post-s1')).toBeNull()
    expect(screen.queryByTestId('ui2-tabhome-post-s2')).not.toBeNull()
    expect(screen.queryByTestId('ui2-tabhome-send-s2')).not.toBeNull()
    expect(screen.queryByTestId('ui2-tabhome-sim-s3')).toBeNull()
    for (const id of ['ui2-tabhome-generate-all', 'ui2-tabhome-post-all']) expect(screen.queryByTestId(id)).not.toBeNull()
  })

  it('Control home shows the machine, the setups ready to send, the tools the program needs and the recent runs', () => {
    seed()
    act(() => {
      useMachineControl.setState({ connectionPhase: 'disconnected', programText: 'G0 X0', job: job({ phase: 'ready', name: 'Setup B', toolChanges: [{ sourceLine: 3, tool: 2, label: 'T2 1/4" flat' }, { sourceLine: 9, tool: 2, label: 'T2 1/4" flat' }] as never }) })
      need(runs.recordRun)({ endedAt: new Date().toISOString(), minutes: 42, machine: 'Shapeoko', project: 'Leadscrew mounts', job: 'Setup C', outcome: 'stopped', line: 4210 })
      enterWorkspace('control'); openTabHome()
    })
    render(h(TabHome()))
    expect(within(screen.getByTestId('ui2-tabhome-machine')).getByText('Offline')).toBeTruthy()
    expect(within(screen.getByTestId('ui2-tabhome-loaded')).getByText('Setup B')).toBeTruthy()
    expect(within(screen.getByTestId('ui2-tabhome-ready')).queryByTestId('ui2-tabhome-ready-s2')).not.toBeNull()
    expect(within(screen.getByTestId('ui2-tabhome-ready')).queryByTestId('ui2-tabhome-ready-s1')).toBeNull()
    expect(within(screen.getByTestId('ui2-tabhome-tools')).getAllByText('T2 1/4" flat').length).toBe(1)
    expect(screen.getByTestId('ui2-tabhome-runs').textContent).toContain('stopped at line 4,210')
    fireEvent.click(screen.getByTestId('ui2-tabhome-machine-settings'))
    expect(getMachineWindowState().open).toBe(true)
    act(() => useMachineControl.setState({ programText: null, job: job({}) }))
  })

  it('the run log notes a run that ends: finished, failed, or stopped by the operator at its line', () => {
    const runEnded = need(runs.runEnded)
    const recordRun = need(runs.recordRun)
    const where = { machine: 'Shapeoko', project: 'Sign blank' }
    const running = job({ phase: 'streaming', name: 'Setup A', startedAt: 0, ackedSourceLine: 4210 })
    expect(runEnded(job({ phase: 'ready' }), running, 1000, where)).toBeNull()
    expect(runEnded(running, job({ phase: 'paused', startedAt: 0 }), 1000, where)).toBeNull()
    const stopped = runEnded(running, job({ phase: 'ready', name: 'Setup A' }), 42 * 60000, where)
    expect(stopped).toMatchObject({ outcome: 'stopped', line: 4210, minutes: 42, job: 'Setup A', machine: 'Shapeoko', project: 'Sign blank' })
    expect(runEnded(running, job({ phase: 'complete', ackedSourceLine: 9000 }), 60000, where)).toMatchObject({ outcome: 'finished', line: 9000 })
    expect(runEnded(running, job({ phase: 'failed', ackedSourceLine: 4300 }), 60000, where)).toMatchObject({ outcome: 'failed', line: 4300 })
    recordRun(stopped!)
    need(runs.resetRunLogForTest)()
    expect(need(runs.runLog)()[0]).toMatchObject({ outcome: 'stopped', line: 4210 })
  })

  it('Main Home: recent jobs show their machining state, then your machines and the run log; the app items sit in the rail', () => {
    seed()
    const noteJob = need(ledger.noteJob) as (s: JobSummary) => void
    const jobSummary = need(model.jobSummary)
    noteJob(jobSummary(state().project, new Date()))
    noteJob({ ...jobSummary(state().project, new Date()), name: 'Sign blank', needsRecalc: 0, ready: 2, ops: 4 })
    ;(need(runs.recordRun) as (e: RunLogEntry) => void)({ endedAt: new Date().toISOString(), minutes: 12, machine: 'Shapeoko', project: 'Sign blank', job: 'Setup A', outcome: 'stopped', line: 4210 })
    expect(need(ledger.jobLedger)().map(j => j.name)).toEqual(['Sign blank', 'Leadscrew mounts'])
    act(() => useProjectPicker.getState().show('recent'))
    render(h(StartWindow))
    const jobs = screen.getAllByTestId('ui2-start-job')
    const text = (name: string) => jobs.find(j => j.textContent?.includes(name))!.querySelector('[data-testid="ui2-start-job-state"]')!
    expect(text('Leadscrew mounts').textContent).toBe('1 setup needs recalculating')
    expect(text('Leadscrew mounts').getAttribute('data-tone')).toBe('warn')
    expect(text('Sign blank').textContent).toBe('Run stopped at line 4,210')
    expect(text('Sign blank').getAttribute('data-tone')).toBe('err')
    expect(within(screen.getByTestId('ui2-start-machines')).getByText(state().project.machine.name)).toBeTruthy()
    expect(screen.getByTestId('ui2-start-runlog').textContent).toContain('Shapeoko · Setup A · 12 min · stopped at line 4,210')
    const rail = screen.getByTestId('ui2-main-rail')
    for (const id of ['new', 'open', 'import', 'backup', 'machines', 'tools', 'shop', 'posts', 'settings', 'shortcuts', 'help', 'report', 'about']) {
      expect(within(rail).queryByTestId(`ui2-main-rail-${id}`)).not.toBeNull()
    }
    // the samples still turn off
    expect(within(screen.getByTestId('ui2-start-examples')).getByText('Samples')).toBeTruthy()
  })
})
