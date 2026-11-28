// WO-3239: what CAM can use a native surface extrude for, per the WO-3238
// consumer matrix, through the production routes.
//
//  - Cold document: the background (no Model tab) replay - modelBodyHoleRecognition
//    -> headlessFeatureReplay -> lib/cam resolveExtrudeSelection + buildExtrudeRequest
//    copies -> makeExtrude - sends the SAME wire request the Model tab's builder
//    makes, and the kernel returns the uncapped sheet (area, no volume).
//  - CAM consumers of the native sheet body (service tessellation ->
//    buildModelBodyGeometry): stock bounds derive; a closed boundary gives a
//    closed section; an open sheet's section is refused as open; no drill
//    targets are invented from free walls; the matrix's consumer list is not
//    gated on the word "surface".
//  - Finisher-target control: a horizontal native sheet is a Parallel mesh
//    target and every cut sits on it (BVH desk route, not machine proof).
//
// Measured against: 30 x 8 open sheet A = 240; 40 x 20 boundary A = 960;
// horizontal sheet at z = 5.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createLocalGeomService, type GeomClient } from '../../geom'
import type { BodyHandle, ExtrudeRequest, OpResult, ProfileRegion } from '../../geom/geom-service'
import { resetDocumentHolder, stashLoadedDocument } from '../../doc/documentHolder'
import { BASE_PLANE_XY_NODE_ID } from '../../doc/genesis'
import { finalizeSeedArchive, newSeededModelDag } from '../../doc/seedModelArchive'
import type { FeatureDag } from '../../doc'
import type { Sketch, SketchEntity } from '../../lib/sketch/sketcher'
import {
  __setModelBodyHeadlessClientFactoryForTests,
  resolveModelReferencesHeadless,
} from '../../lib/cam/modelBodyHoleRecognition'
import { buildExtrudeRequest, type ExtrudeParamsInput } from '../../components/model3d/workbench/extrudeParams'
import { resolveExtrudeSelection, type ProfileSelector } from '../../components/model3d/workbench/regionSelector'
import { GeometryCache } from '../../viewport3d/GeometryCache'
import { modelBodyDisplayFromCached } from '../../viewport3d/modelBodyDisplay'
import { buildModelBodyGeometry } from '../../lib/cam/modelBodyAdapter'
import { deriveModelBodyDrillTargets, deriveModelBodySection } from '../../lib/cam/modelBodyDerive'
import { deriveStockBounds } from '../../store/stockAssignment'
import { BvhKernel } from '../../cam3d/kernel/bvhKernel'
import { Cam3dClient, type WorkerLike } from '../../cam3d/worker/client'
import { Cam3dDispatcher } from '../../cam3d/worker/dispatcher'
import type { Cam3dRequest, Cam3dResponse } from '../../cam3d/worker/protocol'
import { computeParallel3dMoves } from '../../cam3d/integration/parallel3dOperation'
import type { Tool } from '../../types'

const BODY = 'F1'
const SKETCH = 'sketch3d:S1'

const line = (id: string, x: number, y: number, xx: number, yy: number): SketchEntity =>
  ({ id, kind: 'line', construction: false, start: { x, y }, end: { x: xx, y: yy } }) as SketchEntity
const sketchOf = (entities: SketchEntity[]): Sketch =>
  ({ id: 'S1', layers: [{ id: 'L1', name: 'Layer 1', color: '#4fc3f7', lineLook: 'solid', visible: true, locked: false }], currentLayerId: 'L1', entities, constraints: [], dimensions: [], solveStatus: null }) as Sketch
const openChain: ProfileSelector = { kind: 'sketch-chain', sketchId: SKETCH, steps: [{ entityId: 'a', forward: true }] }

function surfaceDag(entities: SketchEntity[], selector: ProfileSelector | undefined): FeatureDag {
  const dag = newSeededModelDag()
  dag.insertNode({
    id: SKETCH, kind: 'sketch', consumes: [BASE_PLANE_XY_NODE_ID], refs: [],
    payload: { sketch: sketchOf(entities), planeNodeId: BASE_PLANE_XY_NODE_ID },
  })
  dag.insertNode({
    id: BODY, kind: 'feature', consumes: [SKETCH], refs: [],
    payload: {
      opType: 'extrude', sketchId: SKETCH, ...(selector === undefined ? {} : { profileSelector: selector }),
      distance: 8, direction: 'up', endCondition: 'blind', boolMode: 'newBody', output: 'surface', name: 'Surface F1',
    },
  })
  return dag
}

let built: { req: ExtrudeRequest; ok: boolean; area: number | undefined; volumeRefused: boolean } | null = null
function capturingClient(): GeomClient {
  const client = createLocalGeomService()
  const makeExtrude = client.makeExtrude.bind(client)
  client.makeExtrude = async (req: ExtrudeRequest): Promise<OpResult> => {
    const r = await makeExtrude(req)
    if (req.featureId === BODY) {
      built = {
        req: structuredClone(req),
        ok: r.ok,
        area: r.ok && r.body !== undefined ? (await client.measure(r.body, 'area')).value : undefined,
        volumeRefused: r.ok && r.body !== undefined ? await client.measure(r.body, 'volume').then(() => false, () => true) : false,
      }
    }
    return r
  }
  return client
}

