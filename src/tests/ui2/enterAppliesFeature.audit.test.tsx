// @vitest-environment jsdom
// Part editor audit (11-04): Enter did nothing on a running feature card (Extrude). It now applies
// the card, the way OK does, through the shell's one key listener (no listener of its own). Typing
// in the card's field still works and Enter there applies after the field takes the value; Enter on
// a button, in another panel's field, or while the tool asks for a pick is left alone.
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, cleanup } from '@testing-library/react'
import { takeEnterApply, useEnterApplies, withEnterApply } from '../../ui2/model/enterApplies'
import type { ModelActions, RunningFeature } from '../../ui2/model/modelPort'
import type { ShortcutManager } from '../../commands'

const running = (extra: Partial<RunningFeature> = {}) => ({ kind: 'extrude', mode: 'new', titleKey: 'x', ...extra }) as unknown as RunningFeature
const ENTER = { key: 'Enter' }

function Host({ r, act }: { r: RunningFeature | null; act: ModelActions }) {
  useEnterApplies(r, act)
  return (
    <div>
      <div data-testid="model-feature-card"><input data-testid="dist" /><button type="button" data-testid="btn">Preview</button></div>
      <input data-testid="search" />
      <div data-testid="ui2-ribbon"><button type="button" data-testid="ribbon-extrude">Extrude</button></div>
    </div>
  )
}

afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('Enter applies the running feature card', () => {
  it('applies with nothing focused, through the shell manager', () => {
    const apply = vi.fn()
    render(<Host r={running()} act={{ apply }} />)
    const rest = vi.fn(() => false)
    const manager = withEnterApply({ handle: rest } as unknown as ShortcutManager)
    expect(manager.handle(ENTER)).toBe(true)
    expect(apply).toHaveBeenCalledTimes(1)
    expect(rest).not.toHaveBeenCalled()
  })

  it('applies from the card\'s field once the field has its value', () => {
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(cb => { cb(0); return 0 })
    const apply = vi.fn()
    const { getByTestId } = render(<Host r={running()} act={{ apply }} />)
    expect(takeEnterApply(ENTER, getByTestId('dist'))).toBe(true)
    expect(apply).toHaveBeenCalledTimes(1)
  })

  it('applies when focus stayed on the ribbon button that started the tool', () => {
    const apply = vi.fn()
    const { getByTestId } = render(<Host r={running()} act={{ apply }} />)
    expect(takeEnterApply(ENTER, getByTestId('ribbon-extrude'))).toBe(true)
    expect(apply).toHaveBeenCalledTimes(1)
  })

  it('leaves Enter alone on a button, in another panel\'s field, while picking, when OK is blocked, or with no feature running', () => {
    const apply = vi.fn()
    const { getByTestId, rerender } = render(<Host r={running()} act={{ apply }} />)
    expect(takeEnterApply(ENTER, getByTestId('btn'))).toBe(false)
    expect(takeEnterApply(ENTER, getByTestId('search'))).toBe(false)
    expect(takeEnterApply({ key: 'Enter', shiftKey: true }, null)).toBe(false)
    rerender(<Host r={running({ prompt: 'Pick a face' })} act={{ apply }} />)
    expect(takeEnterApply(ENTER, null)).toBe(false)
    rerender(<Host r={running({ applyBlocked: 'x' as never })} act={{ apply }} />)
    expect(takeEnterApply(ENTER, null)).toBe(false)
    rerender(<Host r={null} act={{ apply }} />)
    expect(takeEnterApply(ENTER, null)).toBe(false)
    expect(apply).not.toHaveBeenCalled()
  })
})
