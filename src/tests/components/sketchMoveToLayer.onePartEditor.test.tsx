// @vitest-environment jsdom
//
// ONE-PART-EDITOR: "How do I move already drawn geometry into a different layer?"
// Three ways, all landing on the one lib edit `moveEntitiesToLayer`:
//   1. right-click the selection -> "Move to layer ›" (host submenu hook on the overlays port)
//   2. Layers dropdown -> "Move N here" on each row
//   3. Properties card -> Layer dropdown
//
// Pinned here:
//   * SketchContextMenu with a port WITHOUT `hostMenu` (was selectionSubmenus; one hook since 11-02) renders no submenu and the same
//     items it always did (hosts that never opted in see no change).
//   * A port WITH the hook: opening the parent row lists its entries, a click runs the entry and
//     closes the menu.
//   * The workbench port's hook really moves the live selection (and "New layer…" adds the layer
//     and moves into it in one edit).

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { render, cleanup, act } from '@testing-library/react'
import type { Sketch } from '../../lib/sketch/types'

const mem = new Map<string, string>()
const memStorage: Storage = {
  get length() { return mem.size },
  clear: () => mem.clear(),
  getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
  key: (i: number) => Array.from(mem.keys())[i] ?? null,
  removeItem: (k: string) => { mem.delete(k) },
  setItem: (k: string, v: string) => { mem.set(k, String(v)) },
}
Object.defineProperty(globalThis, 'localStorage', { value: memStorage, configurable: true })

const { SketchContextMenu } = await import('../../components/sketcher/overlays/SketchContextMenu')
const { useCamStore } = await import('../../store')
const { createCamOverlaysPort } = await import('../../components/viewport/camOverlaysPort')
const { sketcherToolStore } = await import('../../lib/sketch/sketcher')
const { sketchSessionStore } = await import('../../components/model3d/workbench/sketchSessionStore')
const { workbenchOverlaysPort } = await import('../../components/model3d/workbench/workbenchOverlaysPort')
const { BASE_PLANE_FRAMES } = await import('../../components/model3d/workbench/basePlanes')
const { movableTo, selectedItemCount } = await import('../../ui2/model/sketchLayerMoves')

const LAYER = (id: string, name: string, color: string) =>
  ({ id, name, color, lineLook: 'solid', visible: true, locked: false }) as const

function twoLayerSketch(): Sketch {
  return {
    id: 'mtl',
    layers: [LAYER('A', 'Outline', '#4fc3f7'), LAYER('B', 'Holes', '#ff8a65')],
    currentLayerId: 'A',
    entities: [
      { id: 'l1', kind: 'line', construction: false, start: { x: 0, y: 0 }, end: { x: 10, y: 0 }, layerId: 'A' },
      { id: 'l2', kind: 'line', construction: false, start: { x: 0, y: 5 }, end: { x: 10, y: 5 }, layerId: 'A' },
    ],
    constraints: [],
    dimensions: [],
    solveStatus: null,
  } as Sketch
}

beforeEach(() => {
  sketcherToolStore.__reset()
  act(() => {
    useCamStore.setState({
      viewer: { ...useCamStore.getState().viewer, mode: 'sketch' },
      activeSketch: twoLayerSketch(),
      sketchSelectedIds: ['l1'],
    } as never)
  })
})
afterEach(() => { cleanup() })

