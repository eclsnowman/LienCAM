// @vitest-environment jsdom
// ADR-0017 / spec P3, P9: one source part, two machining setups, no re-placement.
import { afterAll, expect, it, vi } from 'vitest'
import { mkdirSync, writeFileSync } from 'node:fs'
import { GeomEngine } from '../../geom/worker/geom-engine'
import { edgeId } from '../../geom/worker/stable-id'
import { rotationMatrixXYZ } from '../../lib/geometry/rotationMatrixXYZ'
import { buildDrillBoreSmartHeightIntent, buildPlanarRoughSmartHeightIntent } from '../../lib/cam/smartHeights'
import { deriveModelBodyDrillTargets, deriveModelBodyFace } from '../../lib/cam/modelBodyDerive'
import { setModelBodyHoleRecognizer } from '../../lib/cam/modelBodyHoleRecognition'
import { projectInSetupMachiningFrame } from '../../lib/cam/setupMachiningFrame'
import type { BoundingBox, HeightIntentV1, ImportedGeometry, Operation, Project, Setup, Tool, Vec3 } from '../../types'

const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  get length() { return memory.size }, clear: () => memory.clear(),
  getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => memory.set(k, v),
  removeItem: (k: string) => memory.delete(k), key: (i: number) => [...memory.keys()][i] ?? null,
} })
const workerScope = { onmessage: null as ((e: MessageEvent) => unknown) | null,
  postMessage: (data: unknown) => activeWorker?.onmessage?.({ data } as MessageEvent), location: window.location }
let activeWorker: { onmessage: ((e: MessageEvent) => void) | null } | undefined
vi.stubGlobal('self', workerScope)
await import('../../lib/cam/toolpathWorker')
vi.stubGlobal('Worker', class {
  onmessage: ((e: MessageEvent) => void) | null = null
  postMessage(data: unknown) { activeWorker = this; void workerScope.onmessage?.({ data } as MessageEvent) }
  terminate() { activeWorker = undefined }
})
const { useCamStore } = await import('../../store')
const { findHoles } = await import('../../ui2/operation-card/holes')
const { pickModelFace, modelDrillTargetsReference } = await import('../../store/slices/cardModelReferences')
const { UCCNC_CONFIG } = await import('../../lib/post')
const { postProject } = await import('../../lib/post/postProject')
afterAll(() => { setModelBodyHoleRecognizer(null); vi.unstubAllGlobals() })

function bbox(min: Vec3, max: Vec3): BoundingBox {
  return { min, max, size: { x: max.x - min.x, y: max.y - min.y, z: max.z - min.z },
    center: { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2, z: (min.z + max.z) / 2 } }
}
const safety: Pick<HeightIntentV1, 'clearance' | 'retract' | 'feed'> = {
  clearance: { reference: 'wcs_plane', offset: 25, provenance: 'user' },
  retract: { reference: 'wcs_plane', offset: 20, provenance: 'user' },
  feed: { reference: 'wcs_plane', offset: 10, provenance: 'user' },
}
const tools = [
  { id: 'drill', name: '6 mm drill', type: 'drill', diameter: 6 },
  { id: 'mill', name: '4 mm end mill', type: 'flat_end_mill', diameter: 4 },
].map(t => ({ ...t, fluteLength: 35, shankDiameter: t.diameter, overallLength: 65, numberOfFlutes: 2,
  material: 'carbide', coating: 'none', notes: '',
  feedsAndSpeeds: { default: { rpm: 10000, feedRate: 600, plungeRate: 150, depthOfCut: 2, stepover: 1.5 } },
})) as Tool[]

function setup(id: string, name: string, origin: Vec3, rotation: Vec3, op: Operation): Setup {
  const R = rotationMatrixXYZ(rotation)
  return { id, name, operations: [op], notes: '',
    wcs: { id: `wcs-${id}`, label: 'G54', fixtureOffset: 54, origin,
      xAxis: R.col1, yAxis: R.col2, zAxis: R.col3, stockId: 'stock' },
    stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: 'aluminum' },
  }
}

