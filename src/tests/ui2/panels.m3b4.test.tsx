// @vitest-environment jsdom
//
// M3-B4: the Browser and Properties cards fold to an icon rail and resize by their edge on the
// view side (plan page 05: "Panel size", "Hide and auto-expand"). Widths stay inside their limits
// and never take the view under its share; width and fold are remembered per workspace; resting
// on the rail opens the card over the view and it tucks back; a click keeps it open until a press
// elsewhere or Escape. The compact window's Browser is a rail whatever was chosen.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { LAYOUT, SCALE } from '../../theme/tokens'
import { useState } from 'react'
import { PanelSlot, usePanelRailItems } from '../../ui2/shell/cards'
import { PANEL_LIMITS, frameMetrics, panelBudget, panelLayout, type PanelSide } from '../../ui2/shell/layout'
import { SHELL_PANELS_KEY, panelPrefs, readPanels } from '../../ui2/shell/prefs'

const REGULAR = frameMetrics(1440, 900)
const COMPACT = frameMetrics(1024, 600)

beforeEach(() => {
  localStorage.clear()
  panelPrefs.reload()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('M3-B4 panel layout', () => {
  it('reserves both outside hit gutters in the resize budget, including interface scale (Owner 11-07)', () => {
    for (const scale of [0.75, 1, 1.5]) {
      const metrics = frameMetrics(1920, 1080, scale)
      expect(metrics.panelGutter * scale).toBe(LAYOUT.rules.minHit)
      expect(panelBudget(1920 / scale, metrics.panelGutter)).toBe(
        Math.floor(1920 / scale * (1 - LAYOUT.rules.clearWidth)) - 16 - 2 * metrics.panelGutter,
      )
    }
  })

  it('keeps the M1 widths until a card is dragged', () => {
    const l = panelLayout(REGULAR, 1440, {})
    expect(l.browser).toMatchObject({ width: SCALE.width.browser, column: SCALE.width.browser, folded: false, forced: false, initial: SCALE.width.browser })
    expect(l.properties).toMatchObject({ width: SCALE.width.properties, column: SCALE.width.properties, folded: false })
    const wide = panelLayout(frameMetrics(1920, 1080), 1920, {})
    expect(wide.browser.width).toBe(LAYOUT.wide.browser)
    expect(wide.properties.width).toBe(LAYOUT.wide.properties)
  })

  it('clamps a stored width to the card limits', () => {
    const l = panelLayout(REGULAR, 2560, { browser: { width: 10 }, properties: { width: 9000 } })
    expect(l.browser.width).toBe(PANEL_LIMITS.browser.min)
    expect(l.properties.width).toBe(PANEL_LIMITS.properties.max)
  })

  it('never lets the two cards take the view under its share; the grown card gives way', () => {
    for (const w of [1280, 1366, 1440]) {
      const l = panelLayout(frameMetrics(w, 800), w, { browser: { width: 480 }, properties: { width: 400 } })
      expect(l.browser.column + l.properties.column, `at ${w}`).toBeLessThanOrEqual(Math.max(panelBudget(w), SCALE.width.browser + SCALE.width.properties))
      expect(l.browser.width, `at ${w}`).toBeGreaterThanOrEqual(SCALE.width.browser)
      expect(l.properties.width, `at ${w}`).toBeGreaterThanOrEqual(SCALE.width.properties)
      // the widest a drag may go now leaves the budget whole
      expect(l.browser.max + l.properties.column, `at ${w}`).toBeLessThanOrEqual(Math.max(panelBudget(w), l.browser.width + l.properties.column))
    }
  })

  it('a folded card takes only the rail, which leaves the other card room to grow', () => {
    const docked = panelLayout(REGULAR, 1440, {})
    const folded = panelLayout(REGULAR, 1440, { browser: { folded: true } })
    expect(folded.browser).toMatchObject({ folded: true, column: LAYOUT.compact.rail, width: SCALE.width.browser })
    expect(folded.properties.max).toBeGreaterThan(docked.properties.max)
  })

  it('the compact Browser is a rail whatever was chosen; its card opens at the regular width', () => {
    const l = panelLayout(COMPACT, 1024, { browser: { folded: false } })
    expect(l.browser).toMatchObject({ folded: true, forced: true, column: LAYOUT.compact.rail, width: SCALE.width.browser })
    expect(l.properties).toMatchObject({ folded: false, width: LAYOUT.compact.properties })
  })
})

describe('M3-B4 panel prefs', () => {
  it('remembers width and fold per workspace and survives a reload', () => {
    panelPrefs.set('setup', 'browser', { width: 320 })
    panelPrefs.set('toolpath', 'properties', { folded: true })
    panelPrefs.reload()
    expect(panelPrefs.get('setup')).toEqual({ browser: { width: 320 } })
    expect(panelPrefs.get('toolpath')).toEqual({ properties: { folded: true } })
    expect(panelPrefs.get('sketch')).toEqual({})
    // forgetting the drag and docking again leaves nothing stored
    panelPrefs.set('setup', 'browser', { width: undefined })
    panelPrefs.set('toolpath', 'properties', { folded: false })
    expect(JSON.parse(localStorage.getItem(SHELL_PANELS_KEY) ?? 'null')).toEqual({})
  })

  it('reads a damaged value as nothing stored', () => {
    for (const bad of ['{', '[]', '"x"', '{"setup":{"browser":{"width":"wide","folded":"yes"}}}', '{"setup":7}']) {
      localStorage.setItem(SHELL_PANELS_KEY, bad)
      expect(readPanels(), bad).toEqual({})
    }
  })
})

function Slot({ side = 'browser', workspace = 'setup', metrics = REGULAR, width = 1440 }: { side?: PanelSide; workspace?: string; metrics?: typeof REGULAR; width?: number }) {
  return (
    <PanelSlot side={side} workspace={workspace} metrics={metrics} logicalWidth={width} testId="slot">
      {close => <section data-testid="card">{close && <button type="button" data-testid="card-close" onClick={close} />}</section>}
    </PanelSlot>
  )
}

const slot = () => screen.getByTestId('slot')
const width = () => slot().style.getPropertyValue('--ui2-panel-col')

describe('M3-B4 panel slot', () => {
  it('keeps view furniture off a rail flyout without shifting the camera anchor (Owner 2026-11-08)', () => {
    vi.useFakeTimers()
    panelPrefs.set('simulate', 'properties', { folded: true })
    render(<div data-floating="true" data-testid="frame"><Slot side="properties" workspace="simulate" /></div>)
    const frame = screen.getByTestId('frame')
    const anchor = frame.style.getPropertyValue('--ui2-properties-inset')
    expect(frame.style.getPropertyValue('--ui2-properties-overlay-inset')).toBe(anchor)
    fireEvent.pointerEnter(screen.getByTestId('slot-rail'))
    act(() => { vi.advanceTimersByTime(200) })
    expect(parseFloat(frame.style.getPropertyValue('--ui2-properties-overlay-inset'))).toBe(parseFloat(anchor) + SCALE.width.properties)
    expect(frame.style.getPropertyValue('--ui2-properties-inset')).toBe(anchor)
    fireEvent.pointerLeave(slot())
    act(() => { vi.advanceTimersByTime(350) })
    expect(frame.style.getPropertyValue('--ui2-properties-overlay-inset')).toBe(anchor)
  })

  it('docks at the M1 width with a resize edge and a fold button', () => {
    render(<Slot />)
    expect(slot().dataset.railed).toBe('false')
    expect(width()).toBe(`${SCALE.width.browser}px`)
    const edge = screen.getByTestId('slot-edge')
    expect(edge.getAttribute('role')).toBe('separator')
    expect(edge.getAttribute('aria-valuenow')).toBe(String(SCALE.width.browser))
    expect(screen.queryByTestId('slot-rail')).toBeNull()
  })

  it('resizes from the keyboard within the limits, remembers it, and resets to the M1 width', () => {
    render(<Slot />)
    const edge = screen.getByTestId('slot-edge')
    fireEvent.keyDown(edge, { key: 'ArrowRight' })
    expect(width()).toBe(`${SCALE.width.browser + 8}px`)
    expect(panelPrefs.get('setup').browser?.width).toBe(SCALE.width.browser + 8)
    fireEvent.keyDown(edge, { key: 'Home' })
    expect(width()).toBe(`${PANEL_LIMITS.browser.min}px`)
    fireEvent.keyDown(edge, { key: 'End' })
    expect(Number(edge.getAttribute('aria-valuenow'))).toBe(Number(edge.getAttribute('aria-valuemax')))
    fireEvent.doubleClick(edge)
    expect(width()).toBe(`${SCALE.width.browser}px`)
    expect(panelPrefs.get('setup')).toEqual({})
  })

  it('a Properties card grows toward the view: dragging its edge left widens it', () => {
    render(<Slot side="properties" />)
    const edge = screen.getByTestId('slot-edge')
    fireEvent.keyDown(edge, { key: 'ArrowLeft' })
    expect(width()).toBe(`${SCALE.width.properties + 8}px`)
  })

  it('drags the edge: the width follows the pointer and is saved on release', () => {
    render(<Slot />)
    const edge = screen.getByTestId('slot-edge')
    // jsdom lays nothing out: a zero-size slot reads as scale 1
    fireEvent.pointerDown(edge, { button: 0, clientX: 300, pointerId: 1 })
    fireEvent.pointerMove(edge, { clientX: 340, pointerId: 1 })
    expect(width()).toBe(`${SCALE.width.browser + 40}px`)
    expect(panelPrefs.get('setup').browser?.width).toBeUndefined()
    fireEvent.pointerUp(edge, { clientX: 340, pointerId: 1 })
    expect(panelPrefs.get('setup').browser?.width).toBe(SCALE.width.browser + 40)
    // dragged far past the limit, it stops at the limit
    fireEvent.pointerDown(edge, { button: 0, clientX: 0, pointerId: 1 })
    fireEvent.pointerMove(edge, { clientX: -900, pointerId: 1 })
    fireEvent.pointerUp(edge, { clientX: -900, pointerId: 1 })
    expect(width()).toBe(`${PANEL_LIMITS.browser.min}px`)
  })

  it('folds to the rail; the card stays mounted but closed; the chevron docks it again', () => {
    render(<Slot />)
    fireEvent.click(screen.getByTestId('slot-fold'))
    expect(slot().dataset.railed).toBe('true')
    expect(slot().dataset.open).toBe('false')
    expect(width()).toBe(`${LAYOUT.compact.rail}px`)
    expect(screen.getByTestId('card')).toBeTruthy()
    expect(panelPrefs.get('setup').browser?.folded).toBe(true)
    fireEvent.click(screen.getByTestId('slot-rail-open'))
    expect(slot().dataset.railed).toBe('false')
    expect(panelPrefs.get('setup')).toEqual({})
  })

  it('resting on the rail opens the card over the view and it tucks back when the pointer leaves', () => {
    vi.useFakeTimers()
    panelPrefs.set('setup', 'browser', { folded: true })
    render(<Slot />)
    fireEvent.pointerEnter(screen.getByTestId('slot-rail'))
    expect(slot().dataset.open).toBe('false')
    act(() => { vi.advanceTimersByTime(250) })
    expect(slot().dataset.flyout).toBe('hover')
    // moving from the rail onto the card keeps it open
    fireEvent.pointerLeave(slot())
    fireEvent.pointerEnter(slot())
    act(() => { vi.advanceTimersByTime(1000) })
    expect(slot().dataset.open).toBe('true')
    fireEvent.pointerLeave(slot())
    act(() => { vi.advanceTimersByTime(400) })
    expect(slot().dataset.open).toBe('false')
  })

  it('a click keeps it open until a press elsewhere or Escape, and the card can close itself', () => {
    // (a window too small to dock: there the rail's icon opens the card over the view)
    render(<><Slot metrics={COMPACT} width={1024} /><button type="button" data-testid="elsewhere" /></>)
    const open = screen.getByTestId('slot-rail-card')
    fireEvent.click(open)
    expect(slot().dataset.flyout).toBe('pinned')
    fireEvent.pointerDown(screen.getByTestId('card'))
    fireEvent.pointerLeave(slot())
    expect(slot().dataset.open).toBe('true')
    fireEvent.pointerDown(screen.getByTestId('elsewhere'))
    expect(slot().dataset.open).toBe('false')
    fireEvent.click(open)
    // Escape is the slot's own key: from the card it tucks back and goes no further
    const shell = vi.fn()
    document.addEventListener('keydown', shell)
    fireEvent.keyDown(screen.getByTestId('card'), { key: 'Escape' })
    document.removeEventListener('keydown', shell)
    expect(slot().dataset.open).toBe('false')
    expect(shell).not.toHaveBeenCalled()
    fireEvent.click(open)
    fireEvent.click(screen.getByTestId('card-close'))
    expect(slot().dataset.open).toBe('false')
  })

  it('remembers each workspace on its own and closes the flyout when the tab changes', () => {
    const { rerender } = render(<Slot />)
    fireEvent.click(screen.getByTestId('slot-fold'))
    vi.useFakeTimers()
    fireEvent.pointerEnter(screen.getByTestId('slot-rail'))
    act(() => { vi.advanceTimersByTime(250) })
    expect(slot().dataset.open).toBe('true')
    rerender(<Slot workspace="toolpath" />)
    expect(slot().dataset.railed).toBe('false')
    rerender(<Slot />)
    expect(slot().dataset.railed).toBe('true')
    expect(slot().dataset.open).toBe('false')
  })

  it('the rail is one big expand button: its tree icon and its empty space dock the card again', () => {
    panelPrefs.set('setup', 'browser', { folded: true })
    render(<Slot />)
    const icon = screen.getByTestId('slot-rail-card')
    expect(icon.getAttribute('data-tooltip')).toBe(screen.getByTestId('slot-rail-open').getAttribute('data-tooltip'))
    fireEvent.click(icon)
    expect(slot().dataset.railed).toBe('false')
    expect(panelPrefs.get('setup')).toEqual({})
    fireEvent.click(screen.getByTestId('slot-fold'))
    expect(slot().dataset.railed).toBe('true')
    fireEvent.click(screen.getByTestId('slot-rail'))
    expect(slot().dataset.railed).toBe('false')
  })

  it('the compact Browser cannot dock: its chevron opens the card over the view, and it has no edge', () => {
    render(<Slot metrics={COMPACT} width={1024} />)
    expect(slot().dataset.railed).toBe('true')
    expect(screen.queryByTestId('slot-edge')).toBeNull()
    const chevron = screen.getByTestId('slot-rail-open')
    fireEvent.click(chevron)
    expect(slot().dataset.flyout).toBe('pinned')
    expect(chevron.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(chevron)
    expect(slot().dataset.open).toBe('false')
    expect(panelPrefs.get('setup')).toEqual({})
  })

  it('shows the rows a card gives as rail icons, the selected one marked, and a press selects', () => {
    const picked: string[] = []
    function Rows() {
      const [items] = useState(() => [
        { id: 'face', icon: 'op-face', label: 'Face', onSelect: () => picked.push('face') },
        { id: 'adaptive', icon: 'op-adaptive', label: 'Adaptive', active: true, onSelect: () => picked.push('adaptive') },
      ])
      usePanelRailItems(items)
      return null
    }
    panelPrefs.set('toolpath', 'browser', { folded: true })
    render(<PanelSlot side="browser" workspace="toolpath" metrics={REGULAR} logicalWidth={1440} testId="slot">{() => <Rows />}</PanelSlot>)
    expect(screen.queryByTestId('slot-rail-card')).toBeNull()
    const face = screen.getByTestId('slot-rail-item-face')
    expect(face.getAttribute('aria-label')).toBe('Face')
    expect(face.getAttribute('aria-current')).toBeNull()
    expect(screen.getByTestId('slot-rail-item-adaptive').getAttribute('aria-current')).toBe('true')
    fireEvent.click(face)
    expect(picked).toEqual(['face'])
  })
})
