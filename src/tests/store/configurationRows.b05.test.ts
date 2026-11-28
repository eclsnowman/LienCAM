// @vitest-environment jsdom
//
// B-05 slice 3b part 2, Architect ruling SAVED rows with conditions (a) to (f), on the NEMA17 plate
// with its thickness a parameter (thick = 6) placed once in Setup A and once in Setup B, configurations
// Long (the default, the history's own shape) and Thin (w = 50):
//   (a) a configuration's rows exist only while a placed copy uses it: switching the last copy away,
//       or deleting the configuration, removes them in the same write (the same undo step);
//   (b) a value edit rebuilds the rows, and the operations' generation inputs change (Outdated by the
//       ordinary fingerprint, no silent reuse); until the rows are rebuilt compute refuses by name;
//   (c) configurationId is part of the row's id and of the fingerprint;
//   (d) a project with no switched copy is byte-identical;
//   (f) the file growth for the two configurations, printed.
//   Proof: Setup A's (Long) program equals today's on all five posts; Setup B's (Thin) differs.
import { createHash } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const { createLocalGeomService } = await import('../../geom')
const { resetDocumentHolder, setDocumentStorage, stashLoadedDocument } = await import('../../doc/documentHolder')
const { InMemoryDocumentStorage } = await import('../../doc/persist')
const { BASE_PLANE_XY_NODE_ID } = await import('../../doc/genesis')
const { ElementMap, ParameterTable, RegenScheduler } = await import('../../doc')
const { finalizeSeedArchive, newSeededModelDag } = await import('../../doc/seedModelArchive')
const { useCamStore } = await import('../../store')
const { configurationBodiesHeadless } = await import('../../store/configurationBodies')
const { configurationRowRefusal, documentConfigurationOf, withConfigurationRows } = await import('../../store/configurationRows')
const { acquireModeledPartMesh } = await import('../../cam3d/integration/adaptive3dPartSource')
const { deriveModelBodyEdges, modelEdgeChainDeriveOptions } = await import('../../store/modelEdgeChainBinding')
const { buildModelBodyGeometry, reconcileModelBodies, repairDanglingModelBodyBindings } = await import('../../lib/cam/modelBodyAdapter')
const { deriveModelBodyProfile } = await import('../../lib/cam/modelBodyDerive')
const { operationRegenerationInputsKey, withGeneratorRevision } = await import('../../lib/cam/generationFingerprint')
const { __setModelBodyHeadlessClientFactoryForTests } = await import('../../lib/cam/modelBodyHoleRecognition')
const { buildContourToolpath } = await import('../../lib/cam/contour2d')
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
const { nema17Plate } = await import('../model3d/nema17Plate.fixture')
const { deleteConfiguration, setOverride, switchConfiguration } = await import('../../ui2/model/configurations/actions')
const { refreshConfigurationRows } = await import('../../ui2/model/configurations/rows')

import type { ContourWorkerPayload } from '../../lib/cam/types'
import type { PostOperation } from '../../lib/post/types'
import type { ImportedGeometry, Loop2D, Project } from '../../types'

const ITEM = 'm-plate'
const SKETCH = 'sketch3d:NEMA17'
const PLATE = 'PLATE-EXTRUDE'
const HISTORY_ROW = `modelbody:${ITEM}:${PLATE}`
const THIN_ROW = `${HISTORY_ROW}@cfg:thin`
const zero = { x: 0, y: 0, z: 0 }
const PLACEMENTS = [{ modelItemId: ITEM, position: zero, rotation: zero }]

