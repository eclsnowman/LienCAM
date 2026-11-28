// @vitest-environment jsdom
//
// B-05 slice 3b, Architect conditions 2 and 3 on the headless configuration rows, plus the seam ruling.
//
//   CONDITION 2: fed the headless rows, the CAM edge picker (createModelEdgePickObject, the pick
//   table CNCViewport hangs on a modeled body) and the chain builder (deriveModelBodyEdges) return
//   the same candidates and the same chains as the live workbench rows. No seam edge is offered.
//   CONDITION 3: a hole Contour (the five top rims, picked as edge chains), the outside Contour
//   (whole-body profile) and a Drill (the recognised holes) on the NEMA17 plate post byte-identical
//   from headless rows and from live rows, on all five posts.
//   SEAM RULING (b): an operation that persisted a seam edge id (an older row kept seams) is refused
//   by name on today's rows, and can never migrate onto another edge.
import { createHash } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { createElement } from 'react'

const { SolidsWorkbenchPage } = await import('../../components/model3d')
const { createModelEdgePickObject } = await import('../../components/viewport/CNCViewport')
const { createLocalGeomService } = await import('../../geom')
const { edgeIdBase } = await import('../../geom/worker/stable-id')
const { resetDocumentHolder, setDocumentStorage, stashLoadedDocument } = await import('../../doc/documentHolder')
const { InMemoryDocumentStorage } = await import('../../doc/persist')
const { BASE_PLANE_XY_NODE_ID } = await import('../../doc/genesis')
const { ElementMap, ParameterTable, RegenScheduler } = await import('../../doc')
const { finalizeSeedArchive, newSeededModelDag } = await import('../../doc/seedModelArchive')
const { useCamStore } = await import('../../store')
const { configurationBodiesHeadless } = await import('../../store/configurationBodies')
const { deriveModelBodyEdges, modelEdgeChainDeriveOptions } = await import('../../store/modelEdgeChainBinding')
const { buildModelBodyGeometry } = await import('../../lib/cam/modelBodyAdapter')
const { deriveModelBodyDrillTargets, deriveModelBodyProfile } = await import('../../lib/cam/modelBodyDerive')
const { __setModelBodyHeadlessClientFactoryForTests, readModelBodyFeatureResult } = await import('../../lib/cam/modelBodyHoleRecognition')
const { buildContourToolpath } = await import('../../lib/cam/contour2d')
const { buildDrillToolpath } = await import('../../lib/cam/drill2d')
const { ensureClipperReady } = await import('../../lib/cam/face2d/clipperOffset')
const { resolveFeedrates } = await import('../../lib/cam/feedrates')
const { emitProgram } = await import('../../lib/post/emit')
const { GENERIC_CONFIG } = await import('../../lib/post/dialects/base')
const { GRBL_CONFIG } = await import('../../lib/post/dialects/grbl')
const { GRBLHAL_CONFIG } = await import('../../lib/post/dialects/grblhal')
const { LINUXCNC_CONFIG } = await import('../../lib/post/dialects/linuxcnc')
const { UCCNC_CONFIG } = await import('../../lib/post/dialects/uccnc')
const { resolveCoolant, resolveSpindle } = await import('../../lib/post/resolve')
const { makeMachine, makeOp, makeTool, makeWcs } = await import('../post/helpers')
const { createFakeSceneRuntime } = await import('../model3d/fakeSceneRuntime')
const { nema17Plate } = await import('../model3d/nema17Plate.fixture')
const { readFileSync } = await import('node:fs')

import type { SolidsWorkbenchHooks } from '../../components/model3d'
import type { CreateSceneRuntime } from '../../components/model3d/sceneRuntime'
import type { ModelBodySyncInput } from '../../lib/cam/modelBodyAdapter'
import type { ContourWorkerPayload, DrillWorkerPayload } from '../../lib/cam/types'
import type { PostOperation } from '../../lib/post/types'
import type { ImportedGeometry, Loop2D } from '../../types'
import type { ModelItemPlacementRegistryEntry } from '../../lib/cam/modelItemPlacement'

const fakeSceneRuntime: CreateSceneRuntime = () => createFakeSceneRuntime()
const SKETCH = 'sketch3d:NEMA17'
const PLATE = 'PLATE-EXTRUDE'
const PLACEMENTS: ModelItemPlacementRegistryEntry[] = [
  { modelItemId: 'legacy', position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } },
]
const SEAM = /∧seam#\d+\)/