describe('SketchContextMenu host submenus', () => {
  it('a host without hostMenu sees no change: no submenu, same items', () => {
    const port = createCamOverlaysPort(() => null)
    expect(port.hostMenu).toBeUndefined()
    const { container } = render(<SketchContextMenu port={port} at={{ x: 10, y: 20 }} onClose={() => {}} />)
    expect(container.querySelector('[data-submenu="move-to-layer"]')).toBeNull()
    expect(container.querySelectorAll('.sketch-context-item').length).toBeGreaterThan(0)
  })

  it('a host with the hook: the parent row opens its entries; a click runs the entry and closes', () => {
    const ran: string[] = []
    let closed = 0
    const base = createCamOverlaysPort(() => null)
    const port = {
      ...base,
      hostMenu: (_where: 'selection' | 'empty', ids: readonly string[]) => ({ submenus: [{
        id: 'move-to-layer', label: 'Move to layer',
        items: [
          { id: 'A', label: 'Outline', color: '#4fc3f7', run: () => ran.push(`A:${ids.join()}`) },
          { id: 'B', label: 'Holes', color: '#ff8a65', run: () => ran.push(`B:${ids.join()}`) },
        ],
      }] }),
    }
    const { container } = render(
      <SketchContextMenu port={port} at={{ x: 10, y: 20 }} onClose={() => { closed++ }} />)
    const parent = container.querySelector('[data-submenu="move-to-layer"] .sketch-context-parent') as HTMLButtonElement
    expect(parent).not.toBeNull()
    expect(parent.textContent).toContain('Move to layer')
    expect(container.querySelector('.sketch-context-sub')).toBeNull()
    act(() => { parent.click() })
    expect(parent.getAttribute('aria-expanded')).toBe('true')
    const entries = container.querySelectorAll('.sketch-context-subitem')
    expect(Array.from(entries).map((e) => e.textContent)).toEqual(['Outline', 'Holes'])
    act(() => { (entries[1] as HTMLButtonElement).click() })
    expect(ran).toEqual(['B:l1'])
    expect(closed).toBe(1)
  })

  it('no selection: the hook is asked for empty space only and no submenu shows', () => {
    act(() => { useCamStore.setState({ sketchSelectedIds: [] } as never) })
    let asked = 0
    const port = { ...createCamOverlaysPort(() => null), hostMenu: (where: 'selection' | 'empty') => { if (where === 'selection') asked++; return {} } }
    const { container } = render(<SketchContextMenu port={port} at={{ x: 10, y: 20 }} onClose={() => {}} />)
    expect(asked).toBe(0)
    expect(container.querySelector('[data-submenu="move-to-layer"]')).toBeNull()
  })
})

describe('workbench port: Move to layer moves the live selection', () => {
  const sel = (ids: readonly string[]) => workbenchOverlaysPort.hostMenu!('selection', ids).submenus ?? []
  // Just enough host for a commit to land: a one-node DAG, a history that takes the step, a notice
  // sink that records refusals (the test fails on any).
  const notices: string[] = []
  let payload: Record<string, unknown> = {}
  beforeEach(() => {
    notices.length = 0
    payload = { sketch: twoLayerSketch() }
    sketchSessionStore.bindDeps({
      dag: { getNode: () => ({ payload }), setPayload: (_id: string, p: Record<string, unknown>) => { payload = p } },
      history: { execute: () => {} },
      scheduler: {},
      wrapper: null,
      notice: (m: string) => { notices.push(m) },
      onHistoryStep: () => {},
      onDocumentChanged: () => {},
    } as never)
    sketchSessionStore.begin('sketch3d:mtl', BASE_PLANE_FRAMES.xy, twoLayerSketch())
    sketchSessionStore.setState({ selectedIds: ['l1'] })
  })
  afterEach(() => {
    sketchSessionStore.end()
    sketchSessionStore.bindDeps(null)
    expect(notices).toEqual([])
  })

  const layerOf = (id: string) => {
    const s = sketchSessionStore.getState().sketch!
    return s.entities.find((e) => e.id === id)?.layerId
  }

  it('lists every layer by colour plus New layer…, and moving puts the selection on that layer', () => {
    const subs = sel(['l1'])
    expect(subs).toHaveLength(1)
    const sub = subs[0]
    expect(sub.id).toBe('move-to-layer')
    expect(sub.items.map((i) => i.id)).toEqual(['A', 'B', 'new-layer'])
    expect(sub.items[1].color).toBe('#ff8a65')
    act(() => { sub.items[1].run() })
    expect(layerOf('l1')).toBe('B')
    expect(layerOf('l2')).toBe('A')
    // and the document (what Done writes back) carries it too
    const doc = payload.sketch as Sketch
    expect(doc.entities.find((e) => e.id === 'l1')?.layerId).toBe('B')
  })

  it('New layer… adds a layer and moves the selection into it', () => {
    const sub = sel(['l1'])[0]
    act(() => { sub.items[2].run() })
    const s = sketchSessionStore.getState().sketch!
    expect(s.layers).toHaveLength(3)
    const fresh = s.layers[2]
    expect(layerOf('l1')).toBe(fresh.id)
    expect(s.currentLayerId).toBe('A')
  })

  it('offers nothing when no real entity is selected', () => {
    expect(sel([])).toEqual([])
    expect(sel(['nope'])).toEqual([])
  })
})

describe('Layers dropdown / Properties card helpers', () => {
  it('counts the selection and moves only what is not already on the target', () => {
    const s = twoLayerSketch()
    expect(selectedItemCount(s, ['l1', 'l2', 'ghost'])).toBe(2)
    expect(movableTo(s, ['l1', 'l2'], 'A')).toEqual([])
    expect(movableTo(s, ['l1', 'l2'], 'B')).toEqual(['l1', 'l2'])
  })
})
