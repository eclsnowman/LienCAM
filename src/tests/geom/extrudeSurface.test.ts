// WO-3239 (WO-3173 Draft C1): a makeExtrude request with output 'surface'
// sweeps an explicitly chosen open chain, or a closed boundary's wires, into an
// exact UNCAPPED sheet - one face per source curve, no cap, no solid - through
// the production service entry point. Absent output stays the ordinary solid.
//
// Independent truth (WO "Measured against"):
//   30 x 8 open sheet                              A = 240 mm2
//   40 x 20 closed boundary extruded 8             A = 960 mm2
//   R = 10 / r = 5 circular boundaries extruded 8  A = 240 pi mm2
//   zero solids, no caps, valid shape, free boundary edges 4 / 8 / 4,
//   volume unavailable even though a kernel can integrate a number.
// The body is exported to STEP and read back into a SEPARATE kernel, where
// solids, faces, area and free edges are counted with plain kernel calls.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { OcctKernel, type ShapeHandle } from 'occt-wasm'
import { parseEdgeToFaceMap } from '../../geom/worker/planarAdjacency'
import { createLocalGeomService } from '../../geom'
import type { BodyHandle, ExtrudeRequest, ExtrudeWireChain, OpResult, ProfileRegion, ProfileSegment } from '../../geom/geom-service'
import { rectLoop, xyPlane } from './fixtures/profiles'

const svc = createLocalGeomService()
let oracle: OcctKernel
const held: ShapeHandle[] = []
const own = <S extends ShapeHandle>(h: S): S => { held.push(h); return h }

const line = (srcId: string, a: [number, number], b: [number, number]): ProfileSegment => ({ kind: 'line', a, b, srcId })
const circle = (srcId: string, r: number): ProfileSegment => ({ kind: 'arc', c: [0, 0], r, a0: 0, a1: Math.PI * 2, ccw: true, srcId })

function wires(chains: ExtrudeWireChain[], extra: Partial<ExtrudeRequest> = {}): ExtrudeRequest {
  return {
    featureId: 'F1',
    wires: { sketchId: 'S1', plane: xyPlane(0), chains: chains as [ExtrudeWireChain, ...ExtrudeWireChain[]] },
    end: { kind: 'blind', distance: 8 },
    op: 'newBody',
    output: 'surface',
    ...extra,
  } as ExtrudeRequest
}
function region(loops: ProfileSegment[][]): ProfileRegion {
  return { sketchId: 'S1', plane: xyPlane(0), loops }
}

type Built = Required<Pick<OpResult, 'body' | 'elementMap'>> & OpResult
async function ok(req: ExtrudeRequest): Promise<Built> {
  const result = await svc.makeExtrude(req)
  if (!result.ok || result.body === undefined || result.elementMap === undefined) throw new Error(JSON.stringify(result.diagnostics))
  return result as Built
}
async function refusal(req: ExtrudeRequest): Promise<string> {
  const result = await svc.makeExtrude(req)
  expect(result.ok).toBe(false)
  const d = result.diagnostics[0]
  return `${d.code} ${String(d.params?.reason ?? d.params?.message ?? '')}`
}
async function readBack(body: BodyHandle): Promise<ShapeHandle> {
  const bytes = await svc.exportStep([body])
  return own(oracle.importStep(new TextDecoder().decode(bytes)))
}
function census(shape: ShapeHandle) {
  const count = (type: 'solid' | 'face'): number => {
    const handles = oracle.getSubShapes(shape, type)
    handles.forEach(own)
    return handles.length
  }
  const adjacency = parseEdgeToFaceMap(oracle.edgeToFaceMap(shape, 2147483647))
  const boundary = [...adjacency.adjacentFaces].filter(([hash, faces]) =>
    faces.size === 1 && adjacency.occurrences.get(hash) === 1).length
  return { valid: oracle.isValid(shape), solids: count('solid'), faces: count('face'), area: oracle.getSurfaceArea(shape), boundary }
}

beforeAll(async () => {
  await svc.init()
  oracle = await OcctKernel.init()
}, 120_000)
afterAll(async () => {
  for (const h of held) { try { oracle.release(h) } catch { /* gone */ } }
  oracle?.[Symbol.dispose]()
  await svc.disposeAll()
})

