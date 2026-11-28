// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import { createElement } from 'react'
import { deriveMachineChip, type MachineChipFacts } from '../../lib/machine/machineChip'
import type { MachineController } from '../../lib/machine/controller'
import { connectMachine, disconnectMachine, estopNeedsReset, getMachineController, pressEstop } from '../../lib/machine/machineSession'
import { TopToolbar } from '../support/newUiSurfaces'
import { useCamStore } from '../../store'
import { useMachineControl } from '../../store/machineControlStore'

function facts(overrides: Partial<MachineChipFacts> = {}): MachineChipFacts {
  return {
    connectionPhase: 'connected',
    machineState: 'idle',
    jobPhase: 'ready',
    datumResolver: {
      homedThisSession: vi.fn(() => true),
      homedAxesThisSession: vi.fn(() => ({ X: true, Y: true, Z: true })),
    },
    ...overrides,
  }
}

describe('WO-1153 machine header chip derivation', () => {
  it.each(['disconnected', 'connecting'] as const)(
    'renders offline throughout the %s connection threshold',
    (connectionPhase) => {
      expect(deriveMachineChip(facts({ connectionPhase, machineState: 'alarm', jobPhase: 'streaming' })))
        .toEqual({ state: 'offline', label: 'Offline' })
    },
  )

  it('renders alarm ahead of an active program', () => {
    expect(deriveMachineChip(facts({ machineState: 'alarm', jobPhase: 'streaming' })))
      .toEqual({ state: 'alarm', label: 'Alarm' })
  })

  it('WO-2609/WO-2611: reads Held at M0 and Feed Hold, retaining connection and alarm precedence', () => {
    expect(deriveMachineChip(facts({ jobPhase: 'paused', programM0Held: true })))
      .toEqual({ state: 'held', label: 'Held' })
    expect(deriveMachineChip(facts({ jobPhase: 'paused', machineState: 'hold' })))
      .toEqual({ state: 'held', label: 'Held' })
    expect(deriveMachineChip(facts({ programM0Held: true, connectionPhase: 'disconnected' })))
      .toEqual({ state: 'offline', label: 'Offline' })
    expect(deriveMachineChip(facts({ programM0Held: true, machineState: 'alarm' })))
      .toEqual({ state: 'alarm', label: 'Alarm' })
  })

  it.each([
    { machineState: 'run', jobPhase: 'ready' },
    { machineState: 'jog', jobPhase: 'ready' },
    { machineState: 'home', jobPhase: 'ready' },
    { machineState: 'idle', jobPhase: 'streaming' },
    { machineState: 'idle', jobPhase: 'paused' },
  ] as const)('renders running for live activity %#', ({ machineState, jobPhase }) => {
    expect(deriveMachineChip(facts({ machineState, jobPhase, datumResolver: null })))
      .toEqual({ state: 'running', label: 'Running' })
  })

  it('renders not-homed when any shared resolver axis is missing', () => {
    const datumResolver = {
      homedThisSession: vi.fn(() => true),
      homedAxesThisSession: vi.fn(() => ({ X: true, Y: true, Z: false })),
    }

    expect(deriveMachineChip(facts({ datumResolver })))
      .toEqual({ state: 'not-homed', label: 'Not homed' })
    expect(datumResolver.homedAxesThisSession).toHaveBeenCalledOnce()
  })

  it('fails closed to not-homed when no live datum resolver exists', () => {
    expect(deriveMachineChip(facts({ datumResolver: null })))
      .toEqual({ state: 'not-homed', label: 'Not homed' })
  })

  it('uses the shared resolver fallback for controllers without per-axis truth', () => {
    const datumResolver = { homedThisSession: vi.fn(() => false) }

    expect(deriveMachineChip(facts({ datumResolver })))
      .toEqual({ state: 'not-homed', label: 'Not homed' })
    expect(datumResolver.homedThisSession).toHaveBeenCalledOnce()
  })

  it('renders ready only when the shared resolver reports every gate axis homed', () => {
    expect(deriveMachineChip(facts())).toEqual({ state: 'ready', label: 'Ready' })
  })
})

afterEach(async () => {
  vi.restoreAllMocks()
  cleanup()
  vi.useFakeTimers()
  const pending = disconnectMachine()
  await vi.advanceTimersByTimeAsync(100)
  await pending
  vi.useRealTimers()
})

/** WO-3190 (CT-2): connecting arms the software stop and the header chip reads
 * that latch as E-STOP. Clear it the operator's way - CLEAR (pressEstop) on the
 * connected simulator - before the test sets its own store facts. */
async function connectAndClear(): Promise<void> {
  vi.useFakeTimers()
  const connecting = connectMachine('simulator')
  await vi.advanceTimersByTimeAsync(1000)
  await connecting
  const cleared = pressEstop()
  await vi.advanceTimersByTimeAsync(1500)
  expect(await cleared).toMatchObject({ ok: true })
  expect(estopNeedsReset()).toBe(false)
  vi.useRealTimers()
}

describe('WO-1153 shared header wiring', () => {
  it('repaints from homing changes while the shared resolver remains authoritative', async () => {
    await connectAndClear()
    const controller = getMachineController() as MachineController & Required<
      Pick<MachineController, 'homedAxesThisSession'>
    >
    const homedAxes = vi.spyOn(controller, 'homedAxesThisSession')
      .mockReturnValue({ X: true, Y: true, Z: true })
    const job = useMachineControl.getState().job

    useCamStore.setState({ workspace: 'cam' })
    useMachineControl.setState({
      connectionPhase: 'connected',
      machineState: 'idle',
      homed: false,
      job: { ...job, phase: 'ready' },
    })
    render(createElement(TopToolbar))

    const chip = screen.getByTestId('machine-pill')
    expect(chip.getAttribute('data-state')).toBe('ready')

    homedAxes.mockReturnValue({ X: false, Y: true, Z: true })
    act(() => useMachineControl.setState({ homed: true }))
    expect(chip.getAttribute('data-state')).toBe('not-homed')

    homedAxes.mockReturnValue({ X: true, Y: true, Z: true })
    act(() => useMachineControl.setState({ homed: false }))
    expect(chip.getAttribute('data-state')).toBe('ready')
  })

  it('renders the live machine pill in the application bar and names its state accessibly', () => {
    useCamStore.setState({ workspace: 'cam' })
    useMachineControl.setState({ connectionPhase: 'disconnected', machineState: 'unknown' })
    render(createElement(TopToolbar))
    const pill = screen.getByTestId('machine-pill')
    expect(pill.closest('[data-testid="ui2-appbar"]')).not.toBeNull()
    expect(pill.getAttribute('data-state')).toBe('offline')
    expect(screen.getByTestId('machine-pill-state-wrap').getAttribute('aria-label')).toContain('Offline')
  })
  it('Control has no project history while the machine pill remains visible', () => {
    useCamStore.setState({ workspace: 'cam', canUndo: true, canRedo: true })
    render(createElement(TopToolbar))
    expect(screen.getByTestId('ui2-undo').getAttribute('aria-disabled')).toBe('false')
    expect(screen.getByTestId('ui2-redo').getAttribute('aria-disabled')).toBe('false')
    act(() => useCamStore.setState({ workspace: 'control' }))
    expect(screen.getByTestId('ui2-undo').getAttribute('aria-disabled')).toBe('true')
    expect(screen.getByTestId('ui2-redo').getAttribute('aria-disabled')).toBe('true')
    expect(screen.getByTestId('machine-pill')).not.toBeNull()
  })
})
