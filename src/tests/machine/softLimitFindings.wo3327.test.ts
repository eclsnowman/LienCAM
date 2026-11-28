import { fixturePath } from '../../../tools/lib/evidence-paths.mjs'
// @vitest-environment jsdom
// @gate-capabilities {"os":["win32"],"tools":["csc"],"owner":"machine-seat"}
import { existsSync, readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import type { MachineConfig } from '../../types'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  value: {
    get length() { return mem.size },
    clear: () => mem.clear(),
    getItem: (key: string) => mem.get(key) ?? null,
    key: (index: number) => [...mem.keys()][index] ?? null,
    removeItem: (key: string) => { mem.delete(key) },
    setItem: (key: string, value: string) => { mem.set(key, String(value)) },
  } as Storage,
  configurable: true,
})

const { useCamStore } = await import('../../store')
const { useMachineControl } = await import('../../store/machineControlStore')
const session = await import('../../lib/machine/machineSession')
const { SimulatedController } = await import('../../lib/machine/simulatedController')
const { executePendantMachineCommand } = await import('../../lib/machine/pendantMachine')
const {
  __resetEstopInterlockForTest, connectMachine, disconnectMachine, getMachineController,
  buildContractEvents,
} = session

const PROFILE = JSON.parse(readFileSync(
  fixturePath(resolve('docs/machine/profiles/LienCNCV2.machine.json')),
  'utf8',
)) as MachineConfig

function install(target: MachineConfig): void {
  useCamStore.setState((state) => ({
    machineLibrary: [target],
    project: { ...state.project, machine: target, setups: [], activeSetupId: null },
    control: {
      ...state.control,
      activeMachineId: target.id,
      sessionMachine: null,
      appliedMachine: null,
      sessionActiveMachineId: undefined,
    },
  }))
}

let originalState: ReturnType<typeof useCamStore.getState>
let sent: MockInstance

beforeEach(() => {
  vi.useFakeTimers()
  originalState = useCamStore.getState()
  useMachineControl.setState({ consoleLines: [], alarm: null, singleBlock: false })
  sent = vi.spyOn(SimulatedController.prototype, 'jog')
})

afterEach(async () => {
  if (getMachineController().connectionPhase() !== 'disconnected') {
    const pending = disconnectMachine()
    await vi.advanceTimersByTimeAsync(300)
    await pending
  }
  useCamStore.setState({
    project: originalState.project,
    machineLibrary: originalState.machineLibrary,
    control: originalState.control,
  })
  __resetEstopInterlockForTest()
  useMachineControl.setState({ consoleLines: [], alarm: null })
  sent.mockRestore()
  vi.useRealTimers()
})

/** Connect the simulator on `machine`, home it, park Z at machine `z`. */
async function connectAtZ(machine: MachineConfig, z: number) {
  install(machine)
  const pending = connectMachine('simulator')
  await vi.advanceTimersByTimeAsync(1)
  await pending
  __resetEstopInterlockForTest()
  const ctrl = getMachineController()
  expect(ctrl.home()).toBe(true)
  await vi.advanceTimersByTimeAsync(60_000)
  expect(ctrl.machineState()).toBe('idle')
  expect(ctrl.jog('Z', z - ctrl.status().machinePos!.z, 60_000)).toBe(true)
  await vi.advanceTimersByTimeAsync(10_000)
  expect(ctrl.machineState()).toBe('idle')
  expect(ctrl.status().machinePos!.z).toBeCloseTo(z, 6)
  useMachineControl.setState({ consoleLines: [] })
  sent.mockClear()
  return ctrl
}

function consoleTexts(): string[] {
  return useMachineControl.getState().consoleLines.map((line) => line.text)
}