async function stashPlate(): Promise<void> {
  const dag = newSeededModelDag()
  const table = new ParameterTable(dag, new RegenScheduler(dag, new ElementMap()))
  await table.setExpression('thick', '6')
  dag.insertNode({ id: SKETCH, kind: 'sketch', consumes: [BASE_PLANE_XY_NODE_ID], refs: [], payload: { name: 'Plate', sketch: nema17Plate(undefined), planeNodeId: BASE_PLANE_XY_NODE_ID } })
  dag.insertNode({
    id: PLATE, kind: 'feature', consumes: [SKETCH, 'param:thick'], refs: [],
    payload: { opType: 'extrude', name: 'Plate', sketchId: SKETCH, profileSelector: { kind: 'whole-sketch' }, distance: 6, expressions: { distance: 'thick' }, direction: 'up', boolMode: 'newBody' },
  })
  stashLoadedDocument(finalizeSeedArchive(dag), ITEM)
}

const setup = (id: string, name: string, linkId: string, opId: string) => ({
  id, name, notes: '',
  partLinks: [{ id: linkId, partId: ITEM, partKind: 'model-item', pose: { position: zero, rotation: zero }, turn: 'none' }],
  operations: [makeOp({ id: opId, name: `Outside ${name}`, params: { geometryId: HISTORY_ROW, loopIds: [], side: 'outer', direction: 'climb', tabs: false } as never })],
  stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: '' },
  wcs: { id: `wcs-${id}`, label: 'G54', fixtureOffset: 54, origin: zero, xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 } },
})

const project = () => useCamStore.getState().project
const opOf = (setupId: string) => project().setups.find(s => s.id === setupId)!.operations[0]
const rowOf = (setupId: string) => project().geometry.find(g => g.id === (opOf(setupId).params as { geometryId: string }).geometryId)!
const inputsKey = (setupId: string) => {
  const p = project()
  const s = p.setups.find(x => x.id === setupId)!
  return operationRegenerationInputsKey(p, s, s.operations[0], () => tool)
}

const machine = makeMachine({ coolant: false })
const tool = makeTool({ id: 't1', toolNumber: 1, diameter: 2 })
function contour(id: string, loops: Loop2D[], side: 'outer' | 'inner', top: number): PostOperation {
  const moves = buildContourToolpath({
    opId: id, setupId: 's', loops, wcsOrigin: zero, tool,
    // from the part's top face down through it, as a Model-top height reads it
    heights: { clearanceHeight: top + 4, retractHeight: top + 2, feedHeight: top + 1, topHeight: top, topHeightMode: 'absolute', bottomHeight: -0.5, bottomHeightMode: 'absolute' },
    passes: { stepdown: 2, stepover: 0.5, stockToLeave: 0, finishPasses: 1, springPasses: 0 },
    linking: { entryType: 'plunge', rampAngle: 3, rampLength: 0, leadInRadius: 0, leadOutRadius: 0, },
    params: { geometryId: 'g', loopIds: [], side, direction: 'climb', tabs: false },
  } as unknown as ContourWorkerPayload)
  const op = makeOp({ id, name: id, toolId: tool.id, toolpathMoves: moves })
  return { op, tool, feeds: resolveFeedrates(tool, op.feedrateOverride, machine.rapidRate), spindle: resolveSpindle(op, tool, machine), coolant: resolveCoolant(tool, machine), moves }
}
const POSTS = { GRBL: GRBL_CONFIG, GRBLHAL: GRBLHAL_CONFIG, UCCNC: UCCNC_CONFIG, LINUXCNC: LINUXCNC_CONFIG, GENERIC: GENERIC_CONFIG }
/** The plate's program from the row an operation cuts: the outline outside, the five top rims inside. */
function programs(geo: ImportedGeometry): Record<string, string> {
  const d = geo.modelBody!.display!
  const top = geo.boundingBox.max.z
  const rims = d.edgeIds!.filter((_, i) => {
    const pts: number[][] = []
    for (let v = d.edgeOffsets[i]; v < d.edgeOffsets[i + 1]; v++) pts.push([d.edgePositions[v * 3], d.edgePositions[v * 3 + 1], d.edgePositions[v * 3 + 2]])
    const [a, b] = [pts[0], pts[pts.length - 1]]
    return pts.every(p => Math.abs(p[2] - top) < 1e-6 && Math.abs(p[0]) < 20 && Math.abs(p[1]) < 20) && Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6
  })
  const outline = deriveModelBodyProfile(geo, PLACEMENTS).loops
  const outside = outline.reduce((a, b) => (Math.abs(b.area) > Math.abs(a.area) ? b : a))
  const holes = deriveModelBodyEdges(geo, rims, PLACEMENTS, modelEdgeChainDeriveOptions('contour_2d')).loops
  const ops = [contour('holes', holes, 'inner', top), contour('outside', [outside], 'outer', top)]
  return Object.fromEntries(Object.entries(POSTS).map(([n, c]) => [n, emitProgram({ machine, setup: { wcs: makeWcs(), operations: ops } }, c).lines.join('\n')]))
}
const sha = (t: string) => createHash('sha256').update(t).digest('hex').slice(0, 16)

