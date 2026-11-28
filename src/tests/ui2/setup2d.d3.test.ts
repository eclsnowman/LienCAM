// Design parts lane D3: a 2D part in Setup is a part like any other. It lies flat (outline up) at
// its Z anchor: the setup stock's top by default, its bottom, or a height above work zero. A sketch
// drawn on another plane is laid down when it is linked. Turned over it stays at the same Z, and
// it rides a stock that moves (seated in a vise). A Design part with no body links as its model
// item and draws the same way. A 3D part keeps today's drawing.
import { describe, expect, it, vi } from 'vitest'
import type { ImportedGeometry, PhysicalStock, Project, Setup } from '../../types'
import type { PartLink } from '../../types/beds'
import { planBedScene } from '../../ui2/view/bedScene'
import { withPartLinked, withPartLinkPatched } from '../../lib/project/partLinks'

vi.stubGlobal('window', { addEventListener: () => undefined, removeEventListener: () => undefined })

const zero = { x: 0, y: 0, z: 0 }
const box = { min: { x: 0, y: 0, z: 0 }, max: { x: 50, y: 40, z: 0 }, center: { x: 25, y: 20, z: 0 }, size: { x: 50, y: 40, z: 0 } }
const row = (id: string, format: string, extra: Partial<ImportedGeometry> = {}): ImportedGeometry =>
  ({ id, name: id, format, position: { x: 5, y: 5, z: 0 }, rotation: zero, boundingBox: box, ...extra } as unknown as ImportedGeometry)
/** A 20 mm plate, bottom at Z 10, top at Z 30, bound to setup A's work origin. */
const plate = (z = 10): PhysicalStock =>
  ({ id: 'plate', name: 'Plate', mode: 'explicit', position: { x: 0, y: 0, z }, bounds: { size: { x: 200, y: 150, z: 20 } } } as unknown as PhysicalStock)
const setup = (id: string, extra: Partial<Setup> = {}): Setup =>
  ({ id, name: id, operations: [], notes: '', wcs: { origin: { x: 0, y: 0, z: 30 }, stockId: 'plate' }, stock: {}, ...extra } as unknown as Setup)
const link = (partId: string, extra: Partial<PartLink> = {}): PartLink =>
  ({ id: `l-${partId}`, partId, partKind: 'geometry', pose: { position: { x: 10, y: 20, z: 0 }, rotation: zero }, turn: 'none', ...extra })

function project(extra: Partial<Project> = {}): Project {
  return {
    machine: { id: 'm', travel: { x: 600, y: 400, z: 100 } },
    activeSetupId: 'A',
    setups: [setup('A')],
    sceneStock: { mode: 'auto', autoStocks: [], fixedStocks: [] },
    stocks: [plate()],
    geometry: [row('gasket', 'dxf'), row('bracket', 'stl', { position: { x: 0, y: 0, z: 12 } })],
    workholding: { definitions: [], instances: [] },
    ...extra,
  } as unknown as Project
}

const poseOf = (p: Project, id: string) => planBedScene(p).poses.find(x => x.id === id)

