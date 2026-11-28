// @vitest-environment jsdom
// #1430 review: a live-gated button that goes disabled at Cycle Start gets its greyed look a few
// frames later. A re-render in between detaches and reattaches the same button; the queued paint
// must survive it, or the button stays disabled but looks pressable for the whole run (seen on the
// Control screen's Load button, 2026-11-20).
import { act, useEffect, useState } from 'react'
import { afterEach, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'

const { useLiveControlGates } = await import('../../components/machine/useLiveControlGates')
const { useMachineControl } = await import('../../store/machineControlStore')

// The button hands its re-render trigger to the test through this holder (set in an effect, not in render).
const rerenderHolder: { current: () => void } = { current: () => {} }
const rerender = () => rerenderHolder.current()
// Like the kit Button: it renders on its own and hands the button a fresh merged ref each time,
// so React detaches and reattaches the gate's ref without the owning panel rendering.
function OwnButton({ gateRef }: { gateRef: (node: HTMLButtonElement | null) => (() => void) | undefined }) {
  const [, setTick] = useState(0)
  useEffect(() => { rerenderHolder.current = () => setTick((n) => n + 1) }, [])
  return <button data-testid="gated" ref={(node) => gateRef(node)}>Load</button>
}
function Panel() {
  const gates = useLiveControlGates(() => {
    const s = useMachineControl.getState()
    const disabled = s.machineState === 'run'
    return { load: { disabled, refusal: disabled ? 'running' : null, allowed: !disabled } }
  })
  return <div data-ui2=""><OwnButton gateRef={gates.bind('load')} /></div>
}

afterEach(cleanup)

const frames = (ms: number) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)) })

it('a queued disabled paint survives the button rendering again', async () => {
  const job = useMachineControl.getState().job
  act(() => { useMachineControl.setState({ singleBlock: false, machineState: 'idle', job: { ...job, phase: 'ready' } }) })
  render(<Panel />)
  const button = screen.getByTestId('gated') as HTMLButtonElement
  expect(button.disabled).toBe(false)
  expect(button.hasAttribute('data-gate-disabled-painted')).toBe(false)

  // Cycle Start: the button is dead at once; its look is deferred.
  act(() => { useMachineControl.setState({ machineState: 'run', job: { ...job, phase: 'streaming' } }) })
  expect(button.disabled).toBe(true)
  // The button renders again on its own before the deferred paint lands.
  act(() => rerender())
  await frames(200)
  expect(button.disabled).toBe(true)
  expect(button.hasAttribute('data-gate-disabled-painted')).toBe(true)
})