describe('WO-3239 surface extrude: the three measured sheets', () => {
  const cases = [
    {
      name: '30 x 8 open sheet from one open line',
      req: () => wires([{ segments: [line('S1.e0', [0, 0], [30, 0])], closed: false }]),
      area: 240, faces: 1, boundary: 4, ids: ['F1:XTR:S1.e0:side'],
    },
    {
      name: '40 x 20 closed boundary as wires',
      req: () => wires([{ segments: rectLoop('S1', 0, 0, 40, 20), closed: true }]),
      area: 960, faces: 4, boundary: 8, ids: ['F1:XTR:S1.e0:side', 'F1:XTR:S1.e1:side', 'F1:XTR:S1.e2:side', 'F1:XTR:S1.e3:side'],
    },
    {
      name: '40 x 20 closed region taken as its boundary (profiles branch)',
      req: () => ({ featureId: 'F1', profiles: [region([rectLoop('S1', 0, 0, 40, 20)])], end: { kind: 'blind', distance: 8 }, op: 'newBody', output: 'surface' }) as ExtrudeRequest,
      area: 960, faces: 4, boundary: 8, ids: ['F1:XTR:S1.e0:side', 'F1:XTR:S1.e1:side', 'F1:XTR:S1.e2:side', 'F1:XTR:S1.e3:side'],
    },
    {
      name: 'R = 10 / r = 5 circular boundaries (an annulus region)',
      req: () => ({ featureId: 'F1', profiles: [region([[circle('S1.c10', 10)], [circle('S1.c5', 5)]])], end: { kind: 'blind', distance: 8 }, op: 'newBody', output: 'surface' }) as ExtrudeRequest,
      area: 240 * Math.PI, faces: 2, boundary: 4, ids: ['F1:XTR:S1.c10:side', 'F1:XTR:S1.c5:side'],
    },
  ]
  for (const c of cases) {
    it(`${c.name}: A = ${c.area.toFixed(3)}, zero solids, no caps, named side faces only`, async () => {
      const result = await ok(c.req())
      expect([...result.elementMap.generated].sort()).toEqual([...c.ids].sort())
      expect(result.elementMap.generated.some((id) => id.includes(':cap'))).toBe(false)
      expect(result.resolvedExtrudeEnd).toMatchObject({ kind: 'blind', startDistance: 0, endDistance: 8 })
      expect((await svc.measure(result.body, 'area')).value).toBeCloseTo(c.area, 6)
      // Volume / mass stay unavailable: no closed solid to integrate.
      await expect(svc.measure(result.body, 'volume')).rejects.toThrow(/not a closed solid/)
      const back = census(await readBack(result.body))
      expect(back).toMatchObject({ valid: true, solids: 0, faces: c.faces, boundary: c.boundary })
      expect(back.area).toBeCloseTo(c.area, 6)
      const tess = await svc.tessellate(result.body, { deflection: 0.05 })
      expect([...new Set(tess.faceIds)].sort()).toEqual([...c.ids].sort())
    })
  }

  it('an open line + arc chain: one face per curve, A = (20 + 10 pi) * 8', async () => {
    const result = await ok(wires([{
      segments: [
        line('S1.e0', [0, 0], [20, 0]),
        { kind: 'arc', c: [20, 10], r: 10, a0: -Math.PI / 2, a1: Math.PI / 2, ccw: true, srcId: 'S1.a1' },
      ],
      closed: false,
    }]))
    expect([...result.elementMap.generated].sort()).toEqual(['F1:XTR:S1.a1:side', 'F1:XTR:S1.e0:side'])
    expect((await svc.measure(result.body, 'area')).value).toBeCloseTo((20 + 10 * Math.PI) * 8, 6)
    // Free edges: top and bottom of each face plus the two chain ends; the
    // joint between the line and the arc is shared, so it is not free.
    expect(census(await readBack(result.body))).toMatchObject({ solids: 0, faces: 2, boundary: 6 })
  })

  it('Symmetric spans -4..4 and Down runs below the sketch', async () => {
    const sym = await ok(wires([{ segments: [line('S1.e0', [0, 0], [30, 0])], closed: false }], { end: { kind: 'symmetric', distance: 8 } }))
    expect(sym.resolvedExtrudeEnd).toMatchObject({ startDistance: -4, endDistance: 4 })
    const symBounds = oracle.getBoundingBox(await readBack(sym.body), false)
    expect(symBounds.zmin).toBeCloseTo(-4, 5)
    expect(symBounds.zmax).toBeCloseTo(4, 5)
    const down = await ok(wires([{ segments: [line('S1.e0', [0, 0], [30, 0])], closed: false }], { end: { kind: 'blind', distance: -8 } }))
    const downBounds = oracle.getBoundingBox(await readBack(down.body), false)
    expect(downBounds.zmin).toBeCloseTo(-8, 5)
    expect(downBounds.zmax).toBeCloseTo(0, 5)
    expect((await svc.measure(down.body, 'area')).value).toBeCloseTo(240, 6)
  })
})