async function replay(dag: FeatureDag): Promise<{ reason?: string }> {
  stashLoadedDocument(finalizeSeedArchive(dag))
  built = null
  try {
    await resolveModelReferencesHeadless('legacy', new Map([[BODY, []]]))
    return {}
  } catch (err) {
    return { reason: err instanceof Error ? err.message : String(err) }
  }
}

/** The Model tab's resolver and builder (the preview's and Apply's) over the same payload. */
function modelTabRequest(dag: FeatureDag, regions?: ProfileRegion[]): ExtrudeRequest {
  const payload = dag.getNode(BODY)!.payload
  const selection = resolveExtrudeSelection(
    SKETCH,
    regions ?? dag.getNode(SKETCH)?.payload.regions as ProfileRegion[] | undefined,
    payload.profileSelector as ProfileSelector | undefined,
    (nodeId) => dag.getNode(nodeId),
  )
  if (!selection.ok) throw new Error(selection.message)
  const build = buildExtrudeRequest({
    featureId: BODY,
    payload: payload as ExtrudeParamsInput,
    profiles: selection.profiles,
    openChain: selection.openChain,
    distance: payload.distance as number,
    lookupTarget: () => undefined,
    modelItemId: 'legacy',
    candidateTargets: [],
  })
  if (!build.ok) throw new Error(build.reason)
  return build.req
}

describe('WO-3239 cold replay of a saved surface extrude (the CAM background route)', () => {
  beforeEach(() => {
    resetDocumentHolder()
    built = null
    __setModelBodyHeadlessClientFactoryForTests(capturingClient)
  })
  afterEach(() => {
    __setModelBodyHeadlessClientFactoryForTests(null)
    resetDocumentHolder()
  })

  it('an open chain: the same wire request as the Model tab, an uncapped 240 mm2 sheet with no volume', async () => {
    const dag = surfaceDag([line('a', 0, 0, 30, 0)], openChain)
    const result = await replay(dag)
    expect(result.reason).toBeUndefined()
    expect(built?.ok).toBe(true)
    expect(built!.req.output).toBe('surface')
    expect(built!.req.wires!.chains).toEqual([{ segments: [expect.objectContaining({ srcId: 'a' })], closed: false }])
    expect(built!.req.profiles).toBeUndefined()
    expect(built!.area).toBeCloseTo(240, 6)
    expect(built!.volumeRefused).toBe(true)
    const { featureId, wires, end, op, output } = modelTabRequest(dag)
    expect({ featureId: built!.req.featureId, wires: built!.req.wires, end: built!.req.end, op: built!.req.op, output: built!.req.output })
      .toEqual({ featureId, wires, end, op, output })
  })

  it('a closed boundary: the four walls, 960 mm2, no floor or lid', async () => {
    const dag = surfaceDag([line('r0', 0, 0, 40, 0), line('r1', 40, 0, 40, 20), line('r2', 40, 20, 0, 20), line('r3', 0, 20, 0, 0)], undefined)
    const result = await replay(dag)
    expect(result.reason).toBeUndefined()
    expect(built?.ok).toBe(true)
    expect(built!.req.wires!.chains).toHaveLength(1)
    expect(built!.req.wires!.chains[0].closed).toBe(true)
    expect(built!.area).toBeCloseTo(960, 6)
    expect(built!.volumeRefused).toBe(true)
  })

  it('a surface asked to Remove is refused by name before the kernel, never built as a solid cut', async () => {
    const dag = surfaceDag([line('a', 0, 0, 30, 0)], openChain)
    dag.setPayload(BODY, { ...dag.getNode(BODY)!.payload, boolMode: 'remove', targetFeatureId: 'F0' })
    const result = await replay(dag)
    expect(result.reason).toMatch(/new body only; remove is a solid Boolean/)
    expect(built).toBeNull()
  })
})