let today: Record<string, string>
let todayKeyA: string
let todayKeyB: string
let fileBefore: string
let historyInput: Awaited<ReturnType<typeof configurationBodiesHeadless>>

beforeAll(async () => {
  await ensureClipperReady()
  resetDocumentHolder()
  setDocumentStorage(new InMemoryDocumentStorage())
  __setModelBodyHeadlessClientFactoryForTests(createLocalGeomService)
  useCamStore.getState().newProject()
  await stashPlate()
  const input = await configurationBodiesHeadless(ITEM)
  historyInput = input
  const history = buildModelBodyGeometry(input.live[0], input.derived[0], undefined, ITEM)
  expect(history.id).toBe(HISTORY_ROW)
  useCamStore.setState(s => ({
    toolLibrary: [tool],
    project: {
      ...s.project,
      modelItems: [{ id: ITEM, name: 'Plate', documentState: 'saved' }],
      modelItemPlacements: PLACEMENTS,
      geometry: [history],
      parts: [{
        id: ITEM, name: 'Plate', history: { modelItemId: ITEM }, params: [], revision: 0, defaultConfigurationId: 'long',
        configurations: [
          { id: 'long', name: 'Long', valueOverrides: {}, suppressedStepIds: [] },
          { id: 'thin', name: 'Thin', valueOverrides: { 'param:thick': '4' }, suppressedStepIds: [] },
        ],
      }],
      setups: [setup('s-a', 'Setup A', 'l-a', 'op-a'), setup('s-b', 'Setup B', 'l-b', 'op-b')],
      activeSetupId: 's-a',
    } as unknown as Project,
  }))
  today = programs(rowOf('s-a'))
  todayKeyA = inputsKey('s-a')
  expect(withGeneratorRevision('contour_2d', 2, () => inputsKey('s-a')), 'the Long operation\'s historical generation inputs at Contour revision 2').toBe('camgen-v4-abc004a63da3ddc2')
  todayKeyB = inputsKey('s-b')
  fileBefore = JSON.stringify(project())
}, 240_000)
afterAll(() => {
  __setModelBodyHeadlessClientFactoryForTests(null)
  resetDocumentHolder()
})

