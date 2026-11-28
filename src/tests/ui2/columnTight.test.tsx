// @vitest-environment jsdom
// Jog fit levels (columnTight.ts): the level is chosen from measured heights, and a frame the hook
// queued never acts after its effect is cleaned up. Reviewer 1 on #492: when Arrange turns the
// hook off (or the column unmounts) with a measure still queued, that stale frame must not tighten
// the column again.
import { act, cleanup, render } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_TIGHT_LEVEL, nextTightLevel, useColumnTight } from '../../ui2/control/columnTight'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

let frames: Map<number, FrameRequestCallback>
let nextFrame: number

beforeEach(() => {
  frames = new Map()
  nextFrame = 1
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { const id = nextFrame++; frames.set(id, cb); return id })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => { frames.delete(id) })
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

/** Run every queued frame once (frames queued while running wait for the next flush). */
function flushFrames(): void {
  const now = [...frames.entries()]
  frames.clear()
  act(() => { for (const [, cb] of now) cb(0) })
}

/** A column that holds 200 px of content in 100 px of height: too short at every level here. */
function Column({ enabled }: { enabled: boolean }) {
  const ref = useRef<HTMLElement>(null)
  const level = useColumnTight(ref, enabled)
  return (
    <aside
      data-testid="col"
      data-tight={level || undefined}
      ref={(el) => {
        ref.current = el
        if (el) {
          Object.defineProperty(el, 'clientHeight', { configurable: true, value: 100 })
          if (el.firstElementChild) Object.defineProperty(el.firstElementChild, 'scrollHeight', { configurable: true, value: 200 })
        }
      }}
    >
      <div />
    </aside>
  )
}

describe('columnTight levels', () => {
  it('steps up while a level does not fit, and down when the level below fits', () => {
    expect(nextTightLevel(0, [200], 100)).toBe(1)
    expect(nextTightLevel(1, [200, 150], 100)).toBe(2)
    expect(nextTightLevel(MAX_TIGHT_LEVEL, [200, 150, 120], 100)).toBe(MAX_TIGHT_LEVEL)
    expect(nextTightLevel(2, [200, 150, 90], 160)).toBe(1)
    expect(nextTightLevel(1, [200, 150], 250)).toBe(0)
    expect(nextTightLevel(1, [200, 90], 100)).toBe(1)
  })

  it('a frame queued before the hook is turned off never tightens the column again', () => {
    const { getByTestId, rerender } = render(<Column enabled />)
    // the first measure finds the column too short: level 1, with a measure queued for the next frame
    expect(getByTestId('col').getAttribute('data-tight')).toBe('1')
    expect(frames.size).toBeGreaterThan(0)
    // Arrange turns the hook off before that frame runs
    rerender(<Column enabled={false} />)
    expect(getByTestId('col').hasAttribute('data-tight')).toBe(false)
    flushFrames()
    flushFrames()
    expect(getByTestId('col').hasAttribute('data-tight')).toBe(false)
  })

  it('a frame queued before the column unmounts never runs', () => {
    const { unmount } = render(<Column enabled />)
    expect(frames.size).toBeGreaterThan(0)
    unmount()
    expect(frames.size).toBe(0)
  })
})
