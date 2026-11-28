// @vitest-environment jsdom
// rc1: a Feed Hold, a jog and the resume are one run - the path check still measures it.
// Real session/controller; only the hardware byte pipe is faked.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TransportEvents } from '../../lib/machine/types'
import type { MachineConfig } from '../../types'
import { createDefaultControllerDefinition } from '../../types'
import { typedMock } from '../support/typedMock'

vi.mock('../../lib/machine/webSerialTransport', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/machine/webSerialTransport')>()
  class FakeBoard extends actual.WebSerialTransport {
    private boardEvents: TransportEvents | null = null
    static isSupported(): boolean { return true }
    static async requestPort(): Promise<SerialPort> { return {} as SerialPort }
    static async grantedPorts(): Promise<SerialPort[]> { return [] }
    async start(events: TransportEvents): Promise<void> {
      this.boardEvents = events
      this.reply("Grbl 1.1h ['$' for help]\r\n")
    }
    private reply(text: string): void { this.boardEvents?.onChunk(new TextEncoder().encode(text)) }
    async write(data: Uint8Array): Promise<void> {
      const text = new TextDecoder().decode(data)
      if (text === '?') this.reply('<Idle|MPos:10,10,0|WCO:0,0,0|FS:0,0>\r\n')
      else if (text.includes('$G')) this.reply('[GC:G0 G54 G17 G21 G90 G94 M5 M9 T0 F600 S0]\r\nok\r\n')
      else if (text.includes('$#')) this.reply('[G54:0,0,0]\r\n[TLO:0]\r\nok\r\n')
      else if (text.includes('\n')) this.reply('ok\r\n')
    }
    async close(): Promise<void> { this.boardEvents?.onClose(null) }
  }
  return typedMock<typeof import('../../lib/machine/webSerialTransport')>({ ...actual, WebSerialTransport: FakeBoard })
})

const { useCamStore } = await import('../../store')
const { useMachineControl } = await import('../../store/machineControlStore')
const {
  __resetEstopInterlockForTest, clearPathFidelity, connectMachine, disconnectMachine,
  getMachineController, loadGcodeFile, setWorkOffsetValue, pathFidelityReport, pausedProgramReadout,
  setPathToleranceMm,
} = await import('../../lib/machine/machineSession')
const { executeOperatorCycleStart, executeOperatorFeedHold } = await import('../../lib/machine/operatorTransport')

const original = useCamStore.getState()
const PROGRAM = ['G21 G90 G94 G17', 'G54', 'G0 Z5', 'G0 X0 Y0', 'G1 Z-2 F300', 'G1 X40 Y0 F600', 'G1 X40 Y30', 'G1 X0 Y30', 'G0 Z5', 'M30'].join('\n')
const said = () => useMachineControl.getState().consoleLines.map((l) => l.text).join('\n')
async function until(done: () => boolean, ms = 60000): Promise<void> {
  for (let n = 0; n < ms; n += 50) {
    await vi.advanceTimersByTimeAsync(50)
    if (done()) return
  }
  throw new Error(`Condition never reached: ${said()}`)
}

function selectMachine(controller: 'grbl' | 'uccnc' = 'grbl', tolerance?: string): void {
  const definition = createDefaultControllerDefinition()
  for (const axis of definition.axes) {
    axis.softLimitMin = 0
    axis.softLimitMax = 100
  }
  const machine: MachineConfig = {
    ...original.project.machine,
    id: 'wo2277-machine', name: 'WO-2277 Router', controller,
    controllerDefinition: definition, noHomingSwitches: true,
    unsentSettings: tolerance === undefined ? undefined : [{
      controller: 'uccnc', key: 'Generalsettings.Linearerror', value: tolerance,
    }],
    travel: { x: 100, y: 100, z: 100 }, rapidRate: 6000,
    homeConvention: {
      x: { homesToward: 'min', machineZeroAt: 'min' },
      y: { homesToward: 'min', machineZeroAt: 'min' },
      z: { homesToward: 'min', machineZeroAt: 'min' },
    },
  }
  useCamStore.setState((s) => ({
    machineLibrary: [machine], project: { ...s.project, machine, setups: [], activeSetupId: null },
    control: { ...s.control, activeMachineId: machine.id, sessionMachine: null },
  }))
}

