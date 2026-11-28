// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MachineController } from '../../lib/machine/controller'
import type { MachineTransport, TransportEvents } from '../../lib/machine/types'
import { createDefaultControllerDefinition } from '../../types'

const memory = new Map<string, string>()
const localStorageShim: Storage = {
  get length() { return memory.size },
  clear: () => memory.clear(),
  getItem: (key) => memory.get(key) ?? null,
  key: (index) => Array.from(memory.keys())[index] ?? null,
  removeItem: (key) => { memory.delete(key) },
  setItem: (key, value) => { memory.set(key, String(value)) },
}
Object.defineProperty(globalThis, 'localStorage', {
  value: localStorageShim,
  configurable: true,
})

const machineSession = await import('../../lib/machine/machineSession')
const { MachineWindow, openMachineDefinition, closeMachineWindow } = await import('../../ui2/machine')
const { useCamStore } = await import('../../store')
const { axisSoftLimitStatementKey } = await import('../../lib/machine/resolvedMachineMotion')
const { useMachineControl } = await import('../../store/machineControlStore')
const originalProject = useCamStore.getState().project

function fakeController(overrides: Partial<MachineController> = {}): MachineController {
  return {
    capabilities: { gcodeText: true },
    sendCommandAwait: vi.fn(() => Promise.resolve({ ok: true, message: null })),
    querySettings: vi.fn(() => true),
    ...overrides,
  } as unknown as MachineController
}

function openSettings(page: 'controller' | 'allSettings' = 'controller'): void {
  render(<MachineWindow />)
  act(() => openMachineDefinition(page))
  if (page === 'allSettings') fireEvent.click(screen.getByTestId('machine-capabilities').querySelector('button')!)
}
function editSetting(key: number, value: string): void {
  const input = screen.getByLabelText(`Edit GRBL setting $${key}`)
  fireEvent.change(input, { target: { value } })
  fireEvent.blur(input)
}
const field = (key: number) => screen.getByLabelText(`Edit GRBL setting $${key}`) as HTMLInputElement

beforeEach(() => {
  memory.clear()
  useCamStore.getState().closeModal()
  // WO-1113 contract row: grblSettings exists only for a declared GRBL machine;
  // a live serial connection controls enablement, not surface existence.
  useCamStore.setState({
    project: {
      ...originalProject,
      machine: { ...originalProject.machine, id: 'wo999-grbl', controller: 'grbl', controllerDefinition: createDefaultControllerDefinition() },
    },
  })
  useMachineControl.setState({
    connectionPhase: 'connected',
    connectionKind: 'serial',
    settings: { 10: '3', 130: '500.000' },
  })
})

afterEach(() => {
  cleanup()
  closeMachineWindow()
  vi.restoreAllMocks()
  useCamStore.getState().closeModal()
  useCamStore.setState({ project: originalProject })
  useMachineControl.setState({ connectionKind: null, settings: {} })
})

describe('WO-999 write, then re-read proof', () => {
  it('resolves the production waiter only through the serial onSetting readback', async () => {
    const encoder = new TextEncoder()
    const decoder = new TextDecoder()
    const commands: string[] = []
    let events: TransportEvents | null = null
    let settingsQueries = 0
    let closed = false
    const emit = (line: string): void => {
      events?.onChunk(encoder.encode(`${line}\r\n`))
    }
    const transport: MachineTransport = {
      start: async (nextEvents) => {
        events = nextEvents
        emit("Grbl 1.1h ['$' for help]")
      },
      write: async (data) => {
        if (data.length === 1) {
          if (data[0] === 0x3f) emit('<Idle|MPos:0.000,0.000,0.000|FS:0,0>')
          return
        }
        const command = decoder.decode(data).trim()
        commands.push(command)
        if (command === '$$') {
          settingsQueries++
          emit(`$130=${settingsQueries === 1 ? '500.000' : '599.875'}`)
        }
        emit('ok')
      },
      close: async () => {
        if (closed) return
        closed = true
        events?.onClose(null)
      },
    }
    const controller = machineSession.getMachineController()

    try {
      await controller.connect({ kind: 'bytes', transport })
      commands.length = 0

      const result = await machineSession.writeGrblSettingAndReadBack(130, '600.000', {
        controller,
      })

      expect(commands).toEqual(['$130=600.000', '$$'])
      expect(result).toEqual({ ok: true, key: 130, value: '599.875' })
      expect(useMachineControl.getState().settings[130]).toBe('599.875')
    } finally {
      await controller.disconnect()
    }
  })

  it('returns the value read back from $$, never the attempted value', async () => {
    const order: string[] = []
    const controller = fakeController({
      sendCommandAwait: vi.fn((command) => {
        order.push(`write ${command}`)
        return Promise.resolve({ ok: true, message: null })
      }),
      querySettings: vi.fn(() => {
        order.push('query $$')
        return true
      }),
    })

    const result = await machineSession.writeGrblSettingAndReadBack(130, '600.000', {
      controller,
      waitForReadback: async (key, querySettings) => {
        expect(key).toBe(130)
        expect(querySettings()).toBe(true)
        order.push('read $130=599.875')
        return '599.875'
      },
    })

    expect(order).toEqual(['write $130=600.000', 'query $$', 'read $130=599.875'])
    expect(result).toEqual({ ok: true, key: 130, value: '599.875' })
  })

  it('does not ask for $$ when the write is refused', async () => {
    const controller = fakeController({
      sendCommandAwait: vi.fn(() => Promise.resolve({
        ok: false,
        message: 'error: Invalid statement',
      })),
    })
    const waitForReadback = vi.fn()

    const result = await machineSession.writeGrblSettingAndReadBack(10, '4', {
      controller,
      waitForReadback,
    })

    expect(result).toEqual({ ok: false, reason: 'error: Invalid statement' })
    expect(waitForReadback).not.toHaveBeenCalled()
    expect(controller.querySettings).not.toHaveBeenCalled()
  })
})

