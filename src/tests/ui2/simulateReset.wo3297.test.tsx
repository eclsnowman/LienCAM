// @vitest-environment jsdom
// WO-3297 fix round: when the engine's clock goes back to zero (a rebuild or a clear), the New UI
// strip must read zero too, and a throttled position still waiting must not land afterwards.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import { useCamStore } from '../../store'
import { SimulationPanel } from '../../components/simulation/SimulationPanel'
import {
  getSimSnapshot, publishSimPosition, resetSimController,
} from '../../components/simulation/simController'
import { PlaybackStrip } from '../../ui2/simulate/PlaybackStrip'
import { SimulationCard } from '../../ui2/simulate/SimulationCard'

beforeEach(() => {
  resetSimController()
  useCamStore.setState({ workspace: 'cam', viewer: { ...useCamStore.getState().viewer, mode: 'simulation', stockSimEnabled: false } })
})
afterEach(() => { cleanup(); resetSimController(); vi.useRealTimers() })

describe('WO-3297 the strip follows the engine back to zero', () => {
  it('a rebuild clears the position and tool WCS the strip was showing', () => {
    // a position left over from an earlier run, as after a seek and a pause
    publishSimPosition(65_000, { x: 1.5, y: 2, z: -3 })
    expect(getSimSnapshot().positionMs).toBe(65_000)
    render(<SimulationPanel />)
    expect(getSimSnapshot().positionMs).toBe(0)
    expect(getSimSnapshot().work).toBeNull()
    // changing the stock resolution rebuilds again: a later seek is wiped the same way
    act(() => { vi.useFakeTimers() })
    act(() => publishSimPosition(40_000, { x: 9, y: 9, z: 9 }))
    act(() => useCamStore.getState().setStockSimResolution(0.25))
    expect(getSimSnapshot().positionMs).toBe(0)
    expect(getSimSnapshot().work).toBeNull()
  })

  it('the strip draws zero after the reset', () => {
    publishSimPosition(65_000, { x: 1.5, y: 2, z: -3 })
    render(<><SimulationPanel /><PlaybackStrip /><SimulationCard /></>)
    expect(screen.getByTestId('sim-strip-time').textContent?.startsWith('00:00')).toBe(true)
    // M3 B12: the tool's WCS is the Simulation card's Now rows
    expect(screen.getByTestId('sim-now-x').textContent).not.toContain('1.5')
  })

  it('a throttled position still waiting does not land after the reset', () => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000_000)
    publishSimPosition(1_000, null) // goes out at once
    publishSimPosition(2_000, { x: 4, y: 4, z: 4 }) // inside the 50 ms window: waits for the trailing flush
    expect(getSimSnapshot().positionMs).toBe(1_000)
    render(<SimulationPanel />) // the rebuild resets to zero
    expect(getSimSnapshot().positionMs).toBe(0)
    act(() => { vi.advanceTimersByTime(200) })
    expect(getSimSnapshot().positionMs).toBe(0)
    expect(getSimSnapshot().work).toBeNull()
  })
})
