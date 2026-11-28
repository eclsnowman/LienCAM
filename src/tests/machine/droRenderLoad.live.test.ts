// @vitest-environment node
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, it } from 'vitest'

// Re-pin: P4-34's commit hook traced first-use geometryToolLength.activeTool
// adoption to machineSession.ts setGeometryTloMm -> persistMachineToolRecord.
// ControlPage subscribes to that machine document; a tool/config change needs
// a commit. The bench now establishes T1 before measuring lifecycle-only work.
// The started event can also free macro rows: permit its single layout commit
// only when the visible buttons actually change (useMacroFold.ts measure).
function expectStartedEventCommits(probe: {
  jobEventCounts: Record<string, number>; macrosBeforeEvent: string[]; macrosAfterEvent: string[]
}) {
  const layoutCells = new Set(['MacroPanel', 'MacroEditor', 'ControlPanelCollapseToggle',
    'HeadingButton', 'Button', 'CommandButton', 'Icon'])
  expect(Object.fromEntries(Object.entries(probe.jobEventCounts).filter(([name]) => !layoutCells.has(name)))).toEqual({})
  if (Object.keys(probe.jobEventCounts).length) {
    expect(probe.macrosAfterEvent).not.toEqual(probe.macrosBeforeEvent)
    for (const [name, count] of Object.entries(probe.jobEventCounts)) expect(count, name).toBe(1)
  }
}

// Paint-gap milliseconds are printed (DRO_RUN_START), not asserted: they track host load, not the app.
it('keeps DRO paints fresh across loaded Cycle Start at 6x CPU', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'dro-run-start-'))
  try {
    const output = process.env.DRO_TIMING_RESULT || path.join(dir, 'result.json')
    await promisify(execFile)(process.execPath, ['tools/bench/dro-load-bench.mjs',
      '--repo', process.env.DRO_BENCH_REPO || '.', '--established-tool', '1', '--runs', '3', '--seconds', '5', '--rate', '6',
      '--out', output], { timeout: 300_000, maxBuffer: 2 * 1024 * 1024 })
    const result = JSON.parse(await readFile(output, 'utf8'))
    console.log('DRO_RUN_START', JSON.stringify(result))
    expect(result.loaded.preparedTool).toEqual({ reported: 1, register: 1 })
    expect(result.startToolChange.owed).toBe(true)
    for (const trial of result.trials) expect(trial.bridgeCalls).toContain('startJob')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}, 320_000)

it('keeps the loaded Control page out of React commits across 40 changing status frames', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'dro-commits-'))
  try {
    await promisify(execFile)(process.execPath, ['tools/bench/dro-load-bench.mjs',
      '--repo', process.env.DRO_BENCH_REPO || '.', '--established-tool', '1', '--runs', '1', '--frames', '40', '--out', path.join(dir, 'result.json')],
    { timeout: 180_000, maxBuffer: 2 * 1024 * 1024 })
    const result = JSON.parse(await readFile(path.join(dir, 'result.json'), 'utf8')) as {
      commitProbe: { frames: number; maxCommitsPerFrame: Record<string, number>; startupCounts: Record<string, number>; cursor: { before: number; after: number }; counts: Record<string, number>; mounts: Record<string, number>; translations: number; dom: { disabledWrites: number; elementChanges: number }; errors: string[] }
    }
    console.log('DRO_REACT_COMMITS', JSON.stringify(result.commitProbe))
    expect(result.commitProbe.errors).toEqual([])
    expect(result.commitProbe.frames).toBe(40)
    expect(result.commitProbe.cursor.before).toBeGreaterThan(0)
    expect(result.commitProbe.cursor.after).toBeGreaterThan(result.commitProbe.cursor.before)
    // Position/feed/RPM and time use persistent nodes. Only changed telemetry cells and a virtual
    // listing window may commit; all other Control furniture must stay idle.
    const cells = new Set(['ProgramListingFrame', 'SpindleTelemetryRow'])
    const pageCommits = Object.fromEntries(Object.entries(result.commitProbe.counts).filter(([name]) => !cells.has(name)))
    expect(pageCommits).toEqual({})
    expect(result.commitProbe.startupCounts.ControlViewCube ?? 0).toBe(0)
    expect(result.commitProbe.translations).toBe(0)
    expect(Object.fromEntries(Object.entries(result.commitProbe.mounts).filter(([name]) => name !== 'ProgramListingRow'))).toEqual({})
    expect(result.commitProbe.dom).toEqual({ disabledWrites: 0, elementChanges: 0 })
    for (const count of Object.values(result.commitProbe.counts)) expect(count).toBeLessThanOrEqual(40)
    for (const [name, count] of Object.entries(result.commitProbe.maxCommitsPerFrame)) expect(count, name).toBeLessThanOrEqual(1)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}, 200_000)

