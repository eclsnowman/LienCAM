// UI M3 lane A1: beds are real records (a bed has a machine and holds setups in run order) and
// parts are linked into setups with their own pose, turn and grid. Saved beds keep every setup on
// exactly one bed even when an older route adds or removes a setup.
import { describe, expect, it } from 'vitest'
import type { MachineConfig, Project, Setup, WorkholdingInstance } from '../../types'
import type { Bed, PartLink } from '../../types/beds'
import { partLinksOf, setupsLinkingPart } from '../../lib/project/beds'
import {
  nextBedName, withBedAdded, withBedPatched, withBedRemoved, withSetupOnBed, withTableItemOnBed,
} from '../../lib/project/bedEdits'
import {
  linkCopyOffsets, linkCopyTransforms, linkQuantity, nextTurn, turnMat4, withPartLinked, withPartLinkPatched,
  withPartUnlinked,
} from '../../lib/project/partLinks'
import { transformPoint } from '../../lib/workholding/pose'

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
const near = (v: { x: number; y: number; z: number }) => ({ x: +v.x.toFixed(6) + 0, y: +v.y.toFixed(6) + 0, z: +v.z.toFixed(6) + 0 })

describe('beds (UI M3 A1)', () => {
  it('adds an empty bed on the project machine and names it after the last', () => {
    const p = project()
    const beds = withBedAdded(p)
    expect(ids(beds)).toEqual([['bed-1', ['A', 'B', 'C'], ['v1', 'v2']], ['bed-2', [], []]])
    expect(beds[1].name).toBe('Bed 2')
    expect(beds[1].machine).toBeUndefined()
    expect(nextBedName([{ ...beds[0], name: 'Bed 2' }])).toBe('Bed 3')
  })

  it('moves a setup between beds at a place in the run order', () => {
    const p = project({ beds: [{ id: 'b1', name: 'Bed 1', setupIds: ['A', 'B'], tableItemIds: ['v1'] }, { id: 'b2', name: 'Bed 2', setupIds: ['C'], tableItemIds: ['v2'] }] })
    expect(ids(withSetupOnBed(p, 'A', 'b2', 0))).toEqual([['b1', ['B'], ['v1']], ['b2', ['A', 'C'], ['v2']]])
    expect(ids(withSetupOnBed(p, 'B', 'b1', 0))).toEqual([['b1', ['B', 'A'], ['v1']], ['b2', ['C'], ['v2']]])
    expect(withSetupOnBed(p, 'nope', 'b2')).toBeNull()
    expect(ids(withTableItemOnBed(p, 'v1', 'b2'))).toEqual([['b1', ['A', 'B'], []], ['b2', ['C'], ['v2', 'v1']]])
  })

  it('removing a bed hands its setups and gear to the bed before it; the last bed stays', () => {
    const p = project({ beds: [{ id: 'b1', name: 'Bed 1', setupIds: ['A'], tableItemIds: ['v1'] }, { id: 'b2', name: 'Bed 2', setupIds: ['B', 'C'], tableItemIds: ['v2'] }] })
    expect(ids(withBedRemoved(p, 'b2'))).toEqual([['b1', ['A', 'B', 'C'], ['v1', 'v2']]])
    expect(ids(withBedRemoved(p, 'b1'))).toEqual([['b2', ['B', 'C', 'A'], ['v2', 'v1']]])
    expect(withBedRemoved(project(), 'bed-1')).toBeNull()
  })

  it('gives a bed its own machine, a name and an eye', () => {
    const m = { id: 'router' } as unknown as MachineConfig
    const beds = withBedPatched(project(), 'bed-1', { machine: m, name: ' Router bed ', hidden: true })!
    expect(beds[0]).toMatchObject({ name: 'Router bed', hidden: true, machine: m })
    const back = withBedPatched(project({ beds }), 'bed-1', { machine: null, hidden: false })!
    expect(back[0].machine).toBeUndefined()
    expect(back[0].hidden).toBeUndefined()
    expect(withBedPatched(project(), 'bed-1', { name: '   ' })![0].name).toBe('Bed 1')
  })

})

