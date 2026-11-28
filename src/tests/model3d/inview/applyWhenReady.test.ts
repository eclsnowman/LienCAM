import { describe, expect, it, vi } from 'vitest'
import { applyWhenReady } from '../../../components/model3d/inview/InViewHandles'
import type { RunningCard } from '../../../components/model3d/runtime/runningCard'

/** Drives applyWhenReady frame by frame: each frame advances the clock 16 ms. */
function drive(cards: Array<Partial<RunningCard> | null>, frames = 200): { apply: ReturnType<typeof vi.fn>; frame: number } {
  const apply = vi.fn()
  const objs = cards.map(c => (c === null ? null : ({ apply, ...c }) as unknown as RunningCard))
  let t = 0, i = 0
  let next: (() => void) | null = null
  applyWhenReady(() => objs[Math.min(i, objs.length - 1)], s => { next = s }, () => t)
  for (; i < frames && next !== null; i += 1) { const s: () => void = next; next = null; t += 16; s() }
  return { apply, frame: i }
}

describe('Enter in an in-view box: OK runs once the tool is ready', () => {
  it('waits while the tool blocks OK (its preview of the typed value), then applies once', () => {
    const blocked = { applyBlocked: 'x:updating' as never }
    const { apply, frame } = drive([blocked, blocked, blocked, {}])
    expect(apply).toHaveBeenCalledTimes(1)
    expect(frame).toBe(4)
  })

  it('a tool that always shows its dialog (Draft\'s two steps) applies once its card holds still', () => {
    const steady = { needsDialog: true }
    const { apply, frame } = drive([steady])
    expect(apply).toHaveBeenCalledTimes(1)
    // about 600 ms of a still card, not at once
    expect(frame * 16).toBeGreaterThanOrEqual(600)
  })

  it('a card that keeps changing while it asks for its dialog does not apply until it settles', () => {
    const cards = Array.from({ length: 30 }, () => ({ needsDialog: true }))
    const { apply, frame } = drive([...cards, {}])
    expect(apply).toHaveBeenCalledTimes(1)
    expect(frame).toBe(31)
  })

  it('stops when the tool closes', () => {
    const { apply } = drive([{ applyBlocked: 'x' as never }, null])
    expect(apply).not.toHaveBeenCalled()
  })
})
