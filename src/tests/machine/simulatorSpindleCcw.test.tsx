// @vitest-environment jsdom
// Owner 2026-11-10: CCW must work like CW on the unhomed sample simulator.
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { FakeGrbl } from './support/fakeGrbl'
import { typedMock } from '../support/typedMock'

const wire = vi.hoisted(() => ({ device: null as FakeGrbl | null }))
vi.mock('../../lib/machine/webSerialTransport', async importOriginal => {
  const actual = await importOriginal<typeof import('../../lib/machine/webSerialTransport')>()
  const { FakeGrbl } = await import('./support/fakeGrbl')
  class Serial extends actual.WebSerialTransport {
    static isSupported() { return true }
    static async requestPort() { return {} as SerialPort }
    static async grantedPorts(): Promise<SerialPort[]> { return [] }
    private device = new FakeGrbl()
    constructor() { super({} as SerialPort); wire.device = this.device }
    async start(events: import('../../lib/machine/types').TransportEvents) { await this.device.start(events) }
    async write(bytes: Uint8Array) { await this.device.write(bytes) }
    async close() { await this.device.close() }
  }
  return typedMock<typeof import('../../lib/machine/webSerialTransport')>({ ...actual, WebSerialTransport: Serial })
})

import { SpindlePanel } from '../../components/machine/SpindlePanel'
import { useCamStore } from '../../store'
import { useMachineActions } from '../../store/machineActionsStore'
import { useMachineControl } from '../../store/machineControlStore'
import { useUiPrefs } from '../../store/uiPrefs'
import {
  __armEstopInterlockForTest, __resetEstopInterlockForTest,
  connectMachine, disconnectMachine, getMachineController, spindleRoute,
} from '../../lib/machine/machineSession'
import { createSampleMachine } from '../../lib/machine/sampleMachine'
import { makeTool } from '../post/helpers'

const consoleText = () => useMachineControl.getState().consoleLines.map(line => line.text).join('\n')

describe.each(['simulator', 'serial'] as const)('%s spindle panel text route', connection => {
  beforeEach(async () => {
    vi.useFakeTimers()
    useCamStore.getState().newProject()
    useCamStore.getState().setProjectMachine(createSampleMachine())
    useMachineActions.setState({ byMachine: {}, macroArrangementByMachine: {} })
    useUiPrefs.setState({ machineSpindleRpm: 10000 })
    const pending = connectMachine(connection, 115200)
    await vi.advanceTimersByTimeAsync(300)
    await pending
    __resetEstopInterlockForTest()
    useMachineControl.setState({ consoleLines: [], activeTool: null })
  })

  afterEach(async () => {
    cleanup()
    const pending = disconnectMachine()
    await vi.advanceTimersByTimeAsync(100)
    await pending
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it.each(['cw', 'ccw'] as const)('starts %s at 10000 RPM while Idle and unhomed with no program', async direction => {
    const ctrl = getMachineController()
    expect(spindleRoute()).toBe('text')
    expect(ctrl.status().state).toBe('idle')
    expect(ctrl.homedThisSession()).toBe(false)
    expect(useMachineControl.getState().job.name).toBeNull()
    const before = ctrl.status().machinePos
    const sent = vi.spyOn(ctrl, 'sendCommand')
    render(createElement(SpindlePanel, { onOpenActions: () => {} }))
    fireEvent.click(screen.getByTestId(`control-spindle-${direction}`))
    const line = `${direction === 'cw' ? 'M3' : 'M4'} S10000`
    expect(sent, consoleText()).toHaveBeenCalledWith(line)
    expect(sent.mock.results.at(-1)?.value, consoleText()).toBe(true)
    await act(async () => { await vi.advanceTimersByTimeAsync(600) })
    expect(consoleText()).not.toContain('could not be sent')
    expect(useMachineControl.getState().commandedSpindle).toBe(direction)
    expect(screen.getByTestId(`control-spindle-${direction}`).className).toContain('control-latched')
    expect(ctrl.homedThisSession()).toBe(false)
    expect(ctrl.status().machinePos).toEqual(before)
    if (connection === 'simulator') {
      expect(ctrl.status().spindleRpm).toBe(10000)
      expect(useMachineControl.getState().reportedAccessories?.spindle).toBe(direction)
    } else {
      expect(wire.device?.written.map(bytes => new TextDecoder().decode(bytes))).toContain(`${line}\n`)
    }
  })

  it.each(['cw', 'ccw'] as const)('refuses %s with the software stop latched', direction => {
    __armEstopInterlockForTest()
    const sent = vi.spyOn(getMachineController(), 'sendCommand')
    render(createElement(SpindlePanel, { onOpenActions: () => {} }))
    fireEvent.click(screen.getByTestId(`control-spindle-${direction}`))
    expect(sent).not.toHaveBeenCalled()
    expect(consoleText()).toContain('The software stop is latched.')
    expect(useMachineControl.getState().commandedSpindle).toBe('off')
  })

  it.each(['cw', 'ccw'] as const)('keeps %s off while a probe is loaded', direction => {
    useCamStore.setState({ toolLibrary: [makeTool({ id: 'probe', name: 'Probe', type: 'probe', toolNumber: 19 })] })
    useMachineControl.setState({ activeTool: 19 })
    const sent = vi.spyOn(getMachineController(), 'sendCommand')
    render(createElement(SpindlePanel, { onOpenActions: () => {} }))
    fireEvent.click(screen.getByTestId(`control-spindle-${direction}`))
    expect(sent).not.toHaveBeenCalled()
    expect(consoleText()).toContain('is a probe.')
    expect(useMachineControl.getState().commandedSpindle).toBe('off')
  })

  it.each(['cw', 'ccw'] as const)('refuses %s while the controller is alarmed', async direction => {
    if (connection === 'simulator') getMachineController().emergencyStop()
    else { wire.device!.alarm = 1; getMachineController().queryStatus() }
    await vi.advanceTimersByTimeAsync(100)
    expect(getMachineController().status().state).toBe('alarm')
    const sent = vi.spyOn(getMachineController(), 'sendCommand')
    render(createElement(SpindlePanel, { onOpenActions: () => {} }))
    fireEvent.click(screen.getByTestId(`control-spindle-${direction}`))
    expect(sent).not.toHaveBeenCalled()
    expect(consoleText()).toMatch(/The spindle command could not be sent|The software stop is latched/)
    expect(useMachineControl.getState().commandedSpindle).toBe('off')
  })
})