async function stashPlate(): Promise<void> {
  const dag = newSeededModelDag()
  const table = new ParameterTable(dag, new RegenScheduler(dag, new ElementMap()))
  await table.setExpression('thick', '6')
  dag.insertNode({ id: SKETCH, kind: 'sketch', consumes: [BASE_PLANE_XY_NODE_ID], refs: [], payload: { name: 'Plate', sketch: nema17Plate(undefined), planeNodeId: BASE_PLANE_XY_NODE_ID } })
  dag.insertNode({
    id: PLATE, kind: 'feature', consumes: [SKETCH, 'param:thick'], refs: [],
    payload: { opType: 'extrude', name: 'Plate', sketchId: SKETCH, profileSelector: { kind: 'whole-sketch' }, distance: 6, expressions: { distance: 'thick' }, direction: 'up', boolMode: 'newBody' },
  })
  stashLoadedDocument(finalizeSeedArchive(dag))
}

function hooks(): SolidsWorkbenchHooks {
  const h = window.__solidsWorkbenchHooks
  if (h === undefined) throw new Error('__solidsWorkbenchHooks not installed')
  return h
}

const rowOf = (input: ModelBodySyncInput): ImportedGeometry => buildModelBodyGeometry(input.live[0], input.derived[0], undefined, input.modelItemId)

/** Every edge's polyline out of the row's CSR edge table. */
function polylines(geo: ImportedGeometry): Map<string, number[][]> {
  const d = geo.modelBody!.display!
  const out = new Map<string, number[][]>()
  d.edgeIds!.forEach((id, i) => {
    const pts: number[][] = []
    for (let v = d.edgeOffsets[i]; v < d.edgeOffsets[i + 1]; v++) pts.push([d.edgePositions[v * 3], d.edgePositions[v * 3 + 1], d.edgePositions[v * 3 + 2]])
    out.set(id, pts)
  })
  return out
}

/** The five closed rims on the top face (four screw holes and the bore), found by shape, never by name. */
function topRims(geo: ImportedGeometry): string[] {
  return [...polylines(geo)].filter(([, pts]) => {
    const [a, b] = [pts[0], pts[pts.length - 1]]
    return pts.every(p => Math.abs(p[2] - 6) < 1e-6) && Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6 && pts.every(p => Math.abs(p[0]) < 20 && Math.abs(p[1]) < 20)
  }).map(([id]) => id).sort()
}

/** What either side of the comparison hands the picker and the chain builder. */
function pickAndChains(geo: ImportedGeometry) {
  const pick = createModelEdgePickObject(geo.modelBody!.display!, geo.id)!
  const u = pick.geometry.userData
  const ids = u.edgeIds as string[]
  const chains = ids.map(id => {
    try { return JSON.stringify(deriveModelBodyEdges(geo, [id], PLACEMENTS, modelEdgeChainDeriveOptions('engrave'))) } catch (err) { return `refused: ${(err as Error).message}` }
  })
  return {
    candidates: ids,
    table: JSON.stringify({ starts: [...u.edgeSegStarts], ranges: [...u.edgeRanges], positions: [...u.edgePositions], line: [...(pick.geometry.getAttribute('position').array as Float32Array)] }),
    chains,
    rims: JSON.stringify(deriveModelBodyEdges(geo, topRims(geo), PLACEMENTS, modelEdgeChainDeriveOptions('contour_2d'))),
  }
}

const machine = makeMachine({ coolant: false })
const tool = makeTool({ id: 't1', toolNumber: 1, diameter: 2 })
const heights = { clearanceHeight: 10, retractHeight: 8, feedHeight: 7, topHeight: 6, topHeightMode: 'absolute', bottomHeight: -0.5, bottomHeightMode: 'absolute' }
const passes = { stepdown: 2, stepover: 0.5, stockToLeave: 0, finishPasses: 1, springPasses: 0 }
const linking = { entryType: 'plunge', rampAngle: 3, rampLength: 0, leadInRadius: 0, leadOutRadius: 0, }

