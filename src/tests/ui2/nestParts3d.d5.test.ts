// Design parts lane D5: Nest mode takes 3D parts. A 3D part nests by its outline from above in
// the pose the active setup holds it, and keeping the nest links each placed copy into the
// active setup where the nest put it (standing on the sheet). The 3D view draws every link of a
// part. Store end to end: createNest with the outline, the engine's pack, applyNestResult.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useCamStore } from '../../store'
import type { BoundingBox, FixedStockItem, ImportedGeometry, NestRecord, Project, Setup, Vec3 } from '../../types'
import type { PartLink } from '../../types/beds'
import { runNest, type NestRequest } from '../../lib/cam/nesting'
import { nestPartGeometryFromLoops } from '../../lib/cam/nesting/partGroups'
import { poseToMat4, transformPoint } from '../../lib/workholding/pose'
import type { Nested3dPart } from '../../lib/project/nestParts3d'

// The module this lane adds loads through a caught dynamic import, so before the lane every test
// fails at an assertion, not at load.
type Nest3dModule = typeof import('../../lib/project/nestParts3d')
const NEST3D = '../../lib/project/nestParts3d'
const nest3d = await import(/* @vite-ignore */ NEST3D).catch(() => ({}) as Partial<Nest3dModule>) as Nest3dModule
function need<K extends keyof Nest3dModule>(name: K): Nest3dModule[K] {
  expect(typeof nest3d[name], name).toBe('function')
  return nest3d[name]
}
const holdRotation: Nest3dModule['holdRotation'] = (...a) => need('holdRotation')(...a)
const isNest3dRow: Nest3dModule['isNest3dRow'] = (...a) => need('isNest3dRow')(...a)
const linksAfterNest: Nest3dModule['linksAfterNest'] = (...a) => need('linksAfterNest')(...a)
const outlineInHold: Nest3dModule['outlineInHold'] = (...a) => need('outlineInHold')(...a)
const tallerThanSheet: Nest3dModule['tallerThanSheet'] = (...a) => need('tallerThanSheet')(...a)
const setupOnSheet: Nest3dModule['setupOnSheet'] = (...a) => need('setupOnSheet')(...a)
const setupsAfterNest: Nest3dModule['setupsAfterNest'] = (...a) => need('setupsAfterNest')(...a)
import { planBedScene } from '../../ui2/view/bedScene'

vi.stubGlobal('window', { addEventListener: () => undefined, removeEventListener: () => undefined })

const zero: Vec3 = { x: 0, y: 0, z: 0 }

function boxTris(x1: number, y1: number, z0: number, z1: number): number[] {
  const c = [[0, 0, z0], [x1, 0, z0], [x1, y1, z0], [0, y1, z0], [0, 0, z1], [x1, 0, z1], [x1, y1, z1], [0, y1, z1]]
  const faces = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]]
  return faces.flatMap(f => f.flatMap(i => c[i]))
}

function bbox(min: Vec3, max: Vec3): BoundingBox {
  return { min, max, size: { x: max.x - min.x, y: max.y - min.y, z: max.z - min.z }, center: { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2, z: (min.z + max.z) / 2 } }
}

/** An L-shaped bracket body in its own frame: a 60 x 20 base, 8 tall, with a 20 x 20 upright 40
 *  tall at its left end. */
const BRACKET = new Float32Array([...boxTris(60, 20, 0, 8), ...boxTris(20, 20, 8, 40)])

const stl = (id: string, extra: Partial<ImportedGeometry> = {}): ImportedGeometry => ({
  id, name: id, filename: `${id}.stl`, type: 'mesh_3d', format: 'stl', loaded: true,
  boundingBox: bbox(zero, { x: 60, y: 20, z: 40 }), position: { x: 300, y: 300, z: 0 }, rotation: zero, ...extra,
} as ImportedGeometry)

const setup = (id: string, partLinks?: PartLink[]): Setup =>
  ({ id, name: id, operations: [], notes: '', wcs: { origin: zero }, stock: {}, ...(partLinks ? { partLinks } : {}) } as unknown as Setup)

function install(geometry: ImportedGeometry[], setups: Setup[]): void {
  useCamStore.setState(s => ({
    project: { ...s.project, geometry, geometryFolders: [], nests: [], setups, activeSetupId: setups[0]?.id ?? null, stocks: undefined, beds: undefined, workholding: undefined },
    projectHistory: [], canUndo: false,
  }))
}

