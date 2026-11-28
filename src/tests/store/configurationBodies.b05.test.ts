// @vitest-environment jsdom
//
// B-05 slice 3b, Architect conditions: "the headless body maker must be the same body pipeline
// syncModelBodies uses" and "for the default configuration, headless rows equal live workbench rows
// byte-for-byte on the NEMA17 plate".
//
//   PIN 1: mount the REAL SolidsWorkbenchPage on the NEMA17 plate document and spy the exact
//   ModelBodySyncInput it hands syncModelBodies; run the configuration body maker headlessly on the
//   same document with no configuration; the two inputs are the same JSON, every byte (live list,
//   versions, stable ids, display buffers, edges - no seam edge on either side).
//   PIN 2: in configuration "Thin" (thick = 4 instead of 6) the maker builds the thinner plate, with
//   the same stable ids, so a pick re-points to the configuration's row by identity.
//   PIN 3: the stored document is untouched by either replay.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { createElement } from 'react'

const { SolidsWorkbenchPage } = await import('../../components/model3d')
const { createLocalGeomService } = await import('../../geom')
const { collectDocumentArchive, resetDocumentHolder, setDocumentStorage, stashLoadedDocument } = await import('../../doc/documentHolder')
const { InMemoryDocumentStorage } = await import('../../doc/persist')
const { BASE_PLANE_XY_NODE_ID } = await import('../../doc/genesis')
const { ElementMap, ParameterTable, RegenScheduler } = await import('../../doc')
const { finalizeSeedArchive, newSeededModelDag } = await import('../../doc/seedModelArchive')
const { useCamStore } = await import('../../store')
const { configurationBodiesHeadless } = await import('../../store/configurationBodies')
const { __setModelBodyHeadlessClientFactoryForTests } = await import('../../lib/cam/modelBodyHoleRecognition')
const { createFakeSceneRuntime } = await import('../model3d/fakeSceneRuntime')
const { nema17Plate } = await import('../model3d/nema17Plate.fixture')

import type { SolidsWorkbenchHooks } from '../../components/model3d'
import type { CreateSceneRuntime } from '../../components/model3d/sceneRuntime'
import type { ModelBodySyncInput } from '../../lib/cam/modelBodyAdapter'

const fakeSceneRuntime: CreateSceneRuntime = () => createFakeSceneRuntime()
const SKETCH = 'sketch3d:NEMA17'
const PLATE = 'PLATE-EXTRUDE'

/** The NEMA17 plate: the motor-plate sketch on XY, extruded `thick` (a parameter, 6 mm) as a new body. */
async function stashPlate(): Promise<Uint8Array> {
  const dag = newSeededModelDag()
  const table = new ParameterTable(dag, new RegenScheduler(dag, new ElementMap()))
  await table.setExpression('thick', '6')
  dag.insertNode({ id: SKETCH, kind: 'sketch', consumes: [BASE_PLANE_XY_NODE_ID], refs: [], payload: { name: 'Plate', sketch: nema17Plate(undefined), planeNodeId: BASE_PLANE_XY_NODE_ID } })
  dag.insertNode({
    id: PLATE, kind: 'feature', consumes: [SKETCH, 'param:thick'], refs: [],
    payload: { opType: 'extrude', name: 'Plate', sketchId: SKETCH, profileSelector: { kind: 'whole-sketch' }, distance: 6, expressions: { distance: 'thick' }, direction: 'up', boolMode: 'newBody' },
  })
  const bytes = finalizeSeedArchive(dag)
  stashLoadedDocument(bytes)
  return new Uint8Array(collectDocumentArchive()!)
}

function hooks(): SolidsWorkbenchHooks {
  const h = window.__solidsWorkbenchHooks
  if (h === undefined) throw new Error('__solidsWorkbenchHooks not installed')
  return h
}

const zTop = (input: ModelBodySyncInput) => input.derived[0].display.bbox.max[2]

beforeEach(() => {
  resetDocumentHolder()
  setDocumentStorage(new InMemoryDocumentStorage())
  useCamStore.getState().newProject()
  __setModelBodyHeadlessClientFactoryForTests(createLocalGeomService)
})
afterEach(() => {
  cleanup()
  __setModelBodyHeadlessClientFactoryForTests(null)
  resetDocumentHolder()
})