describe('WO-3239 CAM consumers of a native surface body', () => {
  const svc = createLocalGeomService()
  const cache = new GeometryCache()
  const zero = { x: 0, y: 0, z: 0 }
  const placements = [{ modelItemId: 'legacy', position: zero, rotation: zero }]
  const xy = { origin: zero, normal: { x: 0, y: 0, z: 1 }, xDir: { x: 1, y: 0, z: 0 } }
  const bodies = new Map<string, BodyHandle>()

  async function native(name: string, profile: ProfileRegion, openChainProfile: boolean): Promise<BodyHandle> {
    const build = buildExtrudeRequest({
      featureId: name,
      payload: { direction: 'up', endCondition: 'blind', boolMode: 'newBody', output: 'surface' },
      profiles: [profile],
      openChain: openChainProfile,
      distance: 8,
      lookupTarget: () => undefined,
    })
    if (!build.ok) throw new Error(build.reason)
    const result = await svc.makeExtrude(build.req)
    if (!result.ok || result.body === undefined) throw new Error(JSON.stringify(result.diagnostics))
    return result.body
  }
  async function geometry(name: string) {
    const tess = await svc.tessellate(bodies.get(name)!, { deflection: 0.05 })
    const display = modelBodyDisplayFromCached(cache.ingest(name, tess))
    return { tess, display, geo: buildModelBodyGeometry({ bodyId: name, name }, { bodyId: name, version: 1, stableIds: tess.faceIds, display }) }
  }

  beforeAll(async () => {
    await svc.init()
    bodies.set('open', await native('open', { sketchId: 'S1', plane: xy, loops: [[{ kind: 'line', srcId: 'a', a: [0, 0], b: [30, 0] }]] }, true))
    bodies.set('rectangle', await native('rectangle', { sketchId: 'S1', plane: xy, loops: [[
      { kind: 'line', srcId: 'r0', a: [0, 0], b: [40, 0] },
      { kind: 'line', srcId: 'r1', a: [40, 0], b: [40, 20] },
      { kind: 'line', srcId: 'r2', a: [40, 20], b: [0, 20] },
      { kind: 'line', srcId: 'r3', a: [0, 20], b: [0, 0] },
    ]] }, false))
    // XZ sketch plane (local y -> world Z): a line at local y = 5 swept 8 along -Y is a horizontal sheet at z = 5.
    bodies.set('horizontal', await native('horizontal', {
      sketchId: 'S2', plane: { origin: zero, normal: { x: 0, y: -1, z: 0 }, xDir: { x: 1, y: 0, z: 0 } },
      loops: [[{ kind: 'line', srcId: 'h', a: [0, 5], b: [30, 5] }]],
    }, true))
  }, 60_000)
  afterAll(async () => {
    cache.disposeAll()
    await svc.disposeAll()
  })

  it('stock bounds derive from both sheets: no solid-only gate', async () => {
    for (const name of ['open', 'rectangle']) {
      const { geo } = await geometry(name)
      geo.stockId = 'stock'
      const bounds = deriveStockBounds({ id: 'stock', name: 'stock', mode: 'derived', bounds: geo.boundingBox, position: zero },
        [geo], { autoOffsetXY: 2, autoOffsetZTop: 1, autoOffsetZBottom: 1 }, placements)
      expect(bounds?.min.z).toBeCloseTo(-1)
      expect(bounds?.max.z).toBeCloseTo(9)
    }
  })

  it('a closed boundary sheet gives a closed section; an open sheet is refused as open; no drill targets are invented', async () => {
    expect(deriveModelBodySection((await geometry('rectangle')).geo, 4, placements).loops).toHaveLength(1)
    const open = (await geometry('open')).geo
    expect(() => deriveModelBodySection(open, 4, placements)).toThrow(/open profile/)
    for (const name of ['open', 'rectangle']) {
      const verdicts = await svc.recognizeFeatures(bodies.get(name)!)
      expect(verdicts).toEqual([])
      const { geo } = await geometry(name)
      expect(() => deriveModelBodyDrillTargets(geo, placements, verdicts)).toThrow(/no drill targets/)
    }
  })

  it('finisher-target control: a horizontal native sheet is a Parallel mesh target, every cut at z = 5', async () => {
    const { tess, display } = await geometry('horizontal')
    const zs = Array.from(tess.position).filter((_, i) => i % 3 === 2)
    expect(Math.min(...zs)).toBeCloseTo(5, 6)
    expect(Math.max(...zs)).toBeCloseTo(5, 6)
    const worker: WorkerLike = { onmessage: null, onerror: null,
      postMessage(message: unknown) { dispatcher.handle(message as Cam3dRequest) }, terminate() {} }
    const dispatcher = new Cam3dDispatcher(new BvhKernel(), (message: Cam3dResponse) => worker.onmessage?.({ data: message } as MessageEvent))
    const client = new Cam3dClient(worker)
    const tool: Tool = { id: 'flat', name: 'flat', type: 'flat_end_mill', diameter: 2, fluteLength: 20,
      shankDiameter: 2, overallLength: 50, numberOfFlutes: 2, material: 'carbide', coating: 'none', notes: '', feedsAndSpeeds: {} }
    try {
      const { moves } = await computeParallel3dMoves({
        partMesh: { positions: tess.position, indices: tess.index, bounds: display.bbox, source: 'model' }, tool, client,
        params: { stepover: 2, angleDeg: 0, tolerance: 0.1, useStockBoundary: false, stockEdgeOvershoot: 0 },
        resolvedHeights: { clearanceZ: 15, retractZ: 10, feedZ: 8, topZ: 5, bottomZ: 0, stockTopZ: 5 },
      })
      const cuts = moves.filter((m) => m.role === 'cut')
      expect(cuts.length).toBeGreaterThan(0)
      for (const m of cuts) expect(m.z).toBeCloseTo(5, 5)
    } finally { await client.dispose() }
  }, 60_000)
})