// Counts committed function bodies through React's production entry, not mocked panels.
it('limits loaded Idle to Running commits to controls with changed content', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'dro-startup-'))
  try {
    const output = process.env.DRO_STARTUP_RESULT || path.join(dir, 'result.json')
    const capture = process.env.DRO_STARTUP_CAPTURE
    await promisify(execFile)(process.execPath, ['tools/bench/dro-load-bench.mjs',
      '--established-tool', '1', '--runs', '1', '--startup', 'true', '--runtime', 'development', '--out', output,
      ...(capture ? ['--capture', capture] : [])],
    { timeout: 180_000, maxBuffer: 2 * 1024 * 1024 })
    const { startupProbe: probe } = JSON.parse(await readFile(output, 'utf8'))
    console.log('DRO_STARTUP_COMMITS', JSON.stringify(probe))
    expect(probe.preparedTool).toEqual({ reported: 1, register: 1 })
    expect(probe.machineChanges).toEqual([])
    expect(probe.errors).toEqual([])
    expect(probe.phase).toBe('streaming')
    expect(probe.clockAfterEvent).toContain('Elapsed')
    for (const name of ['ControlPage', 'MacroPanel', 'MacroEditor', 'SpindlePanel', 'AppBar',
      'Ui2Shell', 'PanelSlot', 'JogPanelView', 'PositionPanel', 'DroAxisRow', 'LiveDroCell',
      'ControlPanelCollapseToggle', 'OffsetsPanel', 'ProgramPreview']) {
      expect(probe.counts[name] ?? 0, name).toBe(0)
    }
    for (const id of ['control-zero-x', 'control-goto-xy0', 'control-wcs-g54']) {
      expect(probe.idleControls[id], id).toBe(false)
      expect(probe.runningControls[id], id).toBe(true)
    }
    expect(probe.runningControls['control-home']).toBe(probe.idleControls['control-home'])
    expect(probe.runningControls['control-spindle-off']).toBe(true)
    const allowed = new Set(['Ui2Root', 'MachinePill', 'Tooltip', 'Button', 'CommandButton', 'Pill',
      'ControlTransportBar', 'LiveNextAction', 'ProgramPanel', 'ProgramListingFrame', 'ProgramListingRow',
      'EstopControl', 'ControlStepRow', 'MdiRow', 'PreviewToolBody', 'PreviewContent', 'LiveProgramContext', 'ToolGlance'])
    expect(Object.fromEntries(Object.entries(probe.counts).filter(([name]) => !allowed.has(name)))).toEqual({})
    expect(probe.mounts).toEqual({})
    expectStartedEventCommits(probe)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}, 200_000)

it('keeps MDI typing and clearing out of Control furniture commits', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'dro-mdi-commits-'))
  try {
    const output = path.join(dir, 'result.json')
    await promisify(execFile)(process.execPath, ['tools/bench/dro-load-bench.mjs', '--established-tool', '1', '--runs', '1',
      '--startup', 'true', '--trigger', 'mdi', '--runtime', 'development', '--out', output],
    { timeout: 180_000, maxBuffer: 2 * 1024 * 1024 })
    const { startupProbe: probe } = JSON.parse(await readFile(output, 'utf8'))
    console.log('DRO_MDI_COMMITS', JSON.stringify(probe))
    expect(probe.preparedTool).toEqual({ reported: 1, register: 1 })
    expect(probe.machineChanges).toEqual([])
    // MDI changes parser/feed and fit publication without rebuilding the viewport.
    expect(probe.errors).toEqual([])
    for (const name of ['ControlPage', 'MacroPanel', 'SpindlePanel', 'PositionPanel', 'OffsetsPanel',
      'JogPanelView', 'ProgramPreview', 'AppBar', 'PanelSlot', 'DroAxisRow', 'LiveDroCell']) {
      expect(probe.counts[name] ?? 0, name).toBe(0)
    }
    expectStartedEventCommits(probe)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}, 200_000)
