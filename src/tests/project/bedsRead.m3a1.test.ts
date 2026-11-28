// UI M3 lane A1: what the screens read through the contract helpers. Saved beds keep every setup
// on exactly one bed even when an older route adds or removes a setup or a vise, and a second
// side reads its parts turned over about its own axis.
import { describe, expect, it } from 'vitest'
import type { Project, Setup, WorkholdingInstance } from '../../types'
import type { Bed } from '../../types/beds'
import { bedOfSetup, bedsOf, partLinksOf, tableItemsOf } from '../../lib/project/beds'

const setup = (id: string, extra: Partial<Setup> = {}): Setup => ({ id, name: id, operations: [], notes: '', ...extra } as unknown as Setup)
const instance = (id: string, definitionId: string): WorkholdingInstance => ({
  id, definitionId, definitionRevision: 1, setupScope: { kind: 'all' },
  worldPose: { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }, jointValuesMm: {},
})
const zero = { x: 0, y: 0, z: 0 }
const project = (extra: Partial<Project> = {}) => ({
  machine: { id: 'project-machine' },
  setups: [setup('A'), setup('B'), setup('C')],
  geometry: [{ id: 'part', position: { x: 10, y: 20, z: 0 }, rotation: zero }],
  workholding: {
    definitions: [
      { id: 'vise', revision: 1, name: 'Vise', kind: 'vise', components: [] },
      { id: 'clamp', revision: 1, name: 'Clamp', kind: 'clamp', components: [] },
    ],
    instances: [instance('v1', 'vise'), instance('v2', 'vise'), instance('c1', 'clamp')],
  },
  ...extra,
}) as unknown as Project
const ids = (beds: Bed[] | null) => beds?.map(b => [b.id, b.setupIds, b.tableItemIds])

describe('reading beds and links (UI M3 A1)', () => {
  it('keeps every setup on exactly one bed when older routes add or remove setups', () => {
    const p = project({
      setups: [setup('A'), setup('C'), setup('D')],
      beds: [{ id: 'b1', name: 'Bed 1', setupIds: ['A', 'B'], tableItemIds: ['v1', 'gone'] }, { id: 'b2', name: 'Bed 2', setupIds: ['A', 'C'], tableItemIds: [] }],
    })
    expect(ids(bedsOf(p))).toEqual([['b1', ['A', 'D'], ['v1', 'v2']], ['b2', ['C'], []]])
    expect(bedOfSetup(p, 'D')?.id).toBe('b1')
    expect(tableItemsOf(p, bedsOf(p)[0]).map(i => i.id)).toEqual(['v1', 'v2'])
    const tidy = project({ beds: [{ id: 'b1', name: 'Bed 1', setupIds: ['A', 'B', 'C'], tableItemIds: ['v1', 'v2'] }] })
    expect(bedsOf(tidy)).toBe(tidy.beds)
  })
  it('a second side reads its parts turned over about its own axis', () => {
    const p = project({ setups: [setup('A'), setup('B', { flipOf: { setupId: 'A', axis: 'y' } })] })
    expect(partLinksOf(p, p.setups[0])[0].turn).toBe('none')
    expect(partLinksOf(p, p.setups[1])[0].turn).toBe('y')
  })

})
