// @vitest-environment jsdom
//
// More than one way in (the owner's rule, 11-02 audit of the part editor). Second routes added:
//   * Extrude: a sketch step's right-click (Steps row, history chip, part view) beside the ribbon's.
//   * New layer and Show constraints: the sketch's empty-space right-click beside the Layers panel
//     and the Constrain menu, through the sketch menu's ONE host hook (hostMenu), which also carries
//     Move to layer on a selection. The empty-space menu stays at 8 top rows or fewer.
//   * Revert part (option C, 11-05; was Done and Discard): the part view right-click beside the part's card.
import { describe, it, expect, afterEach } from 'vitest'
import { render, cleanup, act } from '@testing-library/react'
import type { ModelActions, ModelSnapshot } from '../../ui2/model/modelPort'
import type { Sketch } from '../../lib/sketch/types'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    get length() { return mem.size }, clear: () => mem.clear(), getItem: (k: string) => mem.get(k) ?? null,
    key: (i: number) => Array.from(mem.keys())[i] ?? null, removeItem: (k: string) => { mem.delete(k) }, setItem: (k: string, v: string) => { mem.set(k, String(v)) },
  } satisfies Storage,
})

const { textFor } = await import('../../i18n')
const { stepMenuItems } = await import('../../ui2/model/featureMenu')
const { buildSketchContextMenu, groupSketchContextMenu } = await import('../../lib/sketch/contextMenu')
const { createBlankSketch } = await import('../../lib/sketch/blankSketch')
const { SketchContextMenu } = await import('../../components/sketcher/overlays/SketchContextMenu')
const { createCamOverlaysPort } = await import('../../components/viewport/camOverlaysPort')
const { workbenchOverlaysPort } = await import('../../components/model3d/workbench/workbenchOverlaysPort')
const { sketchSessionStore } = await import('../../components/model3d/workbench/sketchSessionStore')
const { useCamStore } = await import('../../store')

const words = { t: textFor('ui2-model.wo3310'), wb: textFor('sketch-and-model-workbench'), s5: textFor('ui2-design.s5') }
const row = (id: string, kind: string) => ({ id, name: id, kind, suppressed: false, hidden: false, genesis: false }) as unknown as ModelSnapshot['features'][number]

afterEach(() => { cleanup(); sketchSessionStore.__reset() })

describe('Extrude from a sketch step', () => {
  it('a sketch step offers Extrude (with a hover line) and runs it on that sketch; other steps do not', () => {
    const ran: string[] = []
    const act3d: ModelActions = { extrudeSketch: id => ran.push(id), editFeature: () => {} }
    const rows = [row('s1', 'sketch'), row('f1', 'feature')]
    const sketchItems = stepMenuItems(rows, 0, act3d, words)
    const extrude = sketchItems.find(i => i.id === 'extrude')
    expect(extrude?.label).toBe('Extrude')
    expect((extrude?.hint ?? '').length).toBeGreaterThan(0)
    extrude?.run()
    expect(ran).toEqual(['s1'])
    expect(stepMenuItems(rows, 1, act3d, words).some(i => i.id === 'extrude')).toBe(false)
    // a runtime without the action draws no dead entry
    expect(stepMenuItems(rows, 0, { editFeature: () => {} }, words).some(i => i.id === 'extrude')).toBe(false)
  })
})

describe('the sketch empty-space right-click', () => {
  it('the workbench host offers New layer and Show constraints (checked as it stands, with a hover line); Show constraints toggles', () => {
    const items = workbenchOverlaysPort.hostMenu!('empty', []).items ?? []
    expect(items.map(i => i.id)).toEqual(['new-layer', 'show-constraints'])
    const show = items[1]
    expect(show.label).toBe('Show constraints')
    expect(show.checked).toBe(true)
    expect((show.hint ?? '').length).toBeGreaterThan(0)
    show.run()
    expect(sketchSessionStore.getState().glyphsVisible).toBe(false)
    expect(workbenchOverlaysPort.hostMenu!('empty', []).items?.[1].checked).toBe(false)
  })

  it('the host rows draw after the menu\'s own, and the top level stays at 8 rows or fewer', () => {
    act(() => { useCamStore.setState({ viewer: { ...useCamStore.getState().viewer, mode: 'sketch' }, activeSketch: { ...createBlankSketch('layer-1') } as Sketch, sketchSelectedIds: [] } as never) })
    const ran: string[] = []
    const port = { ...createCamOverlaysPort(() => null), hostMenu: () => ({ items: [
      { id: 'new-layer', label: 'New layer', run: () => ran.push('layer') },
      { id: 'show-constraints', label: 'Show constraints', checked: true, run: () => ran.push('show') },
    ] }) }
    const { container } = render(<SketchContextMenu port={port} at={{ x: 10, y: 20 }} onClose={() => {}} />)
    const menu = container.querySelector('.sketch-context-menu') as HTMLElement
    const top = Array.from(menu.children).filter(c => c.querySelector(':scope > button, :scope > .sketch-context-parent, button') !== null)
    expect(top.length).toBeLessThanOrEqual(8)
    const show = container.querySelector('[data-host-item="show-constraints"] button') as HTMLButtonElement
    expect(show.getAttribute('role')).toBe('menuitemcheckbox')
    expect(show.getAttribute('aria-checked')).toBe('true')
    act(() => { show.click() })
    expect(ran).toEqual(['show'])
    // the count the rule is about, from the model too
    const own = groupSketchContextMenu(buildSketchContextMenu({ state: { tool: 'select', chain: null }, sketch: createBlankSketch('layer-1'), selectedIds: [], constructionMode: false }))
    expect(own.length + 2).toBeLessThanOrEqual(8)
  })
})

// Option C (the owner 11-05, rule 7 repin): no part-level Done; Revert part is the part command
describe('Revert part in command search', () => {
  it('the Design lane registers it with a help line, unavailable (with a reason) while no part is open', async () => {
    const { registration } = await import('../../ui2/model/registration')
    const cmds = (registration.commands ?? []).filter(c => c.id === 'design.revert' || c.id === 'design.done' || c.id === 'design.discard')
    expect(cmds.map(c => c.id)).toEqual(['design.revert'])
    for (const c of cmds) {
      expect(c.helpKey).toBeDefined()
      const a = c.availability({ workspace: 'model' })
      expect(a.ready).toBe(false)
    }
  })
})
