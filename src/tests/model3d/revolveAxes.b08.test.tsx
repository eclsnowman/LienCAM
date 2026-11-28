// @vitest-environment jsdom
//
// B-08 (workflow review rank 12): Revolve only turned about world Z. A rectangle sketched on XY could
// not be revolved at all: the Axis list held World Z only, Apply was grey, and the refusal floated a
// second dialog with its own Cancel/OK over the panel. Now Revolve turns about world X, Y or Z, a line
// of the sketch, or a construction axis; it starts on an axis the profile can turn about; the left
// list's axis rows pick the axis; and a refusal is the card's, so the dialog stays behind it.
//
// The axis is read by one resolver (revolveAxisLine) in both replays: the part editor's and the
// headless one CAM uses. A revolve saved before this (no axisRef) replays exactly as it did.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { RevolveDialog } from '../../components/model3d/dialogs'
import { getRunningCard } from '../../components/model3d/runtime/runningCard'
import { CommandHistory, FeatureDag } from '../../doc'
import { createLocalGeomService, type GeomClient } from '../../geom'
import type { OpResult, RevolveRequest } from '../../geom/geom-service'
import { resetDocumentHolder, stashLoadedDocument } from '../../doc/documentHolder'
import { BASE_PLANE_XY_NODE_ID, BASE_PLANE_XZ_NODE_ID } from '../../doc/genesis'
import { finalizeSeedArchive, newSeededModelDag } from '../../doc/seedModelArchive'
import type { Sketch, SketchEntity } from '../../lib/sketch/sketcher'
import { __setModelBodyHeadlessClientFactoryForTests, resolveModelReferencesHeadless } from '../../lib/cam/modelBodyHoleRecognition'
import { revolveAxisLine } from '../../sketch3d'

afterEach(cleanup)

const XY = { origin: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 0, z: 1 }, xDir: { x: 1, y: 0, z: 0 } }

/** A sketch node on XY with a profile region and a centreline along local Y at x = 5. */
function xySketchDag(): FeatureDag {
  const dag = new FeatureDag()
  dag.insertNode({
    id: 'SK1', kind: 'sketch',
    payload: {
      name: 'Sketch SK1',
      regions: [{ sketchId: 'SK1', plane: XY, loops: [] }],
      sketch: { entities: [
        { id: 'r0', kind: 'line', construction: false, start: { x: 10, y: 0 }, end: { x: 30, y: 0 } },
        { id: 'cl', kind: 'line', construction: true, start: { x: 5, y: 0 }, end: { x: 5, y: 10 } },
      ] },
    },
  })
  return dag
}

function dialog(dag: FeatureDag) {
  const history = new CommandHistory(dag)
  render(<RevolveDialog dag={dag} history={history} mode="create" sketchOptions={[{ id: 'SK1', label: 'Sketch SK1' }]} onApplied={() => {}} onClose={() => {}} />)
  return history
}

const axisSelect = () => screen.getByTestId('revolve-axis') as HTMLSelectElement
const apply = () => screen.getByTestId('dialog-shell-apply') as HTMLButtonElement

describe('B-08: the axis a revolve turns about', () => {
  it('a revolve saved before (no axisRef) still turns about world Z, or about its axis datum', () => {
    const dag = xySketchDag()
    expect(revolveAxisLine(dag, {})).toEqual({ ok: true, axis: { origin: { x: 0, y: 0, z: 0 }, dir: { x: 0, y: 0, z: 1 } } })
    dag.insertNode({ id: 'datum:A1', kind: 'datum', payload: {
      datumType: 'axis', payloadSchema: 1, name: 'Axis 1', definition: { kind: 'edge', flip: false },
      lastGoodAxis: { origin: { x: 1, y: 2, z: 3 }, dir: { x: 0, y: 1, z: 0 }, length: 40 },
    } })
    expect(revolveAxisLine(dag, { axisDatumId: 'datum:A1' })).toEqual({ ok: true, axis: { origin: { x: 1, y: 2, z: 3 }, dir: { x: 0, y: 1, z: 0 } } })
  })

  it('world X and Y, and a sketch line as a world line', () => {
    const dag = xySketchDag()
    expect(revolveAxisLine(dag, { axisRef: { kind: 'world', axis: 'x' } })).toMatchObject({ ok: true, axis: { dir: { x: 1, y: 0, z: 0 } } })
    expect(revolveAxisLine(dag, { axisRef: { kind: 'world', axis: 'y' } })).toMatchObject({ ok: true, axis: { dir: { x: 0, y: 1, z: 0 } } })
    expect(revolveAxisLine(dag, { axisRef: { kind: 'sketch-line', sketchId: 'SK1', lineId: 'cl' } }))
      .toEqual({ ok: true, axis: { origin: { x: 5, y: 0, z: 0 }, dir: { x: 0, y: 1, z: 0 } } })
    expect(revolveAxisLine(dag, { axisRef: { kind: 'sketch-line', sketchId: 'SK1', lineId: 'gone' } }).ok).toBe(false)
  })
})

