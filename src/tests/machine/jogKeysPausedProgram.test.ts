// @vitest-environment jsdom
//
// ARROW KEYS JOG IN A PROGRAM PAUSE, EXACTLY WHEN THE ON-SCREEN JOG BUTTONS DO.
// QA 11-27: in Feed Hold the Jog panel's Z+ moved (the kept stop, WO-2237) but
// PgUp did nothing. The keys now ask the same operator-authority row as the
// panel and the gamepad, so the two cannot disagree.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { typedMock } from '../support/typedMock'

const pauseTakesCommands = vi.hoisted(() => ({ value: true }))
vi.mock('../../lib/machine/jogAuthorityFacts', async (importOriginal) => typedMock<typeof import('../../lib/machine/jogAuthorityFacts')>({
  ...(await importOriginal<typeof import('../../lib/machine/jogAuthorityFacts')>()),
  currentPauseTakesCommands: () => pauseTakesCommands.value,
}))

const { useCamStore } = await import('../../store')
const { useMachineControl } = await import('../../store/machineControlStore')
const { __resetEstopInterlockForTest } = await import('../../lib/machine/machineSession')
const { jogKeysAllowed } = await import('../../hooks/useControlJogKeys')

function setMachine(machineState: string, jobPhase: string): void {
  useCamStore.setState((s) => ({ workspace: 'control', activeModal: null, control: { ...s.control } }) as never)
  useMachineControl.setState({
    connectionPhase: 'connected',
    machineState,
    homed: true,
    job: { ...useMachineControl.getState().job, phase: jobPhase },
  } as never)
}

describe('keyboard jog gate follows the Jog panel row', () => {
  beforeEach(() => { pauseTakesCommands.value = true; __resetEstopInterlockForTest() })
  afterEach(() => { document.body.innerHTML = '' })

  it('idle: allowed', () => {
    setMachine('idle', 'idle')
    expect(jogKeysAllowed()).toBe(true)
  })

  it('a program paused at rest (Feed Hold): allowed, as the panel button is', () => {
    setMachine('hold', 'paused')
    expect(jogKeysAllowed()).toBe(true)
  })

  it('a hold another flow owns (pause does not take commands): refused', () => {
    pauseTakesCommands.value = false
    setMachine('hold', 'paused')
    expect(jogKeysAllowed()).toBe(false)
  })

  it('an alarm or a running program: refused', () => {
    setMachine('alarm', 'idle')
    expect(jogKeysAllowed()).toBe(false)
    setMachine('run', 'streaming')
    expect(jogKeysAllowed()).toBe(false)
  })

  it('a focused text box still keeps the key', () => {
    setMachine('idle', 'idle')
    const input = document.createElement('input')
    document.body.appendChild(input)
    input.focus()
    expect(jogKeysAllowed()).toBe(false)
  })
})