describe('2D parts in Setup (Design parts D3)', () => {
  it('tells 2D parts from 3D parts: drawings and Design parts without a body', () => {
    const p = project({
      geometry: [row('g', 'dxf'), row('s', 'svg'), row('k', 'sketch'), row('b', 'stl'), row('m', 'model', { modelItemId: 'mi' })],
      setups: [setup('A', { partLinks: ['g', 's', 'k', 'b'].map(id => link(id, { pose: { position: zero, rotation: zero } })).concat(link('mi', { partKind: 'model-item', pose: { position: zero, rotation: zero } })) })],
    })
    expect(['g', 's', 'k', 'b', 'm'].map(id => poseOf(p, id)?.position.z)).toEqual([30, 30, 30, 0, 30])
  })

  it('sits a linked drawing on the stock top by default, laid flat', () => {
    const tilted = link('gasket', { pose: { position: { x: 10, y: 20, z: -4 }, rotation: { x: 90, y: 0, z: 30 } } })
    const p = project({ setups: [setup('A', { partLinks: [tilted, link('bracket')] })] })
    expect(poseOf(p, 'gasket')).toEqual({ id: 'gasket', position: { x: 10, y: 20, z: 30 }, rotation: { x: 0, y: 0, z: 30 } })
    // a 3D part keeps its link pose
    expect(poseOf(p, 'bracket')).toEqual({ id: 'bracket', position: { x: 10, y: 20, z: 0 }, rotation: zero })
  })

  it('sits it on the stock bottom, or at a height above work zero', () => {
    const at = (zAnchor: PartLink['zAnchor']) => poseOf(project({ setups: [setup('A', { partLinks: [link('gasket', { zAnchor })] })] }), 'gasket')?.position.z
    expect(at({ at: 'stock-top' })).toBe(30)
    expect(at({ at: 'stock-bottom' })).toBe(10)
    expect(at({ at: 'height', heightMm: -5 })).toBe(25)
    // work zero pinned to the stock's bottom corner follows the stock
    const pinned = setup('A', { partLinks: [link('gasket', { zAnchor: { at: 'height', heightMm: 3 } })], wcs: { origin: { x: 0, y: 0, z: 99 }, stockId: 'plate', cornerRow: 0, cornerCol: 0, cornerFace: 'bottom' } as unknown as Setup['wcs'] })
    expect(poseOf(project({ setups: [pinned] }), 'gasket')?.position.z).toBe(13)
  })

  it('without saved links a drawing still lies on the stock top; a 3D part keeps today\'s drawing', () => {
    const p = project({ geometry: [row('gasket', 'dxf', { rotation: { x: 0, y: 90, z: 0 }, stockId: 'plate' }), row('bracket', 'stl', { stockId: 'plate' })] })
    expect(planBedScene(p).poses).toEqual([{ id: 'gasket', position: { x: 5, y: 5, z: 30 }, rotation: zero }])
  })

  it('turned over, a drawing is the same outline mirrored at the same Z', () => {
    const p = project({ setups: [setup('A', { partLinks: [link('gasket', { turn: 'x' })] })] })
    const pose = poseOf(p, 'gasket')
    expect(pose?.position.z).toBe(30)
    expect(Math.abs(pose?.rotation.x ?? 0)).toBeCloseTo(180)
    expect(planBedScene(p).seeThrough).toEqual(['gasket'])
  })

  it('rides the stock: a stock moved down (seated on the vise floor) carries the drawing down', () => {
    const p = project({ stocks: [plate(-15)], setups: [setup('A', { partLinks: [link('gasket')] })] })
    expect(poseOf(p, 'gasket')?.position.z).toBe(5)
  })

  it('a Design part with no body links as its model item and lies on the stock top', () => {
    const p = project({ geometry: [row('mi-row', 'model', { modelItemId: 'mi', position: zero })], setups: [setup('A', { partLinks: [link('mi', { partKind: 'model-item', pose: { position: { x: 1, y: 2, z: 7 }, rotation: { x: 90, y: 0, z: 0 } } })] })] })
    expect(poseOf(p, 'mi-row')?.position.z).toBe(30)
    expect(poseOf(p, 'mi-row')?.rotation).toEqual(zero)
  })

  it('linking lays a sketch drawn on another plane flat, and a shared part keeps its anchor', () => {
    const p = project({
      geometry: [row('gasket', 'sketch', { rotation: { x: 90, y: 0, z: 15 } })],
      setups: [setup('A'), setup('B', { partLinks: [link('gasket', { zAnchor: { at: 'stock-bottom' } })] })],
    })
    const links = withPartLinked(p, p.setups[0], { partId: 'gasket', partKind: 'geometry' })
    const made = links.find(l => l.partId === 'gasket')
    expect(made?.pose.rotation).toEqual({ x: 0, y: 0, z: 0 })
    expect(made?.zAnchor).toEqual({ at: 'stock-bottom' })
    const fresh = withPartLinked(project({ geometry: [row('gasket', 'sketch', { rotation: { x: 90, y: 0, z: 15 } })] }), setup('A'), { partId: 'gasket', partKind: 'geometry' })
    expect(fresh.find(l => l.partId === 'gasket')?.pose.rotation).toEqual({ x: 0, y: 0, z: 15 })
    // a 3D part is placed as it sits
    const solid = withPartLinked(project({ geometry: [row('b', 'stl', { rotation: { x: 90, y: 0, z: 0 } })] }), setup('A'), { partId: 'b', partKind: 'geometry' })
    expect(solid.find(l => l.partId === 'b')?.pose.rotation).toEqual({ x: 90, y: 0, z: 0 })
  })

  it('Properties changes where it sits; a height keeps its number', () => {
    const p = project({ setups: [setup('A', { partLinks: [link('gasket')] })] })
    const s = p.setups[0]
    expect(withPartLinkPatched(p, s, 'l-gasket', { zAnchor: { at: 'height', heightMm: 4 } })[0].zAnchor).toEqual({ at: 'height', heightMm: 4 })
    expect(withPartLinkPatched(p, s, 'l-gasket', { zAnchor: { at: 'stock-bottom' } })[0].zAnchor).toEqual({ at: 'stock-bottom' })
    const high = { ...s, partLinks: [link('gasket', { zAnchor: { at: 'height', heightMm: 6 } })] }
    expect(withPartLinkPatched(p, high, 'l-gasket', { zAnchor: { at: 'height' } })[0].zAnchor).toEqual({ at: 'height', heightMm: 6 })
  })
})