describe('B-08: the Revolve dialog on an XY sketch', () => {
  it('offers X, Y, Z and the sketch lines, starts on an axis it can turn about, and Apply is on', () => {
    const dag = xySketchDag()
    const history = dialog(dag)
    const labels = [...axisSelect().options].map((o) => o.text)
    expect(labels).toEqual(expect.arrayContaining(['World X', 'World Y', 'World Z', 'Sketch line 1', 'Centreline 2']))
    // before the fix: World Z only, Apply grey
    expect(axisSelect().value).toBe('world:y')
    expect(apply().disabled).toBe(false)
    fireEvent.click(apply())
    const node = dag.getNode('F1')
    expect(node?.payload).toMatchObject({ opType: 'revolve', sketchId: 'SK1', axisRef: { kind: 'world', axis: 'y' } })
    expect(node?.consumes).toEqual(['SK1'])
    expect(history).toBeDefined()
  })

  it('the centreline is an axis, saved by its sketch and line', () => {
    const dag = xySketchDag()
    dialog(dag)
    fireEvent.change(axisSelect(), { target: { value: 'line:cl' } })
    fireEvent.click(apply())
    expect(dag.getNode('F1')?.payload.axisRef).toEqual({ kind: 'sketch-line', sketchId: 'SK1', lineId: 'cl' })
    expect(dag.getNode('F1')?.consumes).toEqual(['SK1'])
  })

  it('World Z across the profile: the card says why and keeps the dialog behind it', () => {
    const dag = xySketchDag()
    dialog(dag)
    fireEvent.change(axisSelect(), { target: { value: 'world:z' } })
    expect(apply().disabled).toBe(true)
    const card = getRunningCard()
    expect(card?.applyBlocked).toBe('sketch-and-model-workbench:RevolveDialog.axisLiesAcrossProfile')
    // before the fix: true, so the floating dialog with a second Cancel/OK came up
    expect(card?.needsDialog).toBe(false)
  })

  it('the card takes the axis a left-list axis row sends', () => {
    const dag = xySketchDag()
    dialog(dag)
    act(() => { getRunningCard()?.setField('axis', 'world:x') })
    expect(axisSelect().value).toBe('world:x')
  })

  it('a profile Z can turn about keeps World Z and saves no axis field (as every revolve before)', () => {
    const dag = new FeatureDag()
    dag.insertNode({ id: 'SK1', kind: 'sketch', payload: { name: 'Sketch SK1', regions: [{ sketchId: 'SK1', plane: { origin: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: -1, z: 0 }, xDir: { x: 1, y: 0, z: 0 } }, loops: [] }] } })
    dialog(dag)
    expect(axisSelect().value).toBe('world:z')
    fireEvent.click(apply())
    const payload = dag.getNode('F1')?.payload ?? {}
    expect('axisRef' in payload).toBe(false)
    expect('axisDatumId' in payload).toBe(false)
  })
})

// ---- the headless replay CAM uses: the shipped kernel, the request captured at its boundary ----

const sketchOf = (entities: SketchEntity[]): Sketch =>
  ({ id: 'S1', layers: [{ id: 'L1', name: 'Layer 1', color: '#4fc3f7', lineLook: 'solid', visible: true, locked: false }], currentLayerId: 'L1', entities, constraints: [], dimensions: [], solveStatus: null }) as Sketch