describe('WO-3327 board findings', () => {
  it('held simulator and phone jogs at Z max send no motion and explain the limit', async () => {
    const ctrl = await connectAtZ(PROFILE, 129.09)
    const { startHeldJog } = await import('../../lib/machine/heldJog')
    const held = startHeldJog('Z', 1, 600, () => {}, () => {})
    await held.started
    await vi.advanceTimersByTimeAsync(500)
    held.stop()
    expect(sent).not.toHaveBeenCalled()
    expect(consoleTexts().some(t => /soft limit/.test(t))).toBe(true)
    expect((await executePendantMachineCommand({ kind: 'jog-continuous', axis: 'Z', direction: 1, feedMmMin: 600 }, { clientId: 'wo3327', emit: () => {} })).ok).toBe(true)
    await vi.advanceTimersByTimeAsync(500)
    await executePendantMachineCommand({ kind: 'jog-cancel' }, { clientId: 'wo3327', emit: () => {} })
    expect(sent).not.toHaveBeenCalled()
    expect(ctrl.status().machinePos!.z).toBeCloseTo(129.09, 6)
  })
  // Re-pin: the owner 11-20 - "We don't have to home after a soft limit. We just
  // need to come off the soft limit." The reopen keeps the position.
  it('Alarm text says reopen, then jog off the limit - never Home All', () => {
    buildContractEvents().onAlarm?.(null, "The controller's soft limit tripped - the console says where the machine stood and whether it moved.", false)
    expect(consoleTexts().at(-1)).toContain('jog off the limit')
    expect(consoleTexts().at(-1)).not.toContain('Home All')
    expect(consoleTexts().at(-1)).not.toContain('No re-home needed')
  })
  it('a position-lost alarm still asks for homing (the counter really is gone)', () => {
    buildContractEvents().onAlarm?.(null, 'Hard limit tripped', true)
    expect(consoleTexts().at(-1)).toContain('home again before moving')
  })
  it.each(['de', 'es', 'fr'] as const)('renders soft-limit recovery advice from the %s catalog', async language => {
    const { applyLanguage } = await import('../../i18n')
    const { loadCatalog } = await import('../../i18n/catalogs')
    const catalog = (await loadCatalog(language))['console-and-operator-messages']
    const advice = catalog.softLimitReopenJogOffAdvice
    const catalogEn = (await loadCatalog('en'))['console-and-operator-messages']
    try {
      await applyLanguage(language)
      buildContractEvents().onAlarm?.(null, "The controller's soft limit tripped", false)
      expect(consoleTexts().at(-1)).toBe(`Alarm: The controller's soft limit tripped ${advice}`)
      expect(advice).not.toContain('Press Stop/Reset')
      for (const action of ['Stop/Reset', 'Unlock']) expect(advice).toContain(action)
      expect(advice).not.toBe(catalogEn.softLimitReopenJogOffAdvice)
    } finally {
      await applyLanguage('en')
    }
  })
  it.each([true, false])('the step clamp follows Softlimitsenable=%s (review, Architect 11-20)', async (enabled) => {
    const machine = structuredClone(PROFILE)
    const row = machine.controllerDefinition!.settings!.find((r) => r.key === 'Generalsettings.Softlimitsenable')!
    row.value = { kind: 'boolean', value: enabled }
    const ctrl = await connectAtZ(machine, 128.5)
    ctrl.jog('Z', 0.6, 600)
    expect(sent).toHaveBeenCalledTimes(1)
    expect(sent.mock.calls[0][1]).toBeCloseTo(enabled ? 0.59 : 0.6, 9)
    expect(consoleTexts().some((t) => /soft limit/i.test(t))).toBe(enabled)
  })
  it('retains the position-retained advice for unrelated alarms', () => {
    buildContractEvents().onAlarm?.(null, 'Other alarm', false)
    expect(consoleTexts().at(-1)).toContain('No re-home needed')
  })
})

// Managed fake-board control only. No hardware claim: compile the shipping
// sources; replace only discovery count in the existing scriptable fake.
const csc = join(process.env.WINDIR ?? 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe')
const HAVE_CSC = existsSync(csc)
let boardOutput: string | undefined
function board(): string {
  if (boardOutput !== undefined) return boardOutput
  const dir = mkdtempSync(join(tmpdir(), 'wo3327-'))
  try {
    const fake = readFileSync(fixturePath('src/tests/fixtures/WO-1326/FakeUC100.cs'), 'utf8')
      .replace('DevicesCount = 1; return 0;', 'DevicesCount = 0; return 0;')
    writeFileSync(join(dir, 'Fake.cs'), fake)
    const exe = join(dir, 'control.exe')
    execFileSync(csc, ['/nologo', '/unsafe', '/platform:x64', '/target:exe', '/main:LienCAM.Wo3327Harness', `/out:${exe}`,
      ...['Bridge.cs', 'Machine.cs', 'Json.cs', 'Vfd.cs'].map(f => resolve(`pendant/uccnc-bridge/${f}`)),
      join(dir, 'Fake.cs'), resolve('src/tests/fixtures/WO-3327/Harness.cs')], { encoding: 'utf8' })
    boardOutput = execFileSync(exe, { encoding: 'utf8' })
    return boardOutput
  } finally { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) }
}
for (const label of [
  'at-max accepted without motion', 'at-max explains stop', 'approach is the native jog',
  'watch leaves a jog with room to stop', 'watch stops at the stopping distance', 'watch stops once',
  'release ends the watch', 'E-STOP ends the watch', 'release on a closed board ends the watch', 'a lost board ends the watch', 'another move ends the watch', 'unhomed axis is the native jog', 'unhomed axis has no watch', 'two axes are two native jogs',
  'the first axis at its margin stops the jog', 'soft limits off is the native jog', 'soft limits off has no watch',
  'reset counter reset is not motion', 'unlock counter reset is not motion',
  'real post-trip movement reported', 'normal reopen has no power advice',
  'two second reopen has no power advice', 'prolonged absence has power advice',
]) it.skipIf(!HAVE_CSC)(`bridge: ${label}`, () => { expect(board().split(/\r?\n/)).toContain(`PASS ${label}`) }, 60_000)