async function connect(kind: 'simulator' | 'serial'): Promise<void> {
  const pending = connectMachine(kind, 115200)
  await vi.advanceTimersByTimeAsync(500)
  await pending
  __resetEstopInterlockForTest()
  if (kind === 'simulator') {
    getMachineController().home()
    await vi.advanceTimersByTimeAsync(2000)
  }
}

async function disconnect(): Promise<void> {
  const pending = disconnectMachine()
  await vi.advanceTimersByTimeAsync(300)
  await pending
}

beforeEach(() => {
  vi.useFakeTimers()
  useCamStore.getState().newProject()
  useMachineControl.setState({ consoleLines: [], parserModal: null, toolChange: null })
  clearPathFidelity()
  setPathToleranceMm(null)
  selectMachine()
})

afterEach(async () => {
  if (getMachineController().connectionPhase() !== 'disconnected') await disconnect()
  clearPathFidelity()
  setPathToleranceMm(null)
  useCamStore.setState({
    machineLibrary: original.machineLibrary, project: original.project, control: original.control,
  })
  vi.useRealTimers()
})

describe('rc1: Feed Hold, jog, resume on the GRBL simulator', () => {
  it.each([false, true])('an opened file held mid-line, jogged Z+1 and resumed gets a measured path check (jog: %s)', async (jog) => {
    await connect('simulator')
    for (const [axis, mm] of [['X', 20], ['Y', 20], ['Z', 50]] as const) {
      expect(setWorkOffsetValue('G54', axis, mm)).toBe(true)
      await vi.advanceTimersByTimeAsync(50)
    }
    const ctrl = getMachineController()
    useMachineControl.getState().clearConsole()
    const loaded = loadGcodeFile('journey.nc', PROGRAM, null)
    expect(loaded.door === 'text' ? loaded.load.lines.length > 0 : loaded.ok, said()).toBe(true)
    await vi.advanceTimersByTimeAsync(300)
    expect(await executeOperatorCycleStart(), said()).toBe(true)
    // The journey's sequence (G5 step 9): feed override 200 %, Feed Hold mid-line, Jog Z+ 1 mm, CYCLE START.
    ctrl.setOverride({ kind: 'feed', to: 'percent', percent: 200 })
    await until(() => (ctrl.status().workPos?.x ?? 0) > 10 && (ctrl.status().workPos?.z ?? 0) < 0)
    expect(executeOperatorFeedHold()).toBe(true)
    await vi.advanceTimersByTimeAsync(1500)
    if (jog) {
      expect(ctrl.jog('Z', 1, 1000)).toBe(true)
      await until(() => pausedProgramReadout()?.doing === 'command')
      await until(() => pausedProgramReadout()?.doing === 'paused')
      await vi.advanceTimersByTimeAsync(300)
      expect(said()).toMatch(/so you can move; CYCLE START goes back to/)
    }
    expect(await executeOperatorCycleStart(), said()).toBe(true)
    await until(() => useMachineControl.getState().job.phase === 'complete' && /Path check:/.test(said()))
    await vi.advanceTimersByTimeAsync(3000)
    const checks = useMachineControl.getState().consoleLines.map((l) => l.text).filter((t) => t.startsWith('Path check:'))
    expect(checks.length, said()).toBeGreaterThan(0)
    for (const check of checks) expect(check, said()).toMatch(/^Path check: the machine stayed on the commanded path/)
    expect(pathFidelityReport()?.verdict).toBe('clean')
    expect(pathFidelityReport()?.samples.attributed).toBeGreaterThan(20)
  })
})
