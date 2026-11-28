// @vitest-environment jsdom
//
// 11-02 (the owner): the sketch right-click menu ran ~25 rows off the page. Its groups now fold into
// sideways flyouts (Constrain when more than 3, Edit, Pattern, Modify, Transform, Create, and a
// host's Move to layer), the top level stays short, every item is still reachable exactly once, and
// the menu and its flyouts stay inside even a small window.

import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, cleanup, act } from '@testing-library/react'
import type { Sketch, SketchEntity } from '../../lib/sketch/types'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    get length() { return mem.size }, clear: () => mem.clear(), getItem: (k: string) => mem.get(k) ?? null,
    key: (i: number) => Array.from(mem.keys())[i] ?? null, removeItem: (k: string) => { mem.delete(k) }, setItem: (k: string, v: string) => { mem.set(k, String(v)) },
  } satisfies Storage,
})

const { buildSketchContextMenu, groupSketchContextMenu } = await import('../../lib/sketch/contextMenu')
const { createBlankSketch } = await import('../../lib/sketch/blankSketch')
const { SketchContextMenu } = await import('../../components/sketcher/overlays/SketchContextMenu')
const { useCamStore } = await import('../../store')
const { createCamOverlaysPort } = await import('../../components/viewport/camOverlaysPort')
const { sketcherToolStore } = await import('../../lib/sketch/sketcher')

const LINES: SketchEntity[] = [
  { id: 'l1', kind: 'line', construction: false, start: { x: 0, y: 0 }, end: { x: 10, y: 0.5 } },
  { id: 'l2', kind: 'line', construction: false, start: { x: 0, y: 5 }, end: { x: 10, y: 7 } },
]
const sketch = (): Sketch => ({ ...createBlankSketch('layer-1'), entities: LINES })
const menu = (selectedIds: string[]) => buildSketchContextMenu({ state: { tool: 'select', chain: null }, sketch: sketch(), selectedIds, constructionMode: false })

afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('grouping', () => {
  it('a selection menu folds to at most 8 top-level rows: Edit, Pattern, Modify, Transform flyouts', () => {
    const flat = menu(['l1'])
    expect(flat.length).toBeGreaterThan(15) // what the owner saw run off the page
    const top = groupSketchContextMenu(flat)
    expect(top.length).toBeLessThanOrEqual(8)
    const groups = top.filter(e => e.kind === 'group').map(e => e.kind === 'group' ? e.id : '')
    expect(groups).toEqual(expect.arrayContaining(['edit', 'pattern', 'modify', 'transform']))
    // nothing lost: every item is reachable exactly once, shortcut hints kept
    const reach = top.flatMap(e => e.kind === 'item' ? [e.item.id] : e.items.map(i => i.id))
    expect(reach.sort()).toEqual(flat.map(i => i.id).sort())
    const edit = top.find(e => e.kind === 'group' && e.id === 'edit')
    expect(edit?.kind === 'group' && edit.items.map(i => i.label)).toEqual(expect.arrayContaining(['Copy (Ctrl+C)', 'Paste (Ctrl+V)', 'Delete (Del)', 'Toggle construction (Q)']))
  })

  it('up to three constraints stay inline; more fold into Constrain', () => {
    const one = groupSketchContextMenu(menu(['l1']))
    const inline = one.filter(e => e.kind === 'item' && e.item.action.kind === 'apply-constraint')
    expect(inline.length).toBeGreaterThan(0)
    expect(inline.length).toBeLessThanOrEqual(3)
    const two = groupSketchContextMenu(menu(['l1', 'l2']))
    const constrain = two.find(e => e.kind === 'group' && e.id === 'constrain')
    const kinds = menu(['l1', 'l2']).filter(i => i.action.kind === 'apply-constraint').length
    if (kinds > 3) expect(constrain).toBeDefined()
    else expect(constrain).toBeUndefined()
  })

  it('the empty-space menu folds its 23 tools into Create, Modify, Pattern, Transform', () => {
    const top = groupSketchContextMenu(buildSketchContextMenu({ state: { tool: 'select', chain: null }, sketch: sketch(), selectedIds: [], constructionMode: false }))
    expect(top.length).toBeLessThanOrEqual(8)
    expect(top.filter(e => e.kind === 'group').map(e => e.kind === 'group' ? e.id : '')).toEqual(['create', 'modify', 'pattern', 'transform'])
  })
})

describe('inside a small window', () => {
  const W = 400
  const H = 300
  function fakeLayout() {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: W })
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: H })
    // jsdom has no layout: the menu card is 220 x 240, a flyout card 200 x 180, a row 200 x 24 at the menu's corner
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const left = parseFloat(this.style.left || '0')
      const top = parseFloat(this.style.top || '0')
      const box = (l: number, t: number, w: number, h: number) => ({ left: l, top: t, right: l + w, bottom: t + h, width: w, height: h, x: l, y: t, toJSON: () => ({}) }) as DOMRect
      if (this.classList.contains('sketch-context-sub')) return box(left, top, 200, 180)
      if (this.classList.contains('sketch-context-menu')) return box(left, top, 220, 240)
      if (this.classList.contains('sketch-context-parent')) {
        const card = this.closest('.sketch-context-menu') as HTMLElement
        return box(parseFloat(card.style.left), parseFloat(card.style.top) + 200, 200, 24)
      }
      return box(0, 0, 0, 0)
    })
  }
  const inside = (el: HTMLElement, w: number, h: number) => {
    const l = parseFloat(el.style.left)
    const t = parseFloat(el.style.top)
    expect(l).toBeGreaterThanOrEqual(0)
    expect(t).toBeGreaterThanOrEqual(0)
    expect(l + w).toBeLessThanOrEqual(W)
    expect(t + h).toBeLessThanOrEqual(H)
  }

  it('a right-click near the bottom-right corner opens the menu upward and leftward, inside the window; its flyout flips left and stays inside', () => {
    fakeLayout()
    sketcherToolStore.__reset()
    act(() => {
      useCamStore.setState({ viewer: { ...useCamStore.getState().viewer, mode: 'sketch' }, activeSketch: sketch(), sketchSelectedIds: ['l1'] } as never)
    })
    const port = createCamOverlaysPort(() => null)
    const { container } = render(<SketchContextMenu port={port} at={{ x: 390, y: 290 }} onClose={() => {}} />)
    const main = container.querySelector('.sketch-context-menu:not(.sketch-context-sub)') as HTMLElement
    inside(main, 220, 240)
    const parent = container.querySelector('[data-submenu="modify"] .sketch-context-parent') as HTMLElement
    act(() => { parent.click() })
    const card = container.querySelector('.sketch-context-sub') as HTMLElement
    expect(card).not.toBeNull()
    inside(card, 200, 180)
    // flipped: no room on the right, so the card opens toward the left of its row (here the window
    // is too narrow for either side, so it is pushed in against the left edge)
    expect(parseFloat(card.style.left)).toBeLessThan(parseFloat(main.style.left))
  })
})