describe('B-05 slice 3b: one body pipeline for the live view and the configurations', () => {
  it('PIN 1: the default configuration\'s headless rows are the live workbench\'s rows, byte for byte', async () => {
    const stored = await stashPlate()
    const captured: ModelBodySyncInput[] = []
    const original = useCamStore.getState().syncModelBodies
    useCamStore.setState({ syncModelBodies: (input: ModelBodySyncInput) => { captured.push(input); original(input) } })
    render(createElement(SolidsWorkbenchPage, { createClient: createLocalGeomService, createSceneRuntime: fakeSceneRuntime }))
    await waitFor(() => expect(screen.getByTestId('solids-workbench-status').textContent).toMatch(/ready/i), { timeout: 30_000 })
    await waitFor(() => expect(window.__solidsWorkbenchHooks).not.toBeUndefined(), { timeout: 30_000 })
    await hooks().fullResync([PLATE])
    await waitFor(() => expect(captured.some(i => i.derived.length === 1)).toBe(true), { timeout: 30_000 })
    const live = captured.find(i => i.derived.length === 1)!
    useCamStore.setState({ syncModelBodies: original })
    cleanup()

    const headless = await configurationBodiesHeadless(live.modelItemId ?? 'legacy')
    expect(headless.live).toEqual([{ bodyId: PLATE, lineageId: PLATE, name: 'Plate' }])
    expect(zTop(headless)).toBeCloseTo(6, 6)
    // Byte for byte: the live list, version, face ids, triangle mesh, box and every edge. Both sides
    // tessellate into the Model screen's cache, which drops seam edges by the kernel's own seam
    // flag, so no round hole's seam is ever a row edge (and so never a pick or chain candidate).
    expect(JSON.stringify(headless), 'same JSON, every byte').toBe(JSON.stringify(live))
    expect(headless.derived[0].stableIds.some(id => id.includes('seam#')), 'no seam edge in the rows').toBe(false)
    expect(Buffer.from(collectDocumentArchive()!).equals(Buffer.from(stored)), 'the stored document is untouched').toBe(true)
  }, 240_000)

  it('PIN 2: another configuration builds its own shape with the same stable ids, and writes nothing back', async () => {
    const stored = await stashPlate()
    const plain = await configurationBodiesHeadless('legacy')
    const thin = await configurationBodiesHeadless('legacy', { name: 'Thin', expressions: { thick: '4' }, suppressedStepIds: [] })
    expect(zTop(plain)).toBeCloseTo(6, 6)
    expect(zTop(thin)).toBeCloseTo(4, 6)
    expect(thin.live).toEqual(plain.live)
    expect([...thin.derived[0].stableIds].sort(), 'picks re-point by identity').toEqual([...plain.derived[0].stableIds].sort())
    expect(JSON.stringify(thin.derived[0].display), 'and the shape differs').not.toBe(JSON.stringify(plain.derived[0].display))
    expect(Buffer.from(collectDocumentArchive()!).equals(Buffer.from(stored))).toBe(true)
  }, 240_000)

  it('PIN 3: a configuration that switches off the only body refuses nothing silently: no live body, no rows', async () => {
    await stashPlate()
    const off = await configurationBodiesHeadless('legacy', { name: 'Blank', expressions: {}, suppressedStepIds: [PLATE] })
    expect(off.live).toEqual([])
    expect(off.derived).toEqual([])
  }, 240_000)
  it('PIN 4: a configuration that changes a sketch size builds that outline (a dimension formula "=w")', async () => {
    const dag = newSeededModelDag()
    const table = new ParameterTable(dag, new RegenScheduler(dag, new ElementMap()))
    await table.setExpression('w', '42.3')
    dag.insertNode({ id: SKETCH, kind: 'sketch', consumes: [BASE_PLANE_XY_NODE_ID, 'param:w'], refs: [], payload: { name: 'Plate', sketch: nema17Plate('=w'), planeNodeId: BASE_PLANE_XY_NODE_ID } })
    dag.insertNode({
      id: PLATE, kind: 'feature', consumes: [SKETCH], refs: [],
      payload: { opType: 'extrude', name: 'Plate', sketchId: SKETCH, profileSelector: { kind: 'whole-sketch' }, distance: 6, direction: 'up', boolMode: 'newBody' },
    })
    stashLoadedDocument(finalizeSeedArchive(dag))
    const stored = new Uint8Array(collectDocumentArchive()!)
    const plain = await configurationBodiesHeadless('legacy')
    const wide = await configurationBodiesHeadless('legacy', { name: 'Wide', expressions: { w: '50' }, suppressedStepIds: [] })
    const width = (input: ModelBodySyncInput) => input.derived[0].display.bbox.max[0] - input.derived[0].display.bbox.min[0]
    expect(width(plain)).toBeCloseTo(42.3, 4)
    expect(width(wide), 'the sketch is re-solved to the configuration\'s width').toBeCloseTo(50, 4)
    expect([...wide.derived[0].stableIds].sort()).toEqual([...plain.derived[0].stableIds].sort())
    expect(Buffer.from(collectDocumentArchive()!).equals(Buffer.from(stored)), 'the stored document is untouched').toBe(true)
  }, 240_000)
})

