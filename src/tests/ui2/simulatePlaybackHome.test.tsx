// @vitest-environment jsdom
// Owner 2026-11-10: playback has one home; removing the ribbon must keep its commands.
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { PlaybackStrip } from '../../ui2/simulate/PlaybackStrip'
import { registration } from '../../ui2/simulate/registration'
import { publishSimActions, publishSimState, resetSimController } from '../../components/simulation/simController'

afterEach(() => { cleanup(); resetSimController() })

it('keeps every playback command and focuses speed in the bottom strip', () => {
  const actions = { play: vi.fn(), pause: vi.fn(), rewind: vi.fn(), skipEnd: vi.fn(), seek: vi.fn(), setSpeedIdx: vi.fn(),
    setTrailMode: vi.fn(), setTrailSeconds: vi.fn(), setStockSim: vi.fn() }
  publishSimActions(actions)
  publishSimState({ idle: false, totalMs: 10000, playing: false })
  render(<PlaybackStrip />)
  // Owner 2026-11-10: speed sits immediately after To end, before elapsed time.
  const speed = screen.getByTestId('sim-strip-speed')
  expect(screen.getByTestId('sim-strip-end').closest('.kit-buttonwrap')?.nextElementSibling).toBe(speed)
  expect(speed.nextElementSibling).toBe(screen.getByTestId('sim-strip-time'))
  expect(registration.ribbonGroups?.some(g => g.id === 'sim-playback')).toBe(false)
  const commands = registration.commands ?? []
  const run = (id: string) => {
    const command = commands.find(c => c.id === `simulate.${id}`)
    expect(command, id).toBeDefined()
    act(() => { void command?.run({ workspace: 'simulate' }) })
  }
  run('rewind'); run('playPause'); run('skipEnd'); run('faster'); run('slower'); run('speed')
  expect(actions.rewind).toHaveBeenCalledOnce()
  expect(actions.play).toHaveBeenCalledOnce()
  expect(actions.skipEnd).toHaveBeenCalledOnce()
  expect(actions.setSpeedIdx.mock.calls.map(c => c[0])).toEqual([3, 1])
  expect(document.activeElement).toBe(within(screen.getByTestId('sim-strip-speed')).getByRole('combobox'))
  act(() => publishSimState({ playing: true }))
  run('playPause')
  expect(actions.pause).toHaveBeenCalledOnce()
  fireEvent.keyDown(screen.getByTestId('sim-strip-scrubber'), { key: 'End' })
  expect(actions.seek).toHaveBeenCalledWith(10000)
})
