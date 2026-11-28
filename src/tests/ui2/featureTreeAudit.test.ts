// @vitest-environment jsdom
// Feature tree audit (11-04): rename, reorder, switch off, delete and edit an earlier step, each
// checked for undo and rebuild on Modeled Part Test1. Fixed here:
//   * Move up / Move down on a step (the new UI had no way to reorder; the old tree's drag did),
//     through the dag's own reorder, with a dimmed entry and why when the history forbids it;
//   * Undo names the step: "switch off Chamfer F2" (the tree's word), and a delete with its
//     dependents reads "delete Extrude F1", not "the last change".
// The status lines for switch off / on and delete are checked live (evidence README).
import { describe, expect, it } from 'vitest'
import type { ModelActions, ModelSnapshot } from '../../ui2/model/modelPort'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  get length() { return mem.size }, clear: () => mem.clear(), getItem: (k: string) => mem.get(k) ?? null,
  key: (i: number) => [...mem.keys()][i] ?? null, removeItem: (k: string) => { mem.delete(k) }, setItem: (k: string, v: string) => { mem.set(k, String(v)) },
} })

const { textFor } = await import('../../i18n')
const { stepMenuItems } = await import('../../ui2/model/featureMenu')
const { stepMoveTarget } = await import('../../components/model3d/runtime/useModelPort')
const { describeHistoryEntry } = await import('../../components/model3d/runtime/useDialogsAndModes')

const words = { t: textFor('ui2-model.wo3310'), wb: textFor('sketch-and-model-workbench'), s5: textFor('ui2-design.s5') }
const wbText = (key: string, vars?: Record<string, string>): string => String(textFor('sketch-and-model-workbench')(key as never, vars as never))
const row = (id: string, kind = 'feature') => ({ id, name: id, kind, suppressed: false, hidden: false, genesis: false }) as unknown as ModelSnapshot['features'][number]

describe('Move up / Move down on a step', () => {
  it('stepMoveTarget: the index the dag reorder takes (a position in the order without the step)', () => {
    const order = ['o', 's1', 'e1', 'f1', 'c1']
    expect(stepMoveTarget(order, 'f1', 'e1', 'before')).toBe(2)
    expect(stepMoveTarget(order, 'e1', 'f1', 'after')).toBe(3)
    expect(stepMoveTarget(order, 'c1', 's1', 'after')).toBe(2)
    expect(stepMoveTarget(order, 'x', 's1', 'after')).toBeNull()
    expect(stepMoveTarget(order, 'c1', 'x', 'after')).toBeNull()
  })

  it('a step offers both moves; a free move runs past its neighbour', () => {
    const moved: string[] = []
    const act: ModelActions = { editFeature: () => {}, moveStepCheck: () => null, moveStep: (id, to, side) => moved.push(`${id} ${side} ${to}`) }
    const rows = [row('e1'), row('f1'), row('c1')]
    const items = stepMenuItems(rows, 1, act, words)
    const up = items.find(i => i.id === 'move-up')!, down = items.find(i => i.id === 'move-down')!
    expect([up.label, down.label]).toEqual(['Move up', 'Move down'])
    expect(up.reason).toBeUndefined()
    up.run(); down.run()
    expect(moved).toEqual(['f1 before e1', 'f1 after c1'])
  })

  it('a move the history forbids is dimmed with why (rule 11) and does nothing', () => {
    const moved: string[] = []
    const act: ModelActions = {
      editFeature: () => {}, moveStep: id => moved.push(id),
      moveStepCheck: (_id, _to, side) => (side === 'before' ? { kind: 'uses', name: 'Extrude F1' } : { kind: 'usedBy', name: 'Chamfer F2' }),
    }
    const rows = [row('e1'), row('f1'), row('c1')]
    const items = stepMenuItems(rows, 1, act, words)
    expect(items.find(i => i.id === 'move-up')!.reason).toBe('It uses Extrude F1, which must come first.')
    expect(items.find(i => i.id === 'move-down')!.reason).toBe('Chamfer F2 uses it, so it must come first.')
    items.find(i => i.id === 'move-up')!.run()
    expect(moved).toEqual([])
    // the first and last steps say so
    expect(stepMenuItems(rows, 0, { ...act, moveStepCheck: () => null }, words).find(i => i.id === 'move-up')!.reason).toBe('It is the first step.')
    expect(stepMenuItems(rows, 2, { ...act, moveStepCheck: () => null }, words).find(i => i.id === 'move-down')!.reason).toBe('It is the last step.')
  })

  it('a runtime without the action draws no dead entry', () => {
    expect(stepMenuItems([row('e1'), row('f1')], 1, { editFeature: () => {} }, words).some(i => i.id.startsWith('move-'))).toBe(false)
  })
})

describe('Undo names the step', () => {
  const nameOf = (id: string) => ({ e1: 'Extrude F1', c2: 'Chamfer F2', f3: 'Fillet F3' } as Record<string, string>)[id] ?? id

  it('switch off / on, in the tree\'s own words', () => {
    expect(describeHistoryEntry({ type: 'setSuppressed', id: 'c2', suppressed: true }, nameOf, wbText)).toBe('switch off Chamfer F2')
    expect(describeHistoryEntry({ type: 'setSuppressed', id: 'c2', suppressed: false }, nameOf, wbText)).toBe('switch on Chamfer F2')
  })

  it('a rename reads "rename to Base plate" (feature tree rename, the owner 11-04)', () => {
    expect(describeHistoryEntry({ type: 'renameNode', id: 'e1', name: 'Base plate' }, nameOf, wbText)).toBe('rename to Base plate')
  })

  it('a delete with its dependents (leaf first) names the step the user deleted', () => {
    const composite = { type: 'composite', commands: [{ type: 'removeNode', id: 'f3' }, { type: 'removeNode', id: 'c2' }, { type: 'removeNode', id: 'e1' }] }
    expect(describeHistoryEntry(composite, nameOf, wbText)).toBe(wbText('SolidsWorkbenchPage.stepDelete', { value1: 'Extrude F1' }))
  })
})
