// @vitest-environment jsdom
//
// 11-05 (Architect ruling, main-merge blocker): at 3840 the New UI zooms its shell 1.5, and the
// floating tool card (DialogShell: Extrude, Revolve, Hole, Sweep, Loft, Mirror, Boolean, Feature
// pattern, Axis, Offset plane, the datum planes) was placed from window.innerWidth without dividing by
// that zoom, so it opened off the right edge. A 3840 x 2160 window at zoom 1.5: the card's right edge
// stays inside the viewport on open and after a drag to the far right. Defeature and Draft, the two
// cards with their own drag, take the same shared placement (source check below).
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { DialogShell } from '../../components/model3d/dialogs/DialogShell'
import { draggedPlace, keptInside } from '../../components/model3d/dialogs/floatingPlace'

const ZOOM = 1.5
const W = 3840
const H = 2160
const CARD_H = 300
const saved: Array<() => void> = []

function stub(target: object, key: string, desc: PropertyDescriptor): void {
  const before = Object.getOwnPropertyDescriptor(target, key)
  Object.defineProperty(target, key, { configurable: true, ...desc })
  saved.push(() => { if (before) Object.defineProperty(target, key, before); else Reflect.deleteProperty(target, key) })
}

beforeEach(() => {
  stub(window, 'innerWidth', { value: W })
  stub(window, 'innerHeight', { value: H })
  // the shell's zoom, as the browser reports it on every element inside it
  stub(HTMLElement.prototype, 'currentCSSZoom', { get: () => ZOOM })
  // a laid-out card: its CSS box (style left/top, 320 wide) drawn at the zoom, in screen pixels
  const rect = HTMLElement.prototype.getBoundingClientRect
  stub(HTMLElement.prototype, 'getBoundingClientRect', {
    value(this: HTMLElement) {
      const card = this.closest('[data-testid="dialog-shell"]') as HTMLElement | null
      if (card === null) return rect.call(this)
      const left = parseFloat(card.style.left) || 0, top = parseFloat(card.style.top) || 0
      return DOMRect.fromRect({ x: left * ZOOM, y: top * ZOOM, width: 320 * ZOOM, height: CARD_H * ZOOM })
    },
  })
})
afterEach(() => { cleanup(); while (saved.length) saved.pop()!() })

const rightEdge = (): number => (screen.getByTestId('dialog-shell') as HTMLElement).getBoundingClientRect().right
const bottomEdge = (): number => (screen.getByTestId('dialog-shell') as HTMLElement).getBoundingClientRect().bottom

describe('DialogShell floating card at 3840 x 2160, zoom 1.5', () => {
  it('opens with its right edge inside the viewport', () => {
    render(<DialogShell title="Sweep" floatingPalette onApply={() => {}} onCancel={() => {}}><div /></DialogShell>)
    expect(rightEdge()).toBeLessThanOrEqual(W)
    expect(rightEdge()).toBeGreaterThan(W - 120 * ZOOM) // still docked at the right, not thrown left
  })

  it('stays inside after a drag to the far right and bottom', () => {
    render(<DialogShell title="Sweep" floatingPalette onApply={() => {}} onCancel={() => {}}><div /></DialogShell>)
    const header = document.querySelector('[data-testid="dialog-shell"] .modal-header') as HTMLElement
    const at = (screen.getByTestId('dialog-shell') as HTMLElement).getBoundingClientRect()
    fireEvent.pointerDown(header, { pointerId: 1, clientX: at.left + 20, clientY: at.top + 10 })
    fireEvent.pointerMove(window, { pointerId: 1, clientX: W * 2, clientY: H * 2 })
    fireEvent.pointerUp(window, { pointerId: 1 })
    expect(rightEdge()).toBeLessThanOrEqual(W)
    expect(bottomEdge()).toBeLessThanOrEqual(H)
  })

  it('follows the pointer one for one on screen (a drag of 150 screen px moves the card 150 screen px)', () => {
    render(<DialogShell title="Sweep" floatingPalette onApply={() => {}} onCancel={() => {}}><div /></DialogShell>)
    const header = document.querySelector('[data-testid="dialog-shell"] .modal-header') as HTMLElement
    const before = (screen.getByTestId('dialog-shell') as HTMLElement).getBoundingClientRect()
    fireEvent.pointerDown(header, { pointerId: 2, clientX: before.left + 20, clientY: before.top + 10 })
    fireEvent.pointerMove(window, { pointerId: 2, clientX: before.left + 20 - 150, clientY: before.top + 10 + 150 })
    const after = (screen.getByTestId('dialog-shell') as HTMLElement).getBoundingClientRect()
    expect(after.left).toBeCloseTo(before.left - 150, 5)
    expect(after.top).toBeCloseTo(before.top + 150, 5)
  })
})

describe('the shared placement', () => {
  const box = { zoom: ZOOM, width: 320, height: CARD_H, viewW: W / ZOOM, viewH: H / ZOOM }
  it('clamps a drag past the edge to the viewport in CSS px', () => {
    const p = draggedPlace(box, 99999, 99999, 0, 0)
    expect((p.x + box.width) * ZOOM).toBeLessThanOrEqual(W)
    expect((p.y + box.height) * ZOOM).toBeLessThanOrEqual(H)
  })
  it('pulls an opening place set in screen px back inside', () => {
    const p = keptInside(box, { x: W - 356, y: 76 })
    expect((p.x + box.width) * ZOOM).toBeLessThanOrEqual(W)
  })
})

describe('every floating tool card places through the one zoom-aware path', () => {
  const dir = 'src/components/model3d/dialogs'
  const files = readdirSync(dir).filter((f) => f.endsWith('.tsx'))
  it('no dialog clamps a drag or an edge against window.innerWidth/innerHeight itself', () => {
    const raw = files.filter((f) => /window\.inner(Width|Height)\s*-\s*(width|height|bounds)/.test(readFileSync(join(dir, f), 'utf8')))
    expect(raw).toEqual([])
  })
  it('Defeature and Draft, which drag on their own, use the shared placement', () => {
    for (const f of ['DefeatureDialog.tsx', 'DraftDialog.tsx']) {
      expect(readFileSync(join(dir, f), 'utf8')).toMatch(/draggedPlace\(box, event\.clientX/)
    }
  })
  it('every floatingPalette caller draws through DialogShell', () => {
    const callers = files.filter((f) => f !== 'DialogShell.tsx' && /\bfloatingPalette\b/.test(readFileSync(join(dir, f), 'utf8')))
    expect(callers.length).toBeGreaterThanOrEqual(11)
    for (const f of callers) expect(readFileSync(join(dir, f), 'utf8')).toMatch(/<DialogShell\b/)
  })
})
