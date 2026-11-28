// @vitest-environment jsdom
//
// ONE-PART-EDITOR: right-click in the part editor's 3D view opened nothing (11-02 live walk). It now
// opens one kit menu at the cursor: the selected step's own menu, hide/isolate while they can act,
// Fit to view, Standard view ›, New sketch. Every entry carries a hover line. An open sketch keeps
// its own right-click, and the cards over the view keep theirs.
// 11-02: the right-click first picks what is under the cursor, as a left click does, so a body no
// longer needs a left click before its menu (empty space clears the selection: the view menu).

import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { render, cleanup, act, fireEvent, waitFor } from '@testing-library/react'
import type { ModelActions, ModelSnapshot } from '../../ui2/model/modelPort'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    get length() { return mem.size }, clear: () => mem.clear(), getItem: (k: string) => mem.get(k) ?? null,
    key: (i: number) => Array.from(mem.keys())[i] ?? null, removeItem: (k: string) => { mem.delete(k) }, setItem: (k: string, v: string) => { mem.set(k, String(v)) },
  } satisfies Storage,
})

const { textFor } = await import('../../i18n')
const { partViewMenuItems } = await import('../../ui2/model/partViewMenuItems')
const { PartViewMenu } = await import('../../ui2/model/partViewMenu')
const { EMPTY_SNAPSHOT, setModelPort } = await import('../../ui2/model/modelPort')
const { sketchSessionStore } = await import('../../components/model3d/workbench/sketchSessionStore')
const { BASE_PLANE_FRAMES } = await import('../../components/model3d/workbench/basePlanes')

const words = {
  t: textFor('ui2-model.wo3310'), wb: textFor('sketch-and-model-workbench'),
  s5: textFor('ui2-design.s5'), shell: textFor('ui2-shell.wo3285'), own: textFor('ui2-design.m3b6'),
}
const step = (id: string, name: string) => ({ id, name, kind: 'sketch', suppressed: false, hidden: false, genesis: false }) as unknown as ModelSnapshot['features'][number]
const calls: string[] = []
const act3d: ModelActions = {
  fitView: () => calls.push('fit'), setCameraView: v => calls.push(`view:${v}`), editFeature: id => calls.push(`edit:${id}`),
  toggleSuppress: () => {}, hideSelectedFaces: () => calls.push('hide'), isolateSelection: () => calls.push('isolate'), showAll: () => calls.push('all'),
}

afterEach(() => { cleanup(); calls.length = 0; delete window.__solidsWorkbenchHooks })

describe('the part view menu entries', () => {
  it('nothing selected: Fit, Standard view (Top/Front/Right/Isometric) and New sketch, each with a hover line', () => {
    const items = partViewMenuItems(EMPTY_SNAPSHOT, act3d, words, () => calls.push('sketch'))
    expect(items.map(i => i.id)).toEqual(['fit', 'views', 'new-sketch'])
    expect(items.every(i => (i.hint ?? '').length > 0)).toBe(true)
    const views = items[1].submenu!
    expect(views.map(v => v.label)).toEqual(['Top', 'Front', 'Right', 'Isometric'])
    expect(views.every(v => (v.hint ?? '').length > 0)).toBe(true)
    views[0].run(); items[0].run(); items[2].run()
    expect(calls).toEqual(['view:top', 'fit', 'sketch'])
  })

  it('a selected step leads with its own step menu; hide/isolate/show all appear only while they can act', () => {
    const snap: ModelSnapshot = {
      ...EMPTY_SNAPSHOT, features: [step('s1', 'Sketch on XY')], selectedId: 's1',
      display: { visibility: { faces: 2, bodies: 0, isolate: false, hidden: true } } as ModelSnapshot['display'],
    }
    const items = partViewMenuItems(snap, act3d, words, null)
    expect(items.map(i => i.id)).toEqual(['edit', 'switch', 'hide-faces', 'show-all', 'fit', 'views'])
    expect(items.every(i => (i.hint ?? '').length > 0)).toBe(true)
    items[0].run()
    expect(calls).toEqual(['edit:s1'])
  })

  it('a body picked in the view (its face clicked) offers the Bodies row menu as one Body flyout, each entry with a hover line', () => {
    const body = { id: 'b1', name: 'Body 1', visible: true, inCam: true, color: '#888888' } as unknown as ModelSnapshot['bodies'][number]
    const snap: ModelSnapshot = { ...EMPTY_SNAPSHOT, bodies: [body], selectedId: 'b1' }
    const acts: ModelActions = { ...act3d, showBodyInCam: id => calls.push(`cam:${id}`), isolateBody: id => calls.push(`iso:${id}`), disposeBody: () => {} }
    const items = partViewMenuItems(snap, acts, words, null)
    expect(items.map(i => i.id)).toEqual(['body', 'fit', 'views'])
    const sub = items[0].submenu!
    expect(sub.map(i => i.id)).toEqual(['show-in-cam', 'isolate', 'dispose'])
    expect([items[0], ...sub].every(i => (i.hint ?? '').length > 0)).toBe(true)
    expect(sub[2].danger).toBe(true)
    sub[0].run(); sub[1].run()
    expect(calls).toEqual(['cam:b1', 'iso:b1'])
  })

  it('a runtime with no actions offers nothing (no dead entries)', () => {
    expect(partViewMenuItems(EMPTY_SNAPSHOT, {}, words, null)).toEqual([])
  })
})

