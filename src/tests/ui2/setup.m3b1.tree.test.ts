// M3 B1: the Project tree as data (src/ui2/setup/bedTree.ts): setup letters, the Active setup filter,
// gear openings per setup and hold-down numbers, read through the bed contracts.
import { describe, expect, it } from 'vitest'
import type { Project, Setup, WorkholdingInstance } from '../../types'
import { buildBedTree, partChips, setupLetter } from '../../ui2/setup/bedTree'

const pose = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }
const setup = (id: string, extra: Partial<Setup> = {}): Setup => ({ id, name: id, wcs: { label: 'G54' }, operations: [], notes: '', ...extra } as unknown as Setup)
const inst = (id: string, definitionId: string, extra: Partial<WorkholdingInstance> = {}): WorkholdingInstance => ({
  id, definitionId, definitionRevision: 1, setupScope: { kind: 'all' }, worldPose: pose, jointValuesMm: { jaw: 40 }, ...extra,
})
const project = (extra: Partial<Project> = {}) => ({
  machine: { id: 'm', name: 'Mill' },
  activeSetupId: 'A',
  setups: [setup('A'), setup('B', { gear: [{ equipmentId: 'v1', off: true }] }), setup('C')],
  beds: [{ id: 'b1', name: 'Bed 1', setupIds: ['A', 'B'], tableItemIds: ['v1'] }, { id: 'b2', name: 'Bed 2', setupIds: ['C'], tableItemIds: [] }],
  geometry: [{ id: 'part', name: 'Part', format: 'stl', ...pose }, { id: 'sk', name: 'Sketch', format: 'sketch', ...pose }],
  workholding: {
    definitions: [
      { id: 'vise', revision: 1, name: 'Vise', kind: 'vise', components: [{ id: 'jaw', name: 'Jaw', geometryId: 'x', localPose: pose, joint: { kind: 'linear', axis: { x: 1, y: 0, z: 0 }, minMm: 0, maxMm: 100 } }] },
      { id: 'toe', revision: 1, name: 'Toe clamp', kind: 'clamp', components: [] },
    ],
    instances: [inst('v1', 'vise'), inst('t1', 'toe', { setupScope: { kind: 'setups', setupIds: ['A'] } }), inst('t2', 'toe', { setupScope: { kind: 'setups', setupIds: ['A'] } })],
  },
  ...extra,
}) as unknown as Project

describe('bed tree', () => {
  it('letters run A, B ... Z, AA', () => {
    expect([setupLetter(0), setupLetter(1), setupLetter(25), setupLetter(26)]).toEqual(['A', 'B', 'Z', 'AA'])
  })

  it('every bed lists all its setups (no Active setup filter); the active bed is marked', () => {
    // Owner 11-08: "Each bed gets its own collapsible area in the tree."
    const tree = buildBedTree(project())
    expect(tree.map(b => [b.bed.id, b.active, b.setups.map(s => s.letter)])).toEqual([['b1', true, ['A', 'B']], ['b2', false, ['C']]])
  })

  it('reads the bed gear per setup: its opening, or off', () => {
    const [bed] = buildBedTree(project())
    expect(bed.setups.map(s => s.gear.map(g => [g.instance.id, g.off, g.openingMm]))).toEqual([[['v1', false, 40]], [['v1', true, 40]]])
  })

  it('numbers two hold-downs of one kind and lists parts, not sketches', () => {
    const [bed] = buildBedTree(project())
    expect(bed.setups[0].holdDowns.map(h => [h.instance.id, h.number])).toEqual([['t1', 1], ['t2', 2]])
    expect(bed.setups[0].links.map(l => l.name)).toEqual(['Part'])
  })

  it('chips a part with the letters of the setups that link it, the active one filled', () => {
    expect(partChips(project(), 'part').map(c => [c.letter, c.active])).toEqual([['A', true], ['B', false], ['C', false]])
    const linked = project({ setups: [setup('A', { partLinks: [] }), setup('B'), setup('C', { partLinks: [] })] })
    expect(partChips(linked, 'part').map(c => c.letter)).toEqual(['B'])
  })
})
