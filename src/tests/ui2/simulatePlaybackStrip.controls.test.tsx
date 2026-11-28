// @vitest-environment jsdom
// Simulate controls audit (restore lane): the playback strip's keyboard step and its operation names.
// An arrow press moved the playhead 1 ms (the range's step), and the segments' names never showed,
// because the scrubber lies over them and takes every hover.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { publishSimActions, publishSimState, resetSimController, type SimActions } from '../../components/simulation/simController'
import { TOOLTIP_DELAY_MS } from '../../components/kit'
import { PlaybackStrip } from '../../ui2/simulate/PlaybackStrip'
import { scrubKeyTarget, segmentIndexAt } from '../../ui2/simulate/playbackKeys'

function fakeActions(): { [K in keyof SimActions]: ReturnType<typeof vi.fn> } {
  return {
    play: vi.fn(), pause: vi.fn(), rewind: vi.fn(), skipEnd: vi.fn(), seek: vi.fn(), setSpeedIdx: vi.fn(),
    setTrailMode: vi.fn(), setTrailSeconds: vi.fn(), setStockSim: vi.fn(),
  }
}
const OPS = [{ id: 'a', name: 'Face', startMs: 0, endMs: 20_000 }, { id: 'b', name: 'Adaptive', startMs: 20_000, endMs: 100_000 }]

beforeEach(() => { resetSimController() })
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks() })

describe('Simulate controls audit: the scrubber keys', () => {
  it('an arrow moves a second, Shift or Page ten, Home and End to the ends, within the run', () => {
    expect(scrubKeyTarget('ArrowRight', false, 30_000, 100_000)).toBe(31_000)
    expect(scrubKeyTarget('ArrowLeft', false, 30_000, 100_000)).toBe(29_000)
    expect(scrubKeyTarget('ArrowRight', true, 30_000, 100_000)).toBe(40_000)
    expect(scrubKeyTarget('PageDown', false, 5_000, 100_000)).toBe(0)
    expect(scrubKeyTarget('PageUp', false, 95_000, 100_000)).toBe(100_000)
    expect(scrubKeyTarget('Home', false, 30_000, 100_000)).toBe(0)
    expect(scrubKeyTarget('End', false, 30_000, 100_000)).toBe(100_000)
    expect(scrubKeyTarget('a', false, 30_000, 100_000)).toBeNull()
  })

  it('the strip seeks by those steps, and leaves other keys alone', () => {
    const actions = fakeActions()
    publishSimActions(actions)
    publishSimState({ idle: false, totalMs: 100_000, positionMs: 30_000, ops: OPS })
    render(<PlaybackStrip />)
    const scrubber = screen.getByTestId('sim-strip-scrubber')
    fireEvent.keyDown(scrubber, { key: 'ArrowRight' })
    fireEvent.keyDown(scrubber, { key: 'ArrowLeft', shiftKey: true })
    fireEvent.keyDown(scrubber, { key: 'End' })
    fireEvent.keyDown(scrubber, { key: 'x' })
    expect(actions.seek.mock.calls.map(c => c[0])).toEqual([31_000, 20_000, 100_000])
  })

  it('an idle strip does not seek', () => {
    const actions = fakeActions()
    publishSimActions(actions)
    render(<PlaybackStrip />)
    fireEvent.keyDown(screen.getByTestId('sim-strip-scrubber'), { key: 'ArrowRight' })
    expect(actions.seek).not.toHaveBeenCalled()
  })
})

describe('Simulate controls audit: an operation names itself on hover', () => {
  it('finds the segment under a point', () => {
    const boxes = [{ left: 0, right: 100 }, { left: 104, right: 500 }]
    expect(segmentIndexAt(50, boxes)).toBe(0)
    expect(segmentIndexAt(300, boxes)).toBe(1)
    expect(segmentIndexAt(102, boxes)).toBe(-1)
  })

  it('hovering the scrubber over a segment shows that operation\'s name, and leaving hides it', () => {
    publishSimActions(fakeActions())
    publishSimState({ idle: false, totalMs: 100_000, positionMs: 30_000, ops: OPS })
    render(<PlaybackStrip />)
    const segs = [...document.querySelectorAll<HTMLElement>('.ui2-playback-seg')]
    const rect = (left: number, right: number) => ({ left, right, top: 0, bottom: 8, width: right - left, height: 8, x: left, y: 0, toJSON: () => ({}) }) as DOMRect
    vi.spyOn(segs[0], 'getBoundingClientRect').mockReturnValue(rect(0, 100))
    vi.spyOn(segs[1], 'getBoundingClientRect').mockReturnValue(rect(104, 500))
    vi.useFakeTimers()
    const scrubber = screen.getByTestId('sim-strip-scrubber')
    fireEvent.mouseMove(scrubber, { clientX: 300 })
    act(() => { vi.advanceTimersByTime(TOOLTIP_DELAY_MS + 50) })
    expect(screen.getByRole('tooltip').textContent).toContain('Adaptive')
    expect(segs[1].hasAttribute('data-hovered')).toBe(true)
    // the root tooltip leaves the scrubber to its own
    expect(scrubber.hasAttribute('data-kit-tipped')).toBe(true)
    fireEvent.mouseMove(scrubber, { clientX: 50 })
    act(() => { vi.advanceTimersByTime(TOOLTIP_DELAY_MS + 50) })
    expect(screen.getByRole('tooltip').textContent).toContain('Face')
    fireEvent.mouseLeave(scrubber)
    expect(screen.queryByRole('tooltip')).toBeNull()
  })
})

describe('Simulate controls audit: Play shows Pause while it plays', () => {
  // Owner 11-07: the strip draws the flat transport glyphs (the angled ribbon slabs looked malformed there)
  it('the strip button swaps to the flat pause glyph and back', async () => {
    const { CHROME_GLYPHS } = await import('../../components/kit/actions/chromeGlyphs')
    for (const id of ['step-first', 'step-next', 'pause-bars', 'step-last']) expect(Object.hasOwn(CHROME_GLYPHS, id)).toBe(true)
    publishSimActions(fakeActions())
    publishSimState({ idle: false, playing: false, totalMs: 100_000, positionMs: 0, ops: OPS })
    render(<PlaybackStrip />)
    const glyph = () => screen.getByTestId('sim-strip-play').querySelector('[data-icon]')?.getAttribute('data-icon')
    expect(glyph()).toBe('step-next')
    act(() => { publishSimState({ idle: false, playing: true, totalMs: 100_000, positionMs: 1_000, ops: OPS }) })
    expect(glyph()).toBe('pause-bars')
    act(() => { publishSimState({ idle: false, playing: false, totalMs: 100_000, positionMs: 1_000, ops: OPS }) })
    expect(glyph()).toBe('step-next')
  })
})
