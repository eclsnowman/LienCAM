// @vitest-environment jsdom
// Simulate audit (restore lane): the workholding contacts as a list under Results, each one
// pausing and putting the playhead on it. It reads the panel's existing contact report.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { publishSimActions, publishSimState, resetSimController, type SimActions } from '../../components/simulation/simController'
import { SimulationCard } from '../../ui2/simulate/SimulationCard'
import { setSectionOpen } from '../../ui2/simulate/cardState'

function fakeActions(): { [K in keyof SimActions]: ReturnType<typeof vi.fn> } {
  return {
    play: vi.fn(), pause: vi.fn(), rewind: vi.fn(), skipEnd: vi.fn(), seek: vi.fn(), setSpeedIdx: vi.fn(),
    setTrailMode: vi.fn(), setTrailSeconds: vi.fn(), setStockSim: vi.fn(),
  }
}
const LIST = [
  { opName: 'Pocket 2', atMs: 65_000, text: 'Pocket 2, move 40: holder contacts workholding at X 1.00 Y 2.00 Z 3.00.' },
  { opName: 'Bore 4', atMs: 190_500, text: 'Bore 4, move 7: cutter contacts workholding at X 4.00 Y 5.00 Z -1.00.' },
]

beforeEach(() => { resetSimController(); setSectionOpen('results', true) })
afterEach(() => { cleanup() })

describe('Simulate audit: workholding contact list', () => {
  it('lists each contact with its time, operation and sentence; the count matches the list', () => {
    publishSimActions(fakeActions())
    publishSimState({ idle: false, totalMs: 300_000, positionMs: 0, contact: { checked: true, hits: LIST.length, list: LIST } })
    render(<SimulationCard />)
    const items = screen.getByTestId('sim-contact-list').querySelectorAll('li')
    expect(items).toHaveLength(2)
    expect(screen.getByTestId('sim-contact').getAttribute('data-hits')).toBe(String(items.length))
    expect(screen.getByTestId('sim-contact-hit-0').textContent).toContain('01:05')
    expect(screen.getByTestId('sim-contact-hit-0').textContent).toContain('Pocket 2')
    expect(items[1].textContent).toContain('cutter contacts workholding')
  })

  it('pressing a contact pauses and seeks the existing playhead to it', () => {
    const actions = fakeActions()
    publishSimActions(actions)
    publishSimState({ idle: false, playing: true, totalMs: 300_000, positionMs: 0, contact: { checked: true, hits: LIST.length, list: LIST } })
    render(<SimulationCard />)
    fireEvent.click(screen.getByTestId('sim-contact-hit-1'))
    expect(actions.pause).toHaveBeenCalled()
    expect(actions.seek).toHaveBeenCalledWith(190_500)
  })

  it('no contacts, no list', () => {
    publishSimActions(fakeActions())
    publishSimState({ idle: false, totalMs: 300_000, positionMs: 0, contact: { checked: true, hits: 0, list: [] } })
    render(<SimulationCard />)
    expect(screen.queryByTestId('sim-contact-list')).toBeNull()
  })
})