describe('the part view right-click', () => {
  // a fixed port, so the fake view hooks below stand only for the click-pick
  let undoPort: () => void = () => {}
  beforeEach(() => { undoPort = setModelPort({ snapshot: () => EMPTY_SNAPSHOT, subscribe: () => () => {}, actions: act3d }) })
  // Unmount subscribers before restoring the hosted port: the click-pick hooks below are partial.
  afterEach(() => { cleanup(); undoPort() })
  function mount() {
    const r = render(<div data-testid="ui2-model-view"><canvas data-testid="cv" /><div className="ui2-overlays"><button data-testid="card">x</button></div></div>)
    // the listener attaches to the view already in the document
    const m = render(<PartViewMenu active />)
    return { ...r, rerenderMenu: m }
  }

  it('opens the menu at the cursor on the view', async () => {
    const { getByTestId } = mount()
    act(() => { fireEvent.contextMenu(getByTestId('cv'), { clientX: 300, clientY: 200 }) })
    await waitFor(() => expect(document.querySelector('[data-testid="part-view-menu"]')).not.toBeNull())
  })

  it('picks what is under the cursor first (as a left click does), then opens the menu', async () => {
    const picks: string[] = []
    let finish: () => void = () => {}
    window.__solidsWorkbenchHooks = { selectAt: (x: number, y: number) => { picks.push(`${x},${y}`); return new Promise<void>(r => { finish = r }) } } as never
    const { getByTestId } = mount()
    act(() => { fireEvent.contextMenu(getByTestId('cv'), { clientX: 300, clientY: 200 }) })
    expect(picks).toEqual(['300,200'])
    // the menu waits for the pick, so it opens about the picked body, not the old selection
    expect(document.querySelector('[data-testid="part-view-menu"]')).toBeNull()
    await act(async () => { finish() })
    await waitFor(() => expect(document.querySelector('[data-testid="part-view-menu"]')).not.toBeNull())
  })

  it('a pan, a card, or an open sketch never picks', async () => {
    const picks: string[] = []
    window.__solidsWorkbenchHooks = { selectAt: async (x: number, y: number) => { picks.push(`${x},${y}`) } } as never
    const { getByTestId } = mount()
    act(() => {
      fireEvent.pointerDown(getByTestId('cv'), { button: 2, clientX: 100, clientY: 100 })
      fireEvent.contextMenu(getByTestId('cv'), { clientX: 160, clientY: 100 })
      fireEvent.contextMenu(getByTestId('card'), { clientX: 10, clientY: 10 })
    })
    sketchSessionStore.begin('sketch3d:pvm2', BASE_PLANE_FRAMES.xy, {
      id: 'pvm2', layers: [], currentLayerId: '', entities: [], constraints: [], dimensions: [], solveStatus: null,
    } as never)
    try { act(() => { fireEvent.contextMenu(getByTestId('cv'), { clientX: 300, clientY: 200 }) }) } finally { sketchSessionStore.end() }
    expect(picks).toEqual([])
  })

  it('leaves the cards over the view alone', () => {
    const { getByTestId } = mount()
    act(() => { fireEvent.contextMenu(getByTestId('card'), { clientX: 10, clientY: 10 }) })
    expect(document.querySelector('[data-testid="part-view-menu"]')).toBeNull()
  })

  it('a right-button drag (pan) opens nothing', () => {
    const { getByTestId } = mount()
    act(() => {
      fireEvent.pointerDown(getByTestId('cv'), { button: 2, clientX: 100, clientY: 100 })
      fireEvent.contextMenu(getByTestId('cv'), { clientX: 160, clientY: 100 })
    })
    expect(document.querySelector('[data-testid="part-view-menu"]')).toBeNull()
  })

  it('an open sketch keeps its own right-click', () => {
    sketchSessionStore.begin('sketch3d:pvm', BASE_PLANE_FRAMES.xy, {
      id: 'pvm', layers: [], currentLayerId: '', entities: [], constraints: [], dimensions: [], solveStatus: null,
    } as never)
    try {
      const { getByTestId } = mount()
      act(() => { fireEvent.contextMenu(getByTestId('cv'), { clientX: 300, clientY: 200 }) })
      expect(document.querySelector('[data-testid="part-view-menu"]')).toBeNull()
    } finally { sketchSessionStore.end() }
  })
})