function postOp(id: string, moves: ReturnType<typeof buildContourToolpath>): PostOperation {
  const op = makeOp({ id, name: id, toolId: tool.id, toolpathMoves: moves })
  return { op, tool, feeds: resolveFeedrates(tool, op.feedrateOverride, machine.rapidRate), spindle: resolveSpindle(op, tool, machine), coolant: resolveCoolant(tool, machine), moves }
}
function contour(id: string, loops: Loop2D[], side: 'outer' | 'inner'): PostOperation {
  return postOp(id, buildContourToolpath({
    opId: id, setupId: 's', loops, wcsOrigin: { x: 0, y: 0, z: 0 }, tool, heights, passes, linking,
    params: { geometryId: 'g', loopIds: [], side, direction: 'climb', tabs: false },
  } as unknown as ContourWorkerPayload))
}
function drill(loops: Loop2D[]): PostOperation {
  return postOp('drill', buildDrillToolpath({
    opId: 'drill', setupId: 's', loops, wcsOrigin: { x: 0, y: 0, z: 0 }, tool, heights, passes, linking,
    params: { cycleType: 'peck', peckDepth: 2, chipBreakRetract: 1, dwell: 0, retractMode: 'retract', sortStrategy: 'by_x', geometryId: 'g', loopIds: [] },
  } as unknown as DrillWorkerPayload))
}
const POSTS = { GRBL: GRBL_CONFIG, GRBLHAL: GRBLHAL_CONFIG, UCCNC: UCCNC_CONFIG, LINUXCNC: LINUXCNC_CONFIG, GENERIC: GENERIC_CONFIG }

let live: ModelBodySyncInput
let headless: ModelBodySyncInput
let verdicts: Awaited<ReturnType<typeof readModelBodyFeatureResult>>['verdicts']

function programs(geo: ImportedGeometry): Record<string, string> {
  const rims = deriveModelBodyEdges(geo, topRims(geo), PLACEMENTS, modelEdgeChainDeriveOptions('contour_2d')).loops
  const outline = deriveModelBodyProfile(geo, PLACEMENTS).loops
  const outside = outline.reduce((a, b) => (Math.abs(b.area) > Math.abs(a.area) ? b : a))
  const holes = deriveModelBodyDrillTargets(geo, PLACEMENTS, verdicts).loops
  const ops = [drill(holes), contour('holes', rims, 'inner'), contour('outside', [outside], 'outer')]
  return Object.fromEntries(Object.entries(POSTS).map(([name, config]) => [name, emitProgram({ machine, setup: { wcs: makeWcs(), operations: ops } }, config).lines.join('\n')]))
}

beforeAll(async () => {
  await ensureClipperReady()
  resetDocumentHolder()
  setDocumentStorage(new InMemoryDocumentStorage())
  useCamStore.getState().newProject()
  __setModelBodyHeadlessClientFactoryForTests(createLocalGeomService)
  await stashPlate()
  const captured: ModelBodySyncInput[] = []
  const original = useCamStore.getState().syncModelBodies
  useCamStore.setState({ syncModelBodies: (input: ModelBodySyncInput) => { captured.push(input); original(input) } })
  render(createElement(SolidsWorkbenchPage, { createClient: createLocalGeomService, createSceneRuntime: fakeSceneRuntime }))
  await waitFor(() => expect(screen.getByTestId('solids-workbench-status').textContent).toMatch(/ready/i), { timeout: 30_000 })
  await waitFor(() => expect(window.__solidsWorkbenchHooks).not.toBeUndefined(), { timeout: 30_000 })
  await hooks().fullResync([PLATE])
  await waitFor(() => expect(captured.some(i => i.derived.length === 1)).toBe(true), { timeout: 30_000 })
  live = captured.find(i => i.derived.length === 1)!
  useCamStore.setState({ syncModelBodies: original })
  cleanup()
  headless = await configurationBodiesHeadless(live.modelItemId ?? 'legacy')
  verdicts = (await readModelBodyFeatureResult(PLATE)).verdicts
}, 240_000)
afterAll(() => {
  __setModelBodyHeadlessClientFactoryForTests(null)
  resetDocumentHolder()
})