function part(project: Project, id: string): Nested3dPart {
  const geo = project.geometry.find(g => g.id === id)!
  const hold = holdRotation(project, geo)
  return { geometryId: id, name: geo.name, hold, outline: outlineInHold(BRACKET, null, hold) }
}

beforeEach(() => {
  install([stl('bracket'), stl('plate', { format: 'dxf', type: 'curves_2d' } as Partial<ImportedGeometry>)], [setup('A')])
})

describe('Nest 3D parts (Design parts D5)', () => {
  it('takes part rows with a body, never workholding or a nest\'s own copies', () => {
    const p = useCamStore.getState().project
    expect(isNest3dRow(p, stl('x'))).toBe(true)
    expect(isNest3dRow(p, stl('m', { format: 'model' }))).toBe(true)
    expect(isNest3dRow(p, stl('d', { format: 'dxf' }))).toBe(false)
    expect(isNest3dRow(p, stl('w', { workholding: true }))).toBe(false)
    expect(isNest3dRow(p, stl('s', { ownerNestId: 'n1' }))).toBe(false)
  })

  it('outlines a part in the pose the setup holds it: turned over about X, the upright points down', () => {
    install([stl('bracket')], [setup('A', [{ id: 'l1', partId: 'bracket', partKind: 'geometry', pose: { position: { x: 300, y: 300, z: 0 }, rotation: zero }, turn: 'x' }])])
    const p = useCamStore.getState().project
    const held = part(p, 'bracket')
    // Turned over about X: Y and Z change sign, so the shadow spans y -20..0 and the part is 40 tall.
    const ys = held.outline.loops[0].points.map(q => q.y)
    expect(Math.max(...ys)).toBeLessThan(1)
    expect(Math.min(...ys)).toBeLessThanOrEqual(-20)
    expect(held.outline.heightMm).toBeCloseTo(40, 6)
    expect(held.outline.minZ).toBeCloseTo(-40, 6)
  })

  it('packs a 3D part by its outline, keeps the part, and links every placed copy where the nest put it', async () => {
    const st0 = useCamStore.getState()
    const bracket = part(st0.project, 'bracket')
    const id = st0.createNest({
      sources: [{ geometryId: 'bracket', quantity: 3, outline: bracket.outline.loops }],
      sheet: { width: 200, height: 120 }, style: 'ninety', spacing: { partGap: 2, sheetMargin: 3, windowGap: 1 }, seed: 7,
    }, ['bracket'])
    let p = useCamStore.getState().project
    const nest = p.nests!.find(n => n.id === id)!
    const copyId = nest.sources[0].geometryId
    const copy = p.geometry.find(g => g.id === copyId)!
    // The nest's copy carries the outline; the part itself stays (a 3D part is never consumed).
    expect(copy.loops!.map(l => l.points)).toEqual(bracket.outline.loops.map(l => l.points))
    expect(p.geometry.some(g => g.id === 'bracket')).toBe(true)

    const closed = copy.loops!.filter(l => l.closed)
    const req: NestRequest = {
      parts: [{ part: { id: copyId, ...nestPartGeometryFromLoops(closed[0], closed.slice(1)) }, quantity: 3 }],
      sheet: { width: 200, height: 120 }, style: 'ninety', spacing: { partGap: 2, sheetMargin: 3, windowGap: 1 }, solver: { kind: 'fixSheet' }, seed: 7,
    }
    useCamStore.getState().applyNestResult(id, await runNest(req))
    p = useCamStore.getState().project
    const packed = p.nests!.find(n => n.id === id)!
    expect(packed.placements.length).toBeGreaterThanOrEqual(3)

    const links = linksAfterNest(p, p.setups[0], [packed], [bracket])!
    expect(links.filter(l => l.partId === 'bracket')).toHaveLength(packed.placements.length)
    // Owner 2026-11-08: the tree follows each copy back to its nest without changing its pose.
    expect(links.filter(l => l.partId === 'bracket').map(l => l.nestPlacement)).toEqual(
      packed.placements.map(p => ({ nestId: packed.id, instanceId: p.instanceId })),
    )
    // Every copy sits where its placement says: the body's own corner (60, 0) lands where the
    // nest put the outline's (60, 0), standing on the sheet (Z 0).
    for (const pl of packed.placements) {
      const link = links.find(l => Math.abs(l.pose.rotation.z - (((pl.rotationDeg + 180) % 360) - 180)) < 1e-6
        && Math.abs(l.pose.position.x - pl.x) < 1e-6 && Math.abs(l.pose.position.y - pl.y) < 1e-6)
      expect(link, `link for placement ${pl.instanceId}`).toBeDefined()
      const at = transformPoint(poseToMat4(link!.pose), { x: 60, y: 0, z: 0 })
      const a = (pl.rotationDeg * Math.PI) / 180
      expect(at.x).toBeCloseTo(pl.x + 60 * Math.cos(a), 6)
      expect(at.y).toBeCloseTo(pl.y + 60 * Math.sin(a), 6)
      expect(at.z).toBeCloseTo(0, 6)
      // All of every copy lies on the sheet.
      for (const corner of [{ x: 0, y: 0, z: 0 }, { x: 60, y: 20, z: 8 }, { x: 0, y: 20, z: 40 }]) {
        const w = transformPoint(poseToMat4(link!.pose), corner)
        expect(w.x).toBeGreaterThanOrEqual(-1e-6)
        expect(w.x).toBeLessThanOrEqual(200 + 1e-6)
        expect(w.y).toBeGreaterThanOrEqual(-1e-6)
        expect(w.y).toBeLessThanOrEqual(120 + 1e-6)
      }
    }

    // The 3D view draws one body per link: the first at its pose, the rest as copies.
    useCamStore.setState(s => ({ project: { ...s.project, setups: s.project.setups.map(x => ({ ...x, partLinks: links })) } }))
    const plan = planBedScene(useCamStore.getState().project)
    expect(plan.poses.filter(q => q.id === 'bracket')).toHaveLength(1)
    expect(plan.copies.find(c => c.id === 'bracket')?.poses).toHaveLength(packed.placements.length - 1)
  }, 60_000)

  it('keeps the setup\'s links to other parts and replaces the nested part\'s old link', () => {
    const old: PartLink[] = [
      { id: 'l-b', partId: 'bracket', partKind: 'geometry', pose: { position: { x: 300, y: 300, z: 0 }, rotation: zero }, turn: 'none' },
      { id: 'l-p', partId: 'plate', partKind: 'geometry', pose: { position: { x: 5, y: 5, z: 0 }, rotation: zero }, turn: 'none' },
    ]
    install([stl('bracket'), stl('plate')], [setup('A', old)])
    const p = useCamStore.getState().project
    const bracket = part(p, 'bracket')
    const copy = { ...stl('copy-1', { name: 'bracket', ownerNestId: 'n1' }), loops: bracket.outline.loops }
    const nest = { id: 'n1', origin: { x: 10, y: 0 }, sources: [{ geometryId: 'copy-1', quantity: 1 }], placements: [{ partId: 'copy-1', instanceId: 'i1', x: 50, y: 30, rotationDeg: 90, depth: 0 }] }
    const links = linksAfterNest({ ...p, geometry: [...p.geometry, copy] }, p.setups[0], [nest as never], [bracket])!
    expect(links.map(l => l.partId)).toEqual(['plate', 'bracket'])
    expect(links[0]).toEqual(old[1])
    expect(links[1].pose.position).toEqual({ x: 60, y: 30, z: 0 })
    expect(links[1].pose.rotation.z).toBeCloseTo(90, 9)
  })

  it('keeping a nest makes the sheet the setup\'s stock: origin at the same corner, computed operations out of date', () => {
    const base = {
      ...setup('A'),
      wcs: { id: 'w1', origin: { x: 0, y: 0, z: 12 }, fixtureOffset: 54, label: 'G54', stockId: 'old', cornerRow: 0, cornerCol: 2, cornerFace: 'top',
        originBinding: { kind: 'stock_corner', stockId: 'old', cornerRow: 0, cornerCol: 2, cornerFace: 'top' } },
      operations: [{ id: 'op1', status: 'ready', toolpathMoves: [] }, { id: 'op2', status: 'pending' }],
    } as unknown as Setup
    const sheet: FixedStockItem = { id: 'sheet-1', name: 'Sheet', width: 300, height: 200, depth: 12, position: { x: 10, y: 20, z: 0 } }
    const on = setupOnSheet(base, sheet)
    // Back right corner on top, now of the sheet.
    expect(on.wcs.origin).toEqual({ x: 310, y: 220, z: 12 })
    expect(on.wcs.stockId).toBe('sheet-1')
    expect(on.wcs.originBinding).toEqual({ kind: 'stock_corner', stockId: 'sheet-1', cornerRow: 0, cornerCol: 2, cornerFace: 'top' })
    expect(on.operations.map(o => o.status)).toEqual(['outdated', 'pending'])
    expect((on.operations[0] as { toolpathMoves?: unknown }).toolpathMoves).toBeUndefined()
    // A setup with no corner yet takes the front left corner on top.
    expect(setupOnSheet(setup('B'), sheet).wcs.origin).toEqual({ x: 10, y: 20, z: 12 })
  })

  it('gives every overflow sheet its own setup on the same bed, with that sheet as stock and its parts linked', () => {
    const a = { ...setup('A'), wcs: { id: 'wa', origin: zero, fixtureOffset: 54, label: 'G54' }, operations: [{ id: 'op', status: 'ready' }] } as unknown as Setup
    install([stl('bracket')], [a, setup('B'), setup('C')])
    let p = useCamStore.getState().project
    const bracket = part(p, 'bracket')
    const copy = (id: string, nest: string) => ({ ...stl(id, { name: 'bracket', ownerNestId: nest }), loops: bracket.outline.loops })
    const sheets: FixedStockItem[] = [
      { id: 's1', name: 'Sheet', width: 200, height: 120, depth: 12, position: { x: 0, y: 0, z: 0 } },
      { id: 's2', name: 'Sheet 2', width: 200, height: 120, depth: 12, position: { x: 250, y: 0, z: 0 } },
      { id: 's3', name: 'Sheet 3', width: 200, height: 120, depth: 12, position: { x: 500, y: 0, z: 0 } },
    ]
    const nest = (id: string, x: number, n: number, stock: string): NestRecord => ({
      id, origin: { x, y: 0 }, boundStockId: stock, sources: [{ geometryId: `c-${id}`, quantity: n }],
      placements: Array.from({ length: n }, (_, i) => ({ partId: `c-${id}`, instanceId: `${id}-${i}`, x: 5, y: 5 + 25 * i, rotationDeg: 0, depth: 0 })),
    } as unknown as NestRecord)
    const records = [nest('n1', 0, 2, 's1'), nest('n2', 250, 2, 's2'), nest('n3', 500, 1, 's3')]
    p = {
      ...p,
      geometry: [...p.geometry, copy('c-n1', 'n1'), copy('c-n2', 'n2'), copy('c-n3', 'n3')],
      sceneStock: { ...p.sceneStock, fixedStocks: sheets },
      beds: [{ id: 'bed-1', name: 'Bed 1', setupIds: ['A', 'B'], tableItemIds: [] }, { id: 'bed-2', name: 'Bed 2', setupIds: ['C'], tableItemIds: [] }],
    }
    let n = 0
    const kept = setupsAfterNest(p, p.setups[0], records, [bracket], {
      newId: () => `new-${++n}`,
      sheetName: k => `Sheet ${k}`,
      fixtureFor: (setups, stockId) => 54 + setups.filter(s => s.wcs.stockId && s.wcs.stockId !== stockId).length,
    })!
    expect(kept).not.toBeNull()
    const names = kept.setups.map(s => s.name)
    expect(names).toEqual(['A', 'Sheet 2', 'Sheet 3', 'B', 'C'])
    const [A, S2, S3] = kept.setups
    expect([A.wcs.stockId, S2.wcs.stockId, S3.wcs.stockId]).toEqual(['s1', 's2', 's3'])
    expect(A.partLinks!.map(l => l.pose.position.x)).toEqual([5, 5])
    expect(S2.partLinks!.map(l => l.pose.position.x)).toEqual([255, 255])
    expect(S3.partLinks!.map(l => [l.partId, l.pose.position.x])).toEqual([['bracket', 505]])
    // New setups: their own ids and work offsets, no operations yet; A's computed op is out of date.
    expect(new Set(kept.setups.map(s => s.id)).size).toBe(5)
    expect(new Set([A.wcs.fixtureOffset, S2.wcs.fixtureOffset, S3.wcs.fixtureOffset]).size).toBe(3)
    expect(S2.wcs.label).toBe(`G${S2.wcs.fixtureOffset}`)
    expect(S2.operations).toEqual([])
    expect(A.operations[0].status).toBe('outdated')
    // Same bed as A; the other bed is untouched.
    expect(kept.beds!.find(b => b.id === 'bed-1')!.setupIds).toEqual(['A', 'B', S2.id, S3.id])
    expect(kept.beds!.find(b => b.id === 'bed-2')!.setupIds).toEqual(['C'])
  })

  it('names the 3D parts taller than the sheet', () => {
    const p = useCamStore.getState().project
    expect(tallerThanSheet([part(p, 'bracket')], 25)).toEqual(['bracket'])
    expect(tallerThanSheet([part(p, 'bracket')], 40)).toEqual([])
  })
})
