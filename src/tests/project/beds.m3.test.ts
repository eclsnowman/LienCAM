// UI M3 contracts: a project with no beds reads as one bed holding every setup, with clamps as
// hold-downs and vises as table gear; saved beds, links and gear state win when present.
import { describe, expect, it } from 'vitest'
import type { Project, Setup, WorkholdingInstance } from '../../types'
import {
  bedOfSetup, bedsOf, DEFAULT_BED_ID, gearStateIn, holdDownsOf, isObjectHidden, objectKey, partLinksOf, setupsLinkingPart,
  tableItemsOf,
} from '../../lib/project/beds'

const setup = (id: string, extra: Partial<Setup> = {}): Setup => ({ id, name: id, operations: [], notes: '', ...extra } as unknown as Setup)
const instance = (id: string, definitionId: string, setupIds?: string[]): WorkholdingInstance => ({
  id, definitionId, definitionRevision: 1,
  setupScope: setupIds ? { kind: 'setups', setupIds } : { kind: 'all' },
  worldPose: { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } },
  jointValuesMm: { jaw: 40 },
})
const project = (extra: Partial<Project> = {}) => ({
  machine: { id: 'm' },
  setups: [setup('A'), setup('B')],
  geometry: [
    { id: 'part', position: { x: 1, y: 2, z: 3 }, rotation: { x: 0, y: 0, z: 0 } },
    { id: 'vise-body', position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } },
  ],
  workholding: {
    definitions: [
      { id: 'vise', revision: 1, name: 'Vise', kind: 'vise', components: [{ id: 'body', name: 'Body', geometryId: 'vise-body', localPose: { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } } }] },
      { id: 'clamp', revision: 1, name: 'Clamp', kind: 'clamp', components: [] },
    ],
    instances: [instance('v1', 'vise'), instance('c1', 'clamp', ['B'])],
  },
  ...extra,
}) as unknown as Project

describe('beds contracts (UI M3)', () => {
  it('reads a project with no beds as one bed holding every setup and the table gear', () => {
    const p = project()
    const beds = bedsOf(p)
    expect(beds.map(b => [b.id, b.setupIds, b.tableItemIds])).toEqual([[DEFAULT_BED_ID, ['A', 'B'], ['v1']]])
    expect(bedOfSetup(p, 'B')?.id).toBe(DEFAULT_BED_ID)
    expect(tableItemsOf(p, beds[0]).map(i => i.id)).toEqual(['v1'])
  })

  it('puts clamps under the setups their scope names', () => {
    const p = project()
    expect(holdDownsOf(p, 'A')).toEqual([])
    expect(holdDownsOf(p, 'B').map(i => i.id)).toEqual(['c1'])
  })

  it('links every part row, not workholding shapes, when a setup has no links', () => {
    const p = project()
    const links = partLinksOf(p, p.setups[0])
    expect(links.map(l => [l.partId, l.turn, l.pose.position])).toEqual([['part', 'none', { x: 1, y: 2, z: 3 }]])
    expect(setupsLinkingPart(p, 'part').map(s => s.id)).toEqual(['A', 'B'])
  })

  it('uses saved beds, links and per-setup gear state', () => {
    const turned = { id: 'l1', partId: 'part', partKind: 'geometry' as const, pose: { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }, turn: 'x' as const }
    const p = project({
      beds: [{ id: 'b1', name: 'Bed 1', setupIds: ['A'], tableItemIds: [] }, { id: 'b2', name: 'Bed 2', setupIds: ['B'], tableItemIds: ['v1'] }],
      setups: [setup('A', { partLinks: [] }), setup('B', { partLinks: [turned], gear: [{ equipmentId: 'v1', jointValuesMm: { jaw: 84 } }] })],
    })
    expect(bedOfSetup(p, 'B')?.id).toBe('b2')
    expect(partLinksOf(p, p.setups[0])).toEqual([])
    expect(setupsLinkingPart(p, 'part').map(s => s.id)).toEqual(['B'])
    const v1 = p.workholding!.instances[0]
    expect(gearStateIn(p.setups[1], v1)).toEqual({ off: false, jointValuesMm: { jaw: 84 } })
    expect(gearStateIn(p.setups[0], v1)).toEqual({ off: false, jointValuesMm: { jaw: 40 } })
  })

  it('keys tree objects stably', () => {
    expect(objectKey({ kind: 'part-link', setupId: 'A', linkId: 'l1' })).toBe('part-link:A:l1')
    expect(objectKey({ kind: 'bed', bedId: 'b1' })).toBe('bed:b1')
  })
})

describe('isObjectHidden (UI M3)', () => {
  it('reads bed and link flags, and hiddenObjects for the rest', () => {
    const link = { id: 'l1', partId: 'part', partKind: 'geometry' as const, pose: { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }, turn: 'none' as const, hidden: true }
    const p = project({
      beds: [{ id: 'b1', name: 'Bed 1', setupIds: ['A', 'B'], tableItemIds: ['v1'], hidden: true }],
      setups: [setup('A', { partLinks: [link] }), setup('B')],
      hiddenObjects: ['stock:B', 'table-item:b1:v1:A'],
    })
    expect(isObjectHidden(p, { kind: 'bed', bedId: 'b1' })).toBe(true)
    expect(isObjectHidden(p, { kind: 'part-link', setupId: 'A', linkId: 'l1' })).toBe(true)
    expect(isObjectHidden(p, { kind: 'stock', setupId: 'B' })).toBe(true)
    expect(isObjectHidden(p, { kind: 'stock', setupId: 'A' })).toBe(false)
    expect(isObjectHidden(p, { kind: 'table-item', bedId: 'b1', instanceId: 'v1', setupId: 'A' })).toBe(true)
    expect(isObjectHidden(p, { kind: 'table-item', bedId: 'b1', instanceId: 'v1' })).toBe(false)
  })
})