describe('B-05 slice 3b: a configuration copy picks, chains and posts like the live part', () => {
  it('CONDITION 2: the edge picker and the chain builder see the same candidates, and no seam', () => {
    const a = pickAndChains(rowOf(live))
    const b = pickAndChains(rowOf(headless))
    expect(a.candidates.length, 'a real plate: square, five rims top and bottom, five walls').toBeGreaterThan(20)
    expect(b.candidates, 'same pick candidates, same order').toEqual(a.candidates)
    expect(b.table, 'same pick table the raycaster reads').toBe(a.table)
    expect(b.chains, 'every single-edge chain binds the same way').toEqual(a.chains)
    expect(b.rims, 'the five top rims chain to the same loops').toBe(a.rims)
    expect(JSON.parse(b.rims).loops).toHaveLength(5)
    expect(b.candidates.filter(id => SEAM.test(id)), 'no seam edge is offered').toEqual([])
  })

  it('CONDITION 3: Drill + hole Contour + outside Contour post byte-identical from headless rows on all five posts', () => {
    const was = programs(rowOf(live))
    const now = programs(rowOf(headless))
    const sha = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 16)
    for (const name of Object.keys(POSTS)) {
      console.log(`B-05 3b NEMA17 ${name}: ${was[name].split('\n').length} lines, live ${sha(was[name])}, headless ${sha(now[name])}`)
      expect(was[name].split('\n').filter(l => /^G1 /.test(l)).length, `${name}: a real program`).toBeGreaterThan(10)
      expect(now[name], `${name}: byte-identical`).toBe(was[name])
    }
  })

  it('CONDITION 3 oracle: the comparison can fail; the Thin configuration chains its rims 2 mm lower', async () => {
    const thin = rowOf(await configurationBodiesHeadless('legacy', { name: 'Thin', expressions: { thick: '4' }, suppressedStepIds: [] }))
    const liveRow = rowOf(live)
    expect(thin.modelBody!.display!.edgeIds, 'same candidates by identity').toEqual(liveRow.modelBody!.display!.edgeIds)
    const rimsAt = (geo: ImportedGeometry, z: number) => [...polylines(geo)].filter(([, pts]) => pts.every(p => Math.abs(p[2] - z) < 1e-6) && pts.every(p => Math.abs(p[0]) < 20 && Math.abs(p[1]) < 20)).map(([id]) => id).sort()
    const thinRims = rimsAt(thin, 4)
    expect(thinRims, 'the same five rims, now at z = 4').toEqual(topRims(liveRow))
    expect(deriveModelBodyEdges(thin, thinRims, PLACEMENTS, modelEdgeChainDeriveOptions('contour_2d')).z).toBeCloseTo(4, 6)
    expect(deriveModelBodyEdges(liveRow, topRims(liveRow), PLACEMENTS, modelEdgeChainDeriveOptions('contour_2d')).z).toBeCloseTo(6, 6)
  }, 240_000)

  it('SEAM RULING (b): a seam edge an older row offered is refused by name, never re-bound to another edge', () => {
    const row = rowOf(headless)
    const rim = topRims(row)[0]
    // a rim's id is (cap ∧ wall)@token; the wall's seam, as older rows saved it, is (wall ∧ seam#0)
    const [p, q] = edgeIdBase(rim).slice(1, -1).split('∧')
    const wall = row.modelBody!.ref.stableIds.filter(id => !id.startsWith('(')).find(f => (f === p || f === q) && f.includes('side'))
      ?? (q.includes('cap') ? p : q)
    const seamPick = `(${wall}∧seam#0)`
    // the same shape a shipped sample still carries in its saved rows
    const sample = JSON.parse(readFileSync('public/help/form-walkthrough-grip-handle/grip-handle.camproject', 'utf8'))
    const savedSeams = (sample.geometry as ImportedGeometry[]).flatMap(g => g.modelBody?.display?.edgeIds ?? []).filter(id => SEAM.test(id))
    expect(savedSeams.length, 'older rows did save seam edges').toBeGreaterThan(0)
    expect(savedSeams.every(id => /^\([^∧]+∧seam#\d+\)$/.test(id))).toBe(true)
    expect(seamPick).toMatch(/^\([^∧]+∧seam#\d+\)$/)
    // no current edge shares its base pair, so it cannot migrate onto another edge
    expect(row.modelBody!.display!.edgeIds!.filter(id => edgeIdBase(id) === edgeIdBase(seamPick))).toEqual([])
    expect(() => deriveModelBodyEdges(row, [seamPick], PLACEMENTS, modelEdgeChainDeriveOptions('contour_2d')))
      .toThrow(`"${row.name}": the picked edge ("${seamPick}") no longer exists on this body's current tessellation`)
    // and a chain that mixes a real rim with the seam refuses as a whole: nothing else is cut
    expect(() => deriveModelBodyEdges(row, [rim, seamPick], PLACEMENTS, modelEdgeChainDeriveOptions('contour_2d'))).toThrow(seamPick)
  })
})
