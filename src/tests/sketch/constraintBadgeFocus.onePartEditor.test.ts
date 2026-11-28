// @vitest-environment jsdom
// ONE-PART-EDITOR (11-02 workflow walk): a constrained part sketch was buried in constraint badges
// (P, T, =, H on every edge). With "Show constraints" off a part sketch now draws only the badges of
// what is selected or hovered (and every conflict); on still draws them all.
import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { SketchLayer, constraintNames } from '../../lib/sketch/sketcher/sketchLayer'
import type { Sketch, SketchViewState } from '../../lib/sketch/sketcher'

const sketch = (): Sketch => ({
  id: 's', layers: [{ id: 'L', name: 'Layer 1', color: '#4fc3f7', lineLook: 'solid', visible: true, locked: false }], currentLayerId: 'L',
  entities: [
    { id: 'l1', kind: 'line', construction: false, start: { x: 0, y: 0 }, end: { x: 10, y: 0 } },
    { id: 'l2', kind: 'line', construction: false, start: { x: 0, y: 5 }, end: { x: 10, y: 5 } },
    { id: 'l3', kind: 'line', construction: false, start: { x: 0, y: 9 }, end: { x: 10, y: 9 } },
  ],
  constraints: [
    { id: 'h1', kind: 'horizontal', line: 'l1' },
    { id: 'h2', kind: 'horizontal', line: 'l2' },
    { id: 'h3', kind: 'horizontal', line: 'l3' },
  ] as Sketch['constraints'],
  dimensions: [], solveStatus: null,
})
const view = (v: Partial<SketchViewState>): SketchViewState => ({ selectedIds: new Set(), glyphsVisible: false, editingId: null, ...v })
const badges = (layer: SketchLayer) => layer.group.children.filter(c => c instanceof THREE.Sprite).map(c => c.name).sort()

describe('focused constraint badges', () => {
  it('names a constraint by the entities it ties', () => {
    expect(constraintNames(sketch().constraints[0])).toContain('l1')
  })

  it('show constraints on: every badge; off: none for nothing selected, only the selected item\'s, and the hovered item\'s', () => {
    const layer = new SketchLayer()
    layer.update(sketch(), view({ glyphsVisible: true, glyphsFocus: true }))
    expect(badges(layer)).toEqual(['h1', 'h2', 'h3'])
    layer.update(sketch(), view({ glyphsFocus: true }))
    expect(badges(layer)).toEqual([])
    layer.update(sketch(), view({ glyphsFocus: true, selectedIds: new Set(['l2']) }))
    expect(badges(layer)).toEqual(['h2'])
    layer.setHover('l3')
    expect(badges(layer)).toEqual(['h2', 'h3'])
    layer.dispose()
  })

  it('a conflicting constraint always shows; a host without focus keeps the old all-or-nothing', () => {
    const layer = new SketchLayer()
    const conflicted = { ...sketch(), solveStatus: { conflicting: ['h3'] } as unknown as Sketch['solveStatus'] }
    layer.update(conflicted, view({ glyphsFocus: true }))
    expect(badges(layer)).toEqual(['h3'])
    layer.update(sketch(), view({ selectedIds: new Set(['l2']) }))
    expect(badges(layer)).toEqual([])
    layer.dispose()
  })
})

describe('the part editor default', () => {
  it('starts "Show constraints" off once (one constant), leaves the shared store default on, and keeps a later choice', async () => {
    const { sketchSessionStore } = await import('../../components/model3d/workbench/sketchSessionStore')
    const { applyPartSketchConstraintDefault, PART_SKETCH_SHOWS_ALL_CONSTRAINTS } = await import('../../ui2/sketch/session')
    sketchSessionStore.__reset()
    // the old UI's Model workbench shares this store: its default stays on
    expect(sketchSessionStore.getState().glyphsVisible).toBe(true)
    expect(sketchSessionStore.getViewState().glyphsFocus).toBe(false)
    expect(PART_SKETCH_SHOWS_ALL_CONSTRAINTS).toBe(false)
    applyPartSketchConstraintDefault()
    expect(sketchSessionStore.getState().glyphsVisible).toBe(false)
    expect(sketchSessionStore.getViewState().glyphsFocus).toBe(true)
    sketchSessionStore.toggleGlyphsVisible()
    applyPartSketchConstraintDefault()
    expect(sketchSessionStore.getState().glyphsVisible).toBe(true)
    sketchSessionStore.__reset()
    sketchSessionStore.glyphsFocus = false
  })
})