describe('WO-999 rendered New UI Machine window', () => {
  it('shows reported raw values only for keys the controller sent', () => {
    openSettings()
    expect(field(10).value).toBe('3')
    expect(field(130).value).toBe('500.000')
    expect(screen.queryByTestId('machine-def-grbl-row-11')).toBeNull()
    expect(screen.getByTestId('machine-def-grbl-settings').textContent).toContain('controller')
  })
  it('does not promote definition defaults or another controller vocabulary into stated capabilities', () => {
    const definition = createDefaultControllerDefinition()
    const mount = (controllerDefinition = definition, grblSettings = {}) => {
      cleanup()
      closeMachineWindow()
      useCamStore.setState({ project: { ...originalProject, machine: { ...originalProject.machine,
        id: 'wo999-grbl', controller: 'grbl', controllerDefinition, grblSettings } } })
      openSettings('allSettings')
    }
    mount()
    expect(screen.getByTestId('machine-capability-homing').textContent).toContain('Z not stated')
    expect(screen.getByTestId('machine-capability-softLimits').textContent).toContain('X not stated')
    expect(screen.getByTestId('machine-capability-softLimits').textContent).not.toContain('X 0..0')
    const unrelated = { ...definition, stated: [{ controller: 'uccnc' as const, key: 'axessettingscontrolX.Homebackoff' }] }
    mount(unrelated)
    expect(screen.getByTestId('machine-capability-homing').textContent).not.toContain('X 2')
    mount({ ...definition, stated: [{ controller: 'grbl' as const, key: axisSoftLimitStatementKey('X', 'min') }, { controller: 'grbl' as const, key: axisSoftLimitStatementKey('X', 'max') }] }, { 27: '2' })
    expect(screen.getByTestId('machine-capability-homing').textContent).toContain('X 2')
    expect(screen.getByTestId('machine-capability-softLimits').textContent).toContain('X 0..0')
    expect(screen.getByTestId('machine-capability-softLimits').textContent).toContain('Y not stated')
  })
  it('shows controller readback after an accepted edit, rather than the attempted value', async () => {
    vi.spyOn(machineSession, 'writeGrblSettingAndReadBack').mockImplementation(async (key, attempted) => {
      expect([key, attempted]).toEqual([130, '600.000'])
      act(() => useMachineControl.getState().applySetting(130, '599.875'))
      return { ok: true, key, value: '599.875' }
    })
    openSettings()
    editSetting(130, '600.000')
    await waitFor(() => expect(field(130).value).toBe('599.875'))
    expect(screen.getByTestId('machine-def-grbl-status').textContent).toContain('599.875')
  })
  it('keeps the reported value unchanged and explains a refused edit', async () => {
    vi.spyOn(machineSession, 'writeGrblSettingAndReadBack').mockResolvedValue({ ok: false, reason: 'error: Invalid statement' })
    openSettings()
    editSetting(10, '999')
    await waitFor(() => expect(screen.getByTestId('machine-def-grbl-status').textContent).toContain('error: Invalid statement'))
    expect(field(10).value).toBe('3')
    expect(useMachineControl.getState().settings[10]).toBe('3')
  })
})
