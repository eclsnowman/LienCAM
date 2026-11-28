// @vitest-environment jsdom
// Beta rehearsal 2026-11-10 (BETA-REHEARSAL-2026-11-10/README.md), display and state only:
// F16: the header machine pill said "Running" while the Control state chip said "Held" (a program
//      held between its parts). F22: the chip read "Idle" while a probe routine was paused mid-seek.
// Both readings now take the same held facts.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { deriveMachineChip, type MachineChipFacts } from '../../lib/machine/machineChip'
import * as session from '../../lib/machine/machineSession'
import { MachineStatusChip } from '../../components/toolbar/MachineStatusChip'
import { ControlTransportBar } from '../../components/machine/ControlTransportBar'
import { useMachineControl } from '../../store/machineControlStore'

const facts: MachineChipFacts = { connectionPhase: 'connected', machineState: 'idle', jobPhase: 'streaming', datumResolver: null }
const parts = { completedPart: 1, nextPart: 2, totalParts: 8, held: true }

afterEach(() => { cleanup(); vi.restoreAllMocks() })
// the connect-time software stop is cleared, as after CLEAR on the machine
beforeEach(() => { vi.spyOn(session, 'estopNeedsReset').mockReturnValue(false) })

describe('F16/F22: the header pill and the Control chip read the same held state', () => {
  it('F16: a program held between its parts is Held in the header too, not Running', () => {
    expect(deriveMachineChip({ ...facts, programPartsHeld: true })).toEqual({ state: 'held', label: 'Held' })
    // an alarm still wins over the hold
    expect(deriveMachineChip({ ...facts, machineState: 'alarm', programPartsHeld: true }).state).toBe('alarm')
  })

  it('F22: a probe paused mid-seek is Held in the header, not Ready or Not homed', () => {
    expect(deriveMachineChip({ ...facts, jobPhase: 'empty', probePaused: true })).toEqual({ state: 'held', label: 'Held' })
  })

  it('on screen, a part hold reads Held in both the pill and the Control chip', () => {
    vi.spyOn(session, 'programPartsTransportState').mockReturnValue(parts)
    const job = useMachineControl.getState().job
    useMachineControl.setState({ connectionPhase: 'connected', machineState: 'idle', job: { ...job, phase: 'streaming' } })
    render(<><MachineStatusChip /><ControlTransportBar /></>)
    expect(screen.getByTestId('machine-status-chip').textContent).toBe('Held')
    expect(screen.getByTestId('control-state-chip').textContent).toBe('Held')
  })

  it('on screen, a paused probe routine reads Held in both, never Idle', () => {
    vi.spyOn(session, 'isProbeCyclePaused').mockReturnValue(true)
    const job = useMachineControl.getState().job
    useMachineControl.setState({ connectionPhase: 'connected', machineState: 'idle', job: { ...job, phase: 'empty' } })
    render(<><MachineStatusChip /><ControlTransportBar /></>)
    expect(screen.getByTestId('machine-status-chip').textContent).toBe('Held')
    expect(screen.getByTestId('control-state-chip').textContent).toBe('Held')
  })
})