describe('B-05 slice 3b part 2: a placed copy cuts its configuration\'s saved rows', () => {
  it('(d) with no switched copy nothing changes: no configuration row, the same bytes', async () => {
    expect(withConfigurationRows(project()), 'the same project object').toBe(project())
    await refreshConfigurationRows()
    expect(JSON.stringify(project())).toBe(fileBefore)
    expect(project().geometry.some(g => g.configurationId !== undefined)).toBe(false)
  })

  it('switching Setup B to Thin builds Thin\'s rows; A posts today\'s program on all 5 posts, B another', async () => {
    expect(switchConfiguration(ITEM, 's-b', 'l-b', 'thin')).toBe(true)
    // until Thin's row lands, B's operation refuses by name rather than cut the history's row
    expect(configurationRowRefusal(project(), 's-b', opOf('s-b'))).toBe('Outside Setup B waits for the shape of Plate in Thin, which is not made yet. Generate again when it is ready.')
    await refreshConfigurationRows()
    const thin = project().geometry.find(g => g.id === THIN_ROW)!
    expect(thin, 'Thin\'s row, named by its configuration (c)').toBeDefined()
    expect(thin).toMatchObject({ configurationId: 'thin', modelItemId: ITEM })
    expect(project().geometry.map(g => g.id)).toEqual([HISTORY_ROW, THIN_ROW])
    expect(rowOf('s-a').id, 'A still cuts the history row').toBe(HISTORY_ROW)
    expect(rowOf('s-b').id, 'B cuts Thin').toBe(THIN_ROW)
    expect(configurationRowRefusal(project(), 's-b', opOf('s-b'))).toBeUndefined()
    expect(thin.boundingBox.max.z).toBeCloseTo(4, 3)
    expect(rowOf('s-a').boundingBox.max.z).toBeCloseTo(6, 3)

    const a = programs(rowOf('s-a'))
    const b = programs(rowOf('s-b'))
    for (const name of Object.keys(POSTS)) {
      console.log(`B-05 3b part 2 ${name}: Long ${sha(a[name])} (today ${sha(today[name])}), Thin ${sha(b[name])}`)
      expect(a[name], `${name}: Long is today's program`).toBe(today[name])
      expect(b[name], `${name}: Thin is another program`).not.toBe(today[name])
    }
    // (c) the fingerprint. Architect (ii): the operation that cuts the history row stays current
    // when Thin's row lands; B's inputs are not today's (its row is Thin's)
    expect(inputsKey('s-a'), '(ii) A stays current').toBe(todayKeyA)
    expect(inputsKey('s-b')).not.toBe(todayKeyB)
    // (f) the file growth for two configurations of the plate
    const after = JSON.stringify(project())
    const pretty = (text: string) => JSON.stringify(JSON.parse(text), null, 2).length
    console.log(`B-05 3b part 2 file growth, NEMA17 plate Long + Thin: ${after.length - fileBefore.length} bytes compact (${fileBefore.length} -> ${after.length}), ${pretty(after) - pretty(fileBefore)} bytes pretty`)
    expect(after.length - fileBefore.length).toBeGreaterThan(JSON.stringify(thin).length)
  }, 240_000)

  it('(b) a value edit makes the rows stale (refused by name), rebuilds them, and changes the operation\'s inputs', async () => {
    const before = inputsKey('s-b')
    const beforeRow = rowOf('s-b')
    setOverride(ITEM, 'thin', 'param:thick', '3')
    expect(configurationRowRefusal(project(), 's-b', opOf('s-b')), 'stale rows are never cut').toMatch(/waits for the shape of Plate in Thin/)
    await refreshConfigurationRows()
    expect(configurationRowRefusal(project(), 's-b', opOf('s-b'))).toBeUndefined()
    expect(rowOf('s-b').id).toBe(THIN_ROW)
    expect(rowOf('s-b').boundingBox.max.z).toBeCloseTo(3, 3)
    // P1-97: CAM refinement keeps the configured thickness, not the base 6 mm.
    const configuration = project().parts!.find(part => part.id === ITEM)!.configurations.find(c => c.id === 'thin')!
    const camMesh = await acquireModeledPartMesh(rowOf('s-b'), 0.05, 'Scallop 3D', documentConfigurationOf(configuration))
    expect(camMesh.bounds.max[2] - camMesh.bounds.min[2]).toBeCloseTo(3, 3)
    expect(rowOf('s-b').configurationKey).not.toBe(beforeRow.configurationKey)
    expect(inputsKey('s-b'), '(i) the operation that cuts the rebuilt row goes Outdated').not.toBe(before)
    expect(inputsKey('s-a'), '(ii) the operation on the history row stays current').toBe(todayKeyA)
  }, 240_000)

  it('Architect ruling 1: history rows reconcile and repair byte-identically with a configuration row present', () => {
    const withThin = project().geometry
    expect(withThin.map(g => g.id)).toEqual([HISTORY_ROW, THIN_ROW])
    const without = withThin.filter(g => g.configurationId === undefined)
    const a = reconcileModelBodies(withThin, historyInput)
    const b = reconcileModelBodies(without, historyInput)
    expect(JSON.stringify(a.geometry.filter(g => g.configurationId === undefined)), 'the history rows, byte for byte').toBe(JSON.stringify(b.geometry))
    expect(a.geometry.find(g => g.id === THIN_ROW), 'Thin\'s row passes through untouched').toBe(withThin[1])
    expect({ ...a, geometry: undefined, removedRows: [...a.removedRows] }).toEqual({ ...b, geometry: undefined, removedRows: [...b.removedRows] })
    // a dangling binding (an old leaf id of the plate) repairs to the history row, never to Thin's
    const dangling = (geometry: ImportedGeometry[]) => ({
      ...project(), geometry,
      setups: project().setups.map(st => ({ ...st, operations: st.operations.map(o => ({ ...o, params: { ...o.params, geometryId: `modelbody:${ITEM}:OLD-LEAF` } })) })),
    }) as Project
    const index = [{ modelItemId: ITEM, lineageByBodyId: new Map([['OLD-LEAF', PLATE], [PLATE, PLATE]]) }]
    const ra = repairDanglingModelBodyBindings(dangling(withThin), index)
    const rb = repairDanglingModelBodyBindings(dangling(without), index)
    expect(ra.repairs).toEqual(rb.repairs)
    expect(ra.repairs.map(r => r.toGeometryId)).toEqual([HISTORY_ROW, HISTORY_ROW])
    expect(JSON.stringify(ra.project.setups)).toBe(JSON.stringify(rb.project.setups))
    expect(JSON.stringify(ra.project.geometry.filter(g => g.configurationId === undefined))).toBe(JSON.stringify(rb.project.geometry))
  })

  it('(a) switching the last copy away removes the rows in the same write; Undo brings them back', () => {
    const undoDepth = () => (useCamStore.getState() as unknown as { history?: { past?: unknown[] } }).history?.past?.length
    const depth = undoDepth()
    expect(switchConfiguration(ITEM, 's-b', 'l-b', 'long')).toBe(true)
    expect(project().geometry.map(g => g.id), 'gone in the same write').toEqual([HISTORY_ROW])
    expect(rowOf('s-b').id, 'B points back at the history row').toBe(HISTORY_ROW)
    if (depth !== undefined) expect(undoDepth()).toBe(depth + 1)
    useCamStore.getState().undo()
    expect(project().geometry.map(g => g.id)).toEqual([HISTORY_ROW, THIN_ROW])
    expect(rowOf('s-b').id).toBe(THIN_ROW)
  })

  it('(a) deleting the configuration removes its rows in the same write', () => {
    expect(rowOf('s-b').id).toBe(THIN_ROW)
    expect(deleteConfiguration(ITEM, 'thin')).toBe(true)
    expect(project().geometry.map(g => g.id)).toEqual([HISTORY_ROW])
    expect(rowOf('s-b').id).toBe(HISTORY_ROW)
    expect(project().geometry.some(g => g.configurationId !== undefined)).toBe(false)
  })

  it('a setup that places the part in two configurations refuses its operation by name', () => {
    const p = project()
    const two = withConfigurationRows({
      ...p,
      parts: [{ ...p.parts![0], configurations: [...p.parts![0].configurations, { id: 'thin', name: 'Thin', valueOverrides: { 'param:thick': '4' }, suppressedStepIds: [] }] }],
      setups: p.setups.map(s => (s.id !== 's-a' ? s : { ...s, partLinks: [...s.partLinks!, { ...s.partLinks![0], id: 'l-a2', configurationId: 'thin' }] })),
    })
    expect(configurationRowRefusal(two, 's-a', two.setups[0].operations[0]))
      .toBe('Outside Setup A cuts Plate, which this setup places in more than one configuration. Put its copies in one configuration, or place them in separate setups.')
  })
})