it('drills the side hole and cuts the 45 degree flat face in their setup frames while preserving the source part', async () => {
  const engine = new GeomEngine()
  await engine.init()
  try {
    const box = await engine.makeBox('B', { x: 40, y: 30, z: 20 })
    const hole = await engine.makeHole({ featureId: 'H', body: box.body!, face: 'B:BOX:xMax',
      points: [{ x: 40, y: 15, z: 10 }], style: { kind: 'simple', diameter: 6 }, depth: { kind: 'blind', distance: 12 } })
    expect(hole.ok, JSON.stringify(hole.diagnostics)).toBe(true)
    const chamferEdge = edgeId(['B:BOX:yMax', 'B:BOX:zMax'], '0')
    const part = await engine.applyChamfer({ featureId: 'C', body: hole.body!, edges: [chamferEdge], distance: 8, propagateTangent: true })
    expect(part.ok, JSON.stringify(part.diagnostics)).toBe(true)
    const tess = await engine.tessellate(part.body!, { deflection: 0.05 })
    const verdicts = await engine.recognizeFeatures(part.body!)
    const holeVerdict = verdicts.find(v => v.featureClass === 'blindHole')!
    expect(holeVerdict).toBeDefined()
    const faceId = tess.faceIds.find(id => id.startsWith('C:CHM:'))!
    expect(faceId, JSON.stringify(tess.faceIds)).toBeDefined()
    const geo: ImportedGeometry = {
      id: 'part', name: 'Side hole and tilted face', filename: '', type: 'model', format: 'model', loaded: true,
      position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, stockId: 'stock', stockIdLocked: true,
      boundingBox: bbox({ x: 0, y: 0, z: 0 }, { x: 40, y: 30, z: 20 }),
      modelItemId: 'legacy', modelBody: { ref: { bodyId: 'C', stableIds: tess.faceIds, version: 1 },
        display: { positions: Array.from(tess.position), normals: Array.from(tess.normal), indices: Array.from(tess.index),
          faceIds: tess.faceIds, triFace: Array.from(tess.triFace), edgeIds: tess.edgeIds,
          edgePositions: Array.from(tess.edgePositions), edgeOffsets: Array.from(tess.edgeOffsets),
          bbox: { min: [0, 0, 0], max: [40, 30, 20] } } },
    } as ImportedGeometry
    const common = { enabled: true, status: 'pending', geometrySelections: [],
      heights: { clearanceHeight: 25, clearanceHeightMode: 'absolute', retractHeight: 20, feedHeight: 10,
        topHeight: 0, topHeightMode: 'absolute', bottomHeight: -12, bottomHeightMode: 'absolute' },
      passes: { stepdown: 2, stepover: 1.5, stockToLeave: 0, floorStockToLeave: 0, finishPasses: 1, springPasses: 0 },
      linking: { entryType: 'plunge', rampAngle: 3, rampLength: 5, leadInRadius: 0, leadOutRadius: 0 },
    }
    const drill = { ...common, id: 'side-hole', name: 'Drill side hole', type: 'drill', toolId: 'drill',
      modelReferences: [{ bodyId: 'C', stableIds: holeVerdict.faceIds, role: 'drill-targets' }],
      params: { geometryId: geo.id, loopIds: [], cycleType: 'simple', peckDepth: 3, chipBreakRetract: 1,
        dwell: 0, retractMode: 'retract', sortStrategy: 'none' },
      smartHeight: { kind: 'smart_v2', intent: buildDrillBoreSmartHeightIntent({ operationType: 'drill',
        setupId: 'side', safetyIntent: safety, mode: 'explicit_depth', geometryIds: [geo.id],
        explicitStartWcsMm: 0, explicitEndWcsMm: -12 }) },
    } as Operation
    const pocket = { ...common, id: 'tilted-face', name: 'Mill tilted flat face', type: 'pocket_2d', toolId: 'mill',
      params: { geometryId: geo.id, loopIds: [], boundarySource: 'geometry', direction: 'climb',
        orderStrategy: 'by_region', fillStrategy: 'inside_out', finishContour: true, stayDown: false, stayDownLift: 1 },
      smartHeight: { kind: 'smart_v2', intent: buildPlanarRoughSmartHeightIntent({ operationType: 'pocket_2d',
        setupId: 'tilt', safetyIntent: safety, mode: 'explicit_depth', geometryIds: [geo.id], explicitTargetWcsMm: 0 }) },
    } as Operation
    const placements = [{ modelItemId: 'legacy', position: { x: 80, y: 40, z: 15 }, rotation: { x: 0, y: 0, z: 0 } }]
    // BEFORE: these are the row's two measured refusals at the unchanged pose.
    expect(() => deriveModelBodyFace(geo, faceId, placements)).toThrow(/not a flat, horizontal/)
    expect(() => deriveModelBodyDrillTargets(geo, placements, [holeVerdict])).toThrow(/no drillable|not.*Z|axis/i)
    const base = useCamStore.getState().project
    const project: Project = { ...base, id: 'p7-14', name: 'Setup machining directions', geometry: [geo],
      modelItemPlacements: placements, modelItems: [], toolLibrary: tools,
      stocks: [{ id: 'stock', name: 'Test stock', mode: 'explicit', position: { x: 80, y: 40, z: 15 }, bounds: geo.boundingBox }],
      setups: [setup('side', 'Side hole - setup Z along X', { x: 120, y: 55, z: 25 }, { x: 0, y: 90, z: 0 }, drill),
        setup('tilt', 'Tilted face - setup Z at 45 degrees', { x: 100, y: 66, z: 31 }, { x: -45, y: 0, z: 0 }, pocket)],
      activeSetupId: 'side', activeOperationId: null,
      sceneStock: { ...base.sceneStock, mode: 'fixed', fixedStocks: [{ id: 'stock', name: 'Test stock',
        position: { x: 80, y: 40, z: 15 }, width: 40, height: 30, depth: 20 }] },
    }
    useCamStore.setState({ project, toolLibrary: tools, toolpathBatch: null })
    setModelBodyHoleRecognizer(async () => [holeVerdict])
    const authored = (p: Project) => JSON.stringify({ body: p.geometry[0].modelBody, position: p.geometry[0].position,
      rotation: p.geometry[0].rotation, placements: p.modelItemPlacements, stocks: p.stocks, sceneStock: p.sceneStock,
      workholding: p.workholding, wcs: p.setups.map(s => s.wcs) })
    const before = authored(project)
    useCamStore.getState().setActiveSetup('tilt')
    const picked = pickModelFace('pocket_2d', { geoId: geo.id, index: tess.faceIds.indexOf(faceId), isModelFace: true })
    expect('error' in picked ? picked.error : undefined).toBeUndefined()
    useCamStore.getState().setOperationMachiningBoundaryFace('tilt', pocket.id, faceId)
    useCamStore.getState().setActiveSetup('side')
    const found = await findHoles(geo.id)
    expect(found).toHaveLength(1)
    const reference = await modelDrillTargetsReference(geo.id)
    expect(reference?.role).toBe('drill-targets')
    useCamStore.getState().updateOperation('side', drill.id, {
      params: { ...drill.params, loopIds: found.map(h => h.loopId) }, modelReferences: [reference!],
    })
    const fixture = useCamStore.getState().project
    for (const s of fixture.setups) {
      await useCamStore.getState().computeOperationToolpath(s.id, s.operations[0].id)
      const result = useCamStore.getState().project.setups.find(v => v.id === s.id)!.operations[0]
      expect(result.status, result.errorMessage).toBe('ready')
      expect(result.toolpathMoves!.length).toBeGreaterThan(2)
      expect(result.generationFingerprint).toBeTruthy()
      const plan = projectInSetupMachiningFrame(fixture, s.id)
      expect(plan.modelItemPlacements).not.toEqual(placements)
      const cuts = result.toolpathMoves!.filter(m => m.type === 'feed' && (m.role === 'cut' || m.role === 'plunge' || m.role === 'finish'))
      expect(cuts.length).toBeGreaterThan(0)
      if (s.id === 'side') {
        expect(Math.min(...cuts.map(m => m.x))).toBeCloseTo(108, 2)
        for (const m of cuts) { expect(m.y).toBeCloseTo(55, 2); expect(m.z).toBeCloseTo(25, 2) }
      } else {
        const floor = cuts.filter(m => Math.abs(m.y + m.z - 97) < 0.01)
        expect(floor.length).toBeGreaterThan(2)
      }
    }
    const after = useCamStore.getState().project
    expect(authored(after)).toBe(before)
    // Stored tilted-setup moves are world-frame moves a vertical spindle cannot cut:
    // Export G-code ('separate') and Send to Control ('combined') both refuse them.
    for (const s of after.setups) {
      for (const mode of ['separate', 'combined'] as const) {
        const posted = postProject({ ...after, toolLibrary: tools }, [s], UCCNC_CONFIG,
          { mode, pauseBetweenSetups: false, baseName: 'p7-14', ext: 'nc' })
        expect(posted.ok).toBe(false)
        expect(posted.diagnostics.map(d => d.code)).toContain('WCS_ROTATED')
        expect([posted.combined?.gcode ?? '', ...(posted.files ?? []).map(f => f.result.gcode)].join('')).toBe('')
      }
    }
    // Earlier material: the tilted view never carries the other setup's world moves.
    const tiltView = projectInSetupMachiningFrame(after, 'tilt')
    expect(tiltView.setups.find(v => v.id === 'side')!.operations[0].toolpathMoves).toBeUndefined()
    expect(after.setups.find(v => v.id === 'side')!.operations[0].toolpathMoves!.length).toBeGreaterThan(2)
    if (process.env.P7_14_CAPTURE_FIXTURE === '1') {
      mkdirSync('.test-scratch/p7-14', { recursive: true })
      writeFileSync('.test-scratch/p7-14/fixture.json', JSON.stringify({ project: fixture, tools, verdicts: [holeVerdict], faceId }))
      writeFileSync('.test-scratch/p7-14/result.json', JSON.stringify(after))
    }
  } finally { await engine.disposeKernel() }
}, 90_000)