/** A 20 x 20 square from x = 10 to 30, y = 0 to 20, in sketch-local coordinates. */
const square: SketchEntity[] = [
  { id: 'r0', kind: 'line', construction: false, start: { x: 10, y: 0 }, end: { x: 30, y: 0 } },
  { id: 'r1', kind: 'line', construction: false, start: { x: 30, y: 0 }, end: { x: 30, y: 20 } },
  { id: 'r2', kind: 'line', construction: false, start: { x: 30, y: 20 }, end: { x: 10, y: 20 } },
  { id: 'r3', kind: 'line', construction: false, start: { x: 10, y: 20 }, end: { x: 10, y: 0 } },
  { id: 'cl', kind: 'line', construction: true, start: { x: 0, y: 0 }, end: { x: 0, y: 20 } },
] as SketchEntity[]

let built: { req: RevolveRequest; volume: number | undefined } | null = null
function capturingClient(): GeomClient {
  const client = createLocalGeomService()
  const makeRevolve = client.makeRevolve.bind(client)
  client.makeRevolve = async (req: RevolveRequest): Promise<OpResult> => {
    const r = await makeRevolve(req)
    built = { req: structuredClone({ ...req, profile: undefined }) as unknown as RevolveRequest, volume: r.ok && r.body !== undefined ? (await client.measure(r.body, 'volume')).value : undefined }
    return r
  }
  return client
}

async function replay(plane: string, axis: Record<string, unknown>): Promise<string | undefined> {
  const dag = newSeededModelDag()
  dag.insertNode({ id: 'sketch3d:S1', kind: 'sketch', consumes: [plane], refs: [], payload: { sketch: sketchOf(square), planeNodeId: plane } })
  dag.insertNode({ id: 'F1', kind: 'feature', consumes: ['sketch3d:S1'], refs: [], payload: {
    opType: 'revolve', sketchId: 'sketch3d:S1', profileSelector: { kind: 'whole-sketch' }, angleDeg: 360, name: 'Revolve F1', ...axis,
  } })
  stashLoadedDocument(finalizeSeedArchive(dag))
  built = null
  try {
    await resolveModelReferencesHeadless('legacy', new Map([['F1', []]]))
    return undefined
  } catch (err) {
    return err instanceof Error ? err.message : String(err)
  }
}

describe('B-08: the headless replay (CAM) turns about the same axis', () => {
  beforeEach(() => { resetDocumentHolder(); __setModelBodyHeadlessClientFactoryForTests(capturingClient) })
  afterEach(() => { __setModelBodyHeadlessClientFactoryForTests(null); resetDocumentHolder() })

  it('a revolve saved before (no axis field) sends world Z through the origin, as it always did', async () => {
    expect(await replay(BASE_PLANE_XZ_NODE_ID, {})).toBeUndefined()
    expect(built?.req.axis).toEqual({ origin: { x: 0, y: 0, z: 0 }, dir: { x: 0, y: 0, z: 1 } })
    expect(built?.volume).toBeCloseTo(Math.PI * (30 ** 2 - 10 ** 2) * 20, 3)
  }, 120_000)

  it('an XY square about world Y is the ring the formula gives', async () => {
    expect(await replay(BASE_PLANE_XY_NODE_ID, { axisRef: { kind: 'world', axis: 'y' } })).toBeUndefined()
    expect(built?.req.axis).toEqual({ origin: { x: 0, y: 0, z: 0 }, dir: { x: 0, y: 1, z: 0 } })
    expect(built?.volume).toBeCloseTo(Math.PI * (30 ** 2 - 10 ** 2) * 20, 3)
  }, 120_000)

  it('about its own centreline', async () => {
    expect(await replay(BASE_PLANE_XY_NODE_ID, { axisRef: { kind: 'sketch-line', sketchId: 'sketch3d:S1', lineId: 'cl' } })).toBeUndefined()
    expect(built?.req.axis.dir).toEqual({ x: 0, y: 1, z: 0 })
    expect(built?.volume).toBeCloseTo(Math.PI * (30 ** 2 - 10 ** 2) * 20, 3)
  }, 120_000)
})