describe('WO-3239 surface extrude: absent output stays solid', () => {
  it('the same 40 x 20 region with no output is the ordinary capped solid, V = 6400', async () => {
    const result = await ok({ featureId: 'F1', profiles: [region([rectLoop('S1', 0, 0, 40, 20)])], end: { kind: 'blind', distance: 8 }, op: 'newBody' })
    expect((await svc.measure(result.body, 'volume')).value).toBeCloseTo(6400, 6)
    expect(result.elementMap.generated.filter((id) => id.includes(':cap'))).toHaveLength(2)
    expect(census(await readBack(result.body))).toMatchObject({ solids: 1, faces: 6, boundary: 0 })
  })
  it("output 'solid' is the same solid", async () => {
    const result = await ok({ featureId: 'F1', profiles: [region([rectLoop('S1', 0, 0, 40, 20)])], end: { kind: 'blind', distance: 8 }, op: 'newBody', output: 'solid' })
    expect((await svc.measure(result.body, 'volume')).value).toBeCloseTo(6400, 6)
  })
})

describe('WO-3239 surface extrude: refuses in one line what it cannot build', () => {
  const open = (): ExtrudeWireChain[] => [{ segments: [line('S1.e0', [0, 0], [30, 0])], closed: false }]
  it('Add / Cut / Intersect: a sheet is not a solid Boolean tool', async () => {
    const box = await svc.makeBox('B1', { x: 50, y: 30, z: 12 })
    for (const op of ['add', 'cut', 'intersect'] as const) {
      expect(await refusal(wires(open(), { op, target: box.body! }))).toMatch(/new body only/)
    }
  })
  it('Thin and Surface together', async () => {
    expect(await refusal(wires(open(), { thin: { thickness: 2, side: 'left', open: true } }))).toMatch(/no wall thickness/)
  })
  it('wires without surface output are never filled into a solid', async () => {
    expect(await refusal(wires(open(), { output: undefined }))).toMatch(/only as a surface/)
    expect(await refusal(wires(open(), { output: 'solid' }))).toMatch(/only as a surface/)
  })
  it('an unknown output names itself', async () => {
    expect(await refusal(wires(open(), { output: 'shell' as never }))).toMatch(/solid or surface, got shell/)
  })
  it('an open chain that closes, a boundary that does not, a broken chain', async () => {
    expect(await refusal(wires([{ segments: rectLoop('S1', 0, 0, 40, 20), closed: false }]))).toMatch(/closed boundary, not an open chain/)
    expect(await refusal(wires([{ segments: rectLoop('S1', 0, 0, 40, 20).slice(0, 3), closed: true }]))).toMatch(/does not close/)
    expect(await refusal(wires([{ segments: [line('S1.e0', [0, 0], [30, 0]), line('S1.e1', [31, 0], [31, 10])], closed: false }]))).toMatch(/breaks between S1.e0 and S1.e1/)
  })
  it('Up to next / part need a filled section', async () => {
    const box = await svc.makeBox('B2', { x: 50, y: 30, z: 12 })
    const target = { identity: { modelItemId: 'm', bodyFeatureId: 'B2' }, body: box.body! }
    expect(await refusal(wires(open(), { end: { kind: 'upToNext', direction: 1, candidates: [target] } }))).toMatch(/Up to next stops a filled section/)
    expect(await refusal(wires(open(), { end: { kind: 'toPart', direction: 1, target } }))).toMatch(/Up to part stops a filled section/)
  })
})
