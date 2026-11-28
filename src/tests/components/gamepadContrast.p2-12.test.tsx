// @vitest-environment jsdom
// P2-12 (the owner 11-21: "the gamepad iconography in the middle and the text could use some improved
// contrast", read on a low-contrast shop monitor): the drawing's outlines, leaders and callout
// edges use the muted text colour, never the faint border greys; callout words are one step
// brighter. Card answer 11-22: the drawing is the same for an asleep and an awake pad (no dimming);
// the window's status line says asleep (gamepadSetupWindow.wo3260.test.tsx checks that line).
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'

const { GamepadArt } = await import('../../components/machine/gamepadArt')
type PadStyle = import('../../components/machine/gamepadArt').PadStyle

afterEach(cleanup)

function art(style: PadStyle) {
  return render(
    <GamepadArt style={style} lit={new Set()} teach={new Set()} sticks={{ LS: { x: 0, y: 0 }, RS: { x: 0, y: 0 } }}
      label="drawing" partName={(p) => `name:${p}`} groupName={(p) => `group:${p}`}
      describe={(raw) => (raw === 'button:7' ? { text: 'Deadman', state: 'idle' as never } : { text: '-', state: 'off' })} />,
  )
}

describe('P2-12 gamepad drawing contrast', () => {
  for (const style of ['xbox', 'playstation', 'generic'] as const) {
    it(`${style}: no outline, leader or callout edge uses the faint border greys`, () => {
      const { container } = art(style)
      const strokes = [...container.querySelectorAll('[stroke]')].map((el) => el.getAttribute('stroke'))
      expect(strokes.filter((s) => s === 'var(--border-subtle)' || s === 'var(--border-strong)')).toEqual([])
      expect(container.querySelector('[data-testid="gamepad-setup-body"]')!.getAttribute('stroke')).toBe('var(--text-muted)')
      const leaders = [...container.querySelectorAll('[data-leader] path')]
      expect(leaders.length).toBeGreaterThan(0)
      for (const l of leaders) expect(l.getAttribute('opacity')).toBeNull()
    })
  }

  it('callout words are never the muted grey', () => {
    const { container } = art('xbox')
    const fills = [...container.querySelectorAll('[data-callout] text, [data-callout] tspan')].map((el) => el.getAttribute('fill')).filter(Boolean)
    expect(fills.length).toBeGreaterThan(0)
    expect(fills).not.toContain('var(--text-muted)')
  })

  it('the drawing is never dimmed: no opacity and no asleep state on it', () => {
    for (const style of ['xbox', 'playstation', 'generic'] as const) {
      const { container } = art(style)
      const svg = container.querySelector('[data-testid="gamepad-setup-drawing"]') as SVGElement
      expect(svg.style.opacity).toBe('')
      expect(svg.hasAttribute('data-asleep')).toBe(false)
      cleanup()
    }
  })
})
