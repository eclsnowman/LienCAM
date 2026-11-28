// @vitest-environment jsdom
//
// A TYPED MOVE PAST THE TRAVEL SHOWS A WARNING ICON NEXT TO THE MDI BOX.
// QA 11-27: on the simulator it was dropped without a word. The sentence (axis
// and limit) is the icon's hover text, and the console keeps the red line too.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MachineConfig } from '../../types'
import { controlDetail } from '../support/newUiControl'

const { useCamStore } = await import('../../store')
const { useMachineControl } = await import('../../store/machineControlStore')
const session = await import('../../lib/machine/machineSession')
const { ControlPage } = await import('../../components/machine/ControlPage')

const PROFILE = JSON.parse(readFileSync(
  resolve('docs/machine/profiles/LienCNCV2.machine.json'), 'utf8')) as MachineConfig

const input = () => controlDetail('control-mdi-input') as HTMLInputElement
const icon = () => document.querySelector('[data-testid="control-mdi-refusal"]')

function send(line: string) {
  fireEvent.change(input(), { target: { value: line } })
  fireEvent.keyDown(input(), { key: 'Enter' })
}

beforeEach(async () => {
  vi.useFakeTimers()
  useCamStore.setState((s) => ({
    machineLibrary: [PROFILE],
    project: { ...s.project, machine: PROFILE, setups: [], activeSetupId: null },
    control: { ...s.control, activeMachineId: PROFILE.id, sessionMachine: null },
  }))
  useMachineControl.setState({ consoleLines: [] })
  render(<ControlPage />)
  await act(async () => { const p = session.connectMachine('simulator'); await vi.advanceTimersByTimeAsync(1); await p })
  act(() => { session.__resetEstopInterlockForTest() })
  const ctrl = session.getMachineController()
  await act(async () => { ctrl.home(); await vi.advanceTimersByTimeAsync(60_000) })
})

afterEach(async () => {
  cleanup()
  await act(async () => { const p = session.disconnectMachine(); await vi.advanceTimersByTimeAsync(300); await p })
  vi.useRealTimers()
})

describe('MDI refused-move warning', () => {
  it('names the axis and limit in hover text, keeps the console line, and clears on edit', () => {
    expect(icon()).toBeNull()
    send('G53 G0 X99999')
    const el = icon()
    expect(el).not.toBeNull()
    expect(el!.getAttribute('data-tooltip')).toMatch(/X would go to 99999 mm.*maximum travel limit/)
    expect(useMachineControl.getState().consoleLines.some((l) =>
      l.severity === 'error' && /maximum travel limit/.test(l.text))).toBe(true)
    fireEvent.change(input(), { target: { value: 'G0' } })
    expect(icon()).toBeNull()
  })

  it('a move that is accepted shows no icon', () => {
    send('G53 G0 X10')
    expect(icon()).toBeNull()
  })
})