describe('part links (UI M3 A1)', () => {
  it('turning over spins the part about its own centre, so it keeps its footprint and Z range', () => {
    const pose = { position: { x: 100, y: 50, z: 0 }, rotation: zero }
    const center = { x: 20, y: 10, z: 5 } // a 40 x 20 x 10 part with its corner at its origin
    const [aboutX] = linkCopyTransforms({ pose, turn: 'x' }, center)
    // The corner at the part origin, bottom front left, ends up top back left.
    expect(near(transformPoint(aboutX, zero))).toEqual({ x: 100, y: 70, z: 10 })
    expect(near(transformPoint(aboutX, center))).toEqual({ x: 120, y: 60, z: 5 })
    const [aboutY] = linkCopyTransforms({ pose, turn: 'y' }, center)
    expect(near(transformPoint(aboutY, zero))).toEqual({ x: 140, y: 50, z: 10 })
    const [asIs] = linkCopyTransforms({ pose, turn: 'none' }, center)
    expect(near(transformPoint(asIs, zero))).toEqual({ x: 100, y: 50, z: 0 })
    expect(turnMat4('none', center)).toEqual([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])
  })

  it('a grid link puts one copy per cell, row by row at the pitch', () => {
    const link = { pattern: { columns: 3, rows: 2, pitchXMm: 50, pitchYMm: 30 } }
    expect(linkQuantity(link)).toBe(6)
    expect(linkQuantity({})).toBe(1)
    expect(linkCopyOffsets(link).map(o => [o.x, o.y])).toEqual([[0, 0], [50, 0], [100, 0], [0, 30], [50, 30], [100, 30]])
    const copies = linkCopyTransforms({ ...link, pose: { position: { x: 5, y: 5, z: 0 }, rotation: zero }, turn: 'none' }, zero)
    expect(copies.map(m => near(transformPoint(m, zero)))[5]).toEqual({ x: 105, y: 35, z: 0 })
  })

  it('linking a part into a second setup starts at its pose in the first, turned with the setup', () => {
    const turned = { position: { x: 1, y: 2, z: 3 }, rotation: { x: 0, y: 0, z: 90 } }
    const a = setup('A', { partLinks: [{ id: 'la', partId: 'part', partKind: 'geometry', pose: turned, turn: 'none' }] })
    const b = setup('B', { partLinks: [], flipOf: { setupId: 'A', axis: 'x' } })
    const p = project({ setups: [a, b] })
    const links = withPartLinked(p, b, { partId: 'part', partKind: 'geometry' }, { id: 'lb' })
    expect(links).toEqual([{ id: 'lb', partId: 'part', partKind: 'geometry', pose: turned, turn: 'x' }])
    expect(links[0].pose).not.toBe(turned)
  })

  it('the first edit on a setup with no saved links keeps the others', () => {
    const p = project({ geometry: [
      { id: 'p1', position: zero, rotation: zero }, { id: 'p2', position: zero, rotation: zero },
    ] as unknown as Project['geometry'] })
    const s = p.setups[0]
    const [l1, l2] = partLinksOf(p, s)
    const patched = withPartLinkPatched(p, s, l1.id, { turn: 'x', hidden: true, pattern: { columns: 2, rows: 1, pitchXMm: 10, pitchYMm: 0 } })
    expect(patched.map(l => [l.partId, l.turn, l.hidden ?? false, linkQuantity(l)])).toEqual([['p1', 'x', true, 2], ['p2', 'none', false, 1]])
    const saved = setup('A', { partLinks: patched })
    const cleared: PartLink[] = withPartLinkPatched(p, saved, l1.id, { hidden: false, pattern: null })
    expect(cleared[0]).not.toHaveProperty('hidden')
    expect(cleared[0]).not.toHaveProperty('pattern')
    expect(withPartUnlinked(p, saved, l2.id).map(l => l.partId)).toEqual(['p1'])
  })

  it('steps the turn as designed, over X, over Y', () => {
    expect([nextTurn('none'), nextTurn('x'), nextTurn('y')]).toEqual(['x', 'y', 'none'])
  })
})

describe('second sides (UI M3 A1)', () => {
  it('a second side with no links of its own reads its first side links turned over, so the chips show A and B', () => {
    const link: PartLink = { id: 'la', partId: 'part', partKind: 'geometry', pose: { position: { x: 5, y: 6, z: 0 }, rotation: zero }, turn: 'none' }
    const p = project({ setups: [
      setup('A', { partLinks: [link] }),
      setup('B', { flipOf: { setupId: 'A', axis: 'x' } }),
      setup('C', { flipOf: { setupId: 'B', axis: 'x' } }),
    ] })
    expect(partLinksOf(p, p.setups[1])).toEqual([{ ...link, turn: 'x' }])
    expect(partLinksOf(p, p.setups[2])).toEqual([{ ...link, turn: 'none' }])
    expect(setupsLinkingPart(p, 'part').map(s => s.id)).toEqual(['A', 'B', 'C'])
    const loop = project({ setups: [setup('A', { flipOf: { setupId: 'B', axis: 'y' } }), setup('B', { flipOf: { setupId: 'A', axis: 'y' } })] })
    expect(partLinksOf(loop, loop.setups[0]).map(l => l.partId)).toEqual(['part'])
  })
})
