// @vitest-environment jsdom
//
// WO-3245: Model > Modify > Mirror with "New body" on the mounted Model screen
// and the REAL geometry kernel. The route is the application's own: rail
// button -> MirrorDialog (Keep the original) -> createFeatureCommand ->
// handleDialogApplied's regen -> makeReplayExecutor's bodyTransform branch ->
// src/doc/features/bodyTransform.ts -> transformBody(identity 'copy'), and the
// body census every row/pick/export/CAM surface reads (bodyLineage.ts, which
// asks src/doc/features/bodyDependencies.ts what a copy replaces).
//
// The block (WO-3175 analytic oracle): [0,10]x[0,6]x[0,4] = 240 mm3 minus the
// notch [0,2]x[0,3]x[0,2] = 12 mm3 -> 228 mm3. (The oracle's notch sits at
// z 2..4; this rectangle-sketch fixture can only start at z=0, so the notch
// is its z-mirror: same volume, same x bounds.) Mirrored as a copy in an
// Offset Plane 20 mm off YZ (x=20): the original stays at x 0..10 and the copy
// spans x 30..40, both 228 mm3. Coordinates are the kernel's own face
// centroids and volumes, never triangle counts.

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { waitForLoadedModel3d as waitFor } from './loadTolerantWaitFor'
import { createFakeSceneRuntime } from './fakeSceneRuntime'
import { stubCanvas2d } from './stubCanvas2d'
import { mintRectangleSketch } from './mintRectangleSketch'
import type { SolidsWorkbenchHooks } from '../../components/model3d'
import type { ImportedGeometry } from '../../types'

// In-memory localStorage shim BEFORE importing the store (persist()), the same
// shape SolidsWorkbenchPage.camModelBodies.test.tsx uses.
const mem = new Map<string, string>()
const memStorage: Storage = {
  get length() { return mem.size },
  clear: () => mem.clear(),
  getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
  key: (i: number) => Array.from(mem.keys())[i] ?? null,
  removeItem: (k: string) => { mem.delete(k) },
  setItem: (k: string, v: string) => { mem.set(k, String(v)) },
}
Object.defineProperty(globalThis, 'localStorage', { value: memStorage, configurable: true })

const { SolidsWorkbenchPage, currentBodyOwnerForRenderedHit } = await import('../../components/model3d/SolidsWorkbenchPage')
const { createLocalGeomService } = await import('../../geom')
const { createFeatureCommand } = await import('../../components/model3d/dialogs/createFeatureCommand')
const { planFeatureDelete } = await import('../../components/model3d/tree/featureDelete')
const { CompositeCommand, InsertNodeCommand, RemoveNodeCommand, SetSuppressedCommand } = await import('../../doc')
const { createDocumentArchive, loadDocumentArchive } = await import('../../doc/persist')
const { buildOffsetPlaneDatumNodeInput } = await import('../../sketch3d/datumPlane')
const { BASE_PLANE_YZ_NODE_ID } = await import('../../doc/genesis')
const { liveBodyFeatureIds, projectBodyLineages, bodyFeatureIds } = await import('../../components/model3d/bodyLineage')
const { useCamStore } = await import('../../store')
type GeomClient = import('../../geom').GeomClient
type OpResult = import('../../geom/geom-service').OpResult
type TransformBodyRequest = import('../../geom/geom-service').TransformBodyRequest

afterEach(cleanup)
let restoreCanvas2d: (() => void) | null = null
beforeEach(() => { restoreCanvas2d = stubCanvas2d() })
afterEach(() => { restoreCanvas2d?.(); restoreCanvas2d = null })

function hooks(): SolidsWorkbenchHooks {
  const value = window.__solidsWorkbenchHooks
  if (value === undefined) throw new Error('__solidsWorkbenchHooks not installed')
  return value
}

const transformCalls: TransformBodyRequest[] = []
/** Fix round 3: while set, the kernel refuses every transform by name. */
let refuseTransform = false
function realClient(): GeomClient {
  const client = createLocalGeomService()
  const transformBody = client.transformBody!.bind(client)
  client.transformBody = async (req: TransformBodyRequest): Promise<OpResult> => {
    transformCalls.push(req)
    if (refuseTransform) return { ok: false, diagnostics: [{ code: 'KERNEL_OP_FAILED', severity: 'error', params: { reason: 'test: the kernel refused this transform' } }] }
    return transformBody(req)
  }
  return client
}

const PLANE = 'datum:OP1'

/** F1 = the 10x6x4 block, F2 = F1 minus the 2x3x2 notch (228 mm3), OP1 = x=20. */
async function bootWithNotchedBlock(): Promise<void> {
  transformCalls.length = 0
  useCamStore.getState().newProject()
  render(<SolidsWorkbenchPage createClient={realClient} createSceneRuntime={createFakeSceneRuntime} />)
  await waitFor(() => expect(screen.getByTestId('solids-workbench-status').textContent).toMatch(/ready/i), { timeout: 30_000 })
  await mintRectangleSketch({ id: 'SK1', offset: 0, width: 10, height: 6 })
  hooks().history.execute(createFeatureCommand(hooks().dag, {
    id: 'F1', kind: 'feature', consumes: ['SK1'],
    payload: { opType: 'extrude', sketchId: 'SK1', distance: 4, direction: 'up', boolMode: 'newBody', name: 'Block' },
  }))
  await hooks().fullResync(['F1'])
  await mintRectangleSketch({ id: 'SK2', offset: 0, width: 2, height: 3 })
  hooks().history.execute(createFeatureCommand(hooks().dag, {
    id: 'F2', kind: 'feature', consumes: ['SK2', 'F1'],
    payload: { opType: 'extrude', sketchId: 'SK2', distance: 2, direction: 'up', boolMode: 'remove', targetFeatureId: 'F1', name: 'Notch' },
  }))
  await hooks().fullResync(['F2'])
  const { nodeId, input } = buildOffsetPlaneDatumNodeInput({ id: 'OP1', parentPlaneNodeId: BASE_PLANE_YZ_NODE_ID, distance: 20 })
  expect(nodeId).toBe(PLANE)
  hooks().history.execute(new InsertNodeCommand(input))
  await hooks().fullResync([PLANE])
  await waitFor(() => expect(hooks().getBodyHandle('F2')).not.toBeUndefined(), { timeout: 30_000 })
  expect(await volume('F2')).toBeCloseTo(228, 6)
}

async function volume(featureId: string): Promise<number> {
  return (await hooks().client.measure(hooks().getBodyHandle(featureId)!, 'volume')).value
}

/** x extent of a body from its planar faces' exact centroids. */
async function xExtent(featureId: string): Promise<[number, number]> {
  const handle = hooks().getBodyHandle(featureId)
  expect(handle, `${featureId} has a body`).not.toBeUndefined()
  const snaps = await hooks().client.snapshotsFor(handle!)
  const xs = Object.values(snaps).filter((s) => s.type === 'plane').map((s) => s.centroid[0])
  return [Math.min(...xs), Math.max(...xs)]
}

async function faceIds(featureId: string): Promise<string[]> {
  return Object.keys(await hooks().client.snapshotsFor(hooks().getBodyHandle(featureId)!)).sort()
}

const exported = (): string[] => (hooks().getExportBodies?.() ?? []).map((b) => b.id).sort()
const liveIds = (): string[] => liveBodyFeatureIds(hooks().dag, (id) => hooks().getBodyHandle(id) !== undefined).sort()
const camRows = (): ImportedGeometry[] => useCamStore.getState().project.geometry.filter((g) => g.format === 'model')
const camRowColor = (bodyId: string): string | undefined =>
  camRows().find((g) => g.modelBody!.ref.bodyId === bodyId)?.color
const camRowRefs = (): Array<{ bodyId: string; lineageId: string | undefined }> =>
  camRows().map((g) => ({ bodyId: g.modelBody!.ref.bodyId, lineageId: g.modelBody!.ref.lineageId }))
    .sort((a, b) => a.bodyId.localeCompare(b.bodyId))

function selectValue(testId: string, value: string): void {
  fireEvent.change(screen.getByTestId(testId), { target: { value } })
}

/** Through the rail and the dialog: mirror F2 in OP1 as a New body -> F3. */
async function applyMirrorCopy(): Promise<void> {
  fireEvent.click(screen.getByTestId('workbench-mirror'))
  await waitFor(() => expect(screen.getByTestId('mirror-dialog')).toBeTruthy())
  expect(screen.getByTestId('mirror-result').textContent).toBe('Replace original')
  selectValue('mirror-body-select', 'F2')
  selectValue('mirror-plane-select', PLANE)
  fireEvent.click(screen.getByTestId('mirror-keep-original'))
  expect(screen.getByTestId('mirror-result').textContent).toBe('New body')
  await waitFor(() => expect(screen.getByTestId('mirror-preview-status').getAttribute('data-state')).toBe('ready'), { timeout: 30_000 })
  fireEvent.click(screen.getByTestId('dialog-shell-apply'))
  await waitFor(() => expect(hooks().getBodyHandle('F3')).not.toBeUndefined(), { timeout: 30_000 })
}

/** Reopen F3 in the dialog, set Keep the original, Apply. */
async function editMirrorKeepOriginal(keep: boolean): Promise<void> {
  const entry = hooks().editEntryFor('F3')
  expect(entry !== undefined && 'onEdit' in entry).toBe(true)
  if (entry !== undefined && 'onEdit' in entry) entry.onEdit()
  await waitFor(() => expect(screen.getByTestId('mirror-dialog')).toBeTruthy())
  const box = screen.getByTestId('mirror-keep-original') as HTMLInputElement
  if (box.checked !== keep) fireEvent.click(box)
  expect(screen.getByTestId('mirror-result').textContent).toBe(keep ? 'New body' : 'Replace original')
  fireEvent.click(screen.getByTestId('dialog-shell-apply'))
  await waitFor(() => expect(screen.queryByTestId('mirror-dialog')).toBeNull())
  await waitFor(() => expect(hooks().scheduler.statusOf('F3')).toBe('ok'), { timeout: 30_000 })
}

const PLANE2 = 'datum:OP2'

/** Fix round 3: an ordinary later feature on the kept ORIGINAL F2 -> F4. */
async function laterFeatureOnOriginal(kind: 'fillet' | 'hole' | 'pushPull'): Promise<void> {
  const handle = hooks().getBodyHandle('F2')!
  const snaps = await hooks().client.snapshotsFor(handle)
  const planeAt = (axis: 0 | 2, at: number): string => {
    const id = Object.keys(snaps).find((f) => snaps[f].type === 'plane' && Math.abs(snaps[f].centroid[axis] - at) < 1e-6)
    expect(id, `a planar face of F2 at ${'xyz'[axis]}=${at}`).toBeDefined()
    return id!
  }
  if (kind === 'fillet') {
    const edges = (await hooks().client.tessellate(handle, { deflection: 0.1, angularDeflection: 0.5 })).edgeIds
    const edge = edges.filter((id) => !id.includes('cap')).sort()[0]
    expect(edge, 'an edge of the original').toBeDefined()
    hooks().history.execute(createFeatureCommand(hooks().dag, {
      id: 'F4', kind: 'feature', consumes: ['F2'],
      payload: { opType: 'fillet', ownerId: 'F2', edges: [edge], radius: 0.5, propagateTangent: true, name: 'Fillet F4' },
    }))
  } else if (kind === 'hole') {
    const bottom = planeAt(2, 0)
    hooks().history.execute(createFeatureCommand(hooks().dag, {
      id: 'F4', kind: 'feature', consumes: ['F2'],
      payload: {
        opType: 'hole', ownerId: 'F2', faceId: bottom, points: [{ x: 6, y: 3, z: 0 }],
        style: { kind: 'simple', diameter: 1 }, depth: { kind: 'blind', distance: 2 },
        seed: { x: 6, y: 3, z: 0 }, normal: { x: 0, y: 0, z: -1 }, placement: { kind: 'single' }, name: 'Hole F4',
      },
    }))
  } else {
    const end = planeAt(0, 10)
    hooks().history.execute(createFeatureCommand(hooks().dag, {
      id: 'F4', kind: 'feature', consumes: ['F2'], refs: [{ id: end, kind: 'single-face' }],
      payload: { opType: 'pushPull', ownerId: 'F2', delta: 1, normal: { x: 1, y: 0, z: 0 }, name: 'Push/Pull F4' },
    }))
  }
  await hooks().fullResync(['F4'])
  await waitFor(() => expect(hooks().getBodyHandle('F4')).not.toBeUndefined(), { timeout: 30_000 })
  expect(hooks().scheduler.statusOf('F4')).toBe('ok')
}

/** Reopen F3 in the dialog, move it to OP2 (x=30), Apply. */
async function editMirrorPlane(): Promise<void> {
  const { nodeId, input } = buildOffsetPlaneDatumNodeInput({ id: 'OP2', parentPlaneNodeId: BASE_PLANE_YZ_NODE_ID, distance: 30 })
  expect(nodeId).toBe(PLANE2)
  hooks().history.execute(new InsertNodeCommand(input))
  await hooks().fullResync([PLANE2])
  const entry = hooks().editEntryFor('F3')
  expect(entry !== undefined && 'onEdit' in entry).toBe(true)
  if (entry !== undefined && 'onEdit' in entry) entry.onEdit()
  await waitFor(() => expect(screen.getByTestId('mirror-dialog')).toBeTruthy())
  expect(screen.getByTestId('mirror-result').textContent).toBe('New body')
  selectValue('mirror-plane-select', PLANE2)
  fireEvent.click(screen.getByTestId('dialog-shell-apply'))
  await waitFor(() => expect(screen.queryByTestId('mirror-dialog')).toBeNull())
  await waitFor(() => expect(hooks().dag.getNode('F3')!.payload).toMatchObject({ transform: { planeNodeId: PLANE2 } }))
  await waitFor(() => expect(['ok', 'failed']).toContain(hooks().scheduler.statusOf('F3')), { timeout: 30_000 })
}

describe('WO-3245: Mirror as a New body keeps the original and adds one independent body', () => {
  it('Apply makes two separately selectable 228 mm3 bodies; faces, rows, colour, hide and pick stay per body', async () => {
    await bootWithNotchedBlock()
    const sourceFaces = await faceIds('F2')
    // the source's colour, set before the copy exists, is not borrowed by it
    // through the body row's own colour control (the CAM row is its record)
    await waitFor(() => expect(screen.getByTestId('body-color-input-F2')).toBeTruthy())
    fireEvent.change(screen.getByTestId('body-color-input-F2'), { target: { value: '#ff0000' } })
    await waitFor(() => expect(camRowColor('F2')).toBe('#ff0000'))
    const before = hooks().history.size()

    await applyMirrorCopy()
    expect(hooks().history.size()).toBe(before + 1)
    expect(hooks().scheduler.statusOf('F3')).toBe('ok')
    const node = hooks().dag.getNode('F3')!
    expect(node.payload).toMatchObject({ opType: 'bodyTransform', version: 1, sourceBodyId: 'F2', transform: { kind: 'mirror', planeNodeId: PLANE }, result: 'copy' })
    expect([...node.consumes].sort()).toEqual(['F2', PLANE].sort())
    expect(transformCalls.at(-1)?.identity).toBe('copy')

    // two live bodies, each 228 mm3, original x 0..10, copy x 30..40
    expect(liveIds()).toEqual(['F2', 'F3'])
    expect(exported()).toEqual(['F2', 'F3'])
    expect(await volume('F2')).toBeCloseTo(228, 6)
    expect(await volume('F3')).toBeCloseTo(228, 6)
    expect(await xExtent('F2')).toEqual([0, 10])
    expect(await xExtent('F3')).toEqual([30, 40])
    expect(hooks().getBodyPresentationVisible('F2')).not.toBe(false)
    expect(hooks().getBodyPresentationVisible('F3')).not.toBe(false)

    // original face ids stay exact on the original; the copy's faces are
    // `<node>:PAT:i1:<source face>` and resolve on the copy
    expect(await faceIds('F2')).toEqual(sourceFaces)
    for (const id of sourceFaces) expect(hooks().map.resolve(id)).toMatchObject({ status: 'exact', boundTo: [id] })
    const copyFaces = sourceFaces.map((id) => `F3:PAT:i1:${id}`).sort()
    expect(await faceIds('F3')).toEqual(copyFaces)
    for (const id of copyFaces) expect(hooks().map.resolve(id)).toMatchObject({ status: 'exact', boundTo: [id] })

    // two body rows: the original keeps its lineage, the copy is its own
    expect(projectBodyLineages(hooks().dag, bodyFeatureIds(hooks().dag), liveIds())).toEqual([
      { bodyId: 'F2', lineageId: 'F1' },
      { bodyId: 'F3', lineageId: 'F3' },
    ])
    await waitFor(() => expect(camRowRefs()).toEqual([
      { bodyId: 'F2', lineageId: 'F1' },
      { bodyId: 'F3', lineageId: 'F3' },
    ]))

    // undo removes exactly the copy; redo brings back the same identity
    fireEvent.click(screen.getByTestId('workbench-undo'))
    await waitFor(() => expect(hooks().dag.getNode('F3')).toBeUndefined())
    await waitFor(() => expect(exported()).toEqual(['F2']))
    await waitFor(() => expect(camRowRefs()).toEqual([{ bodyId: 'F2', lineageId: 'F1' }]))
    fireEvent.click(screen.getByTestId('workbench-redo'))
    await waitFor(() => expect(hooks().getBodyHandle('F3')).not.toBeUndefined(), { timeout: 30_000 })
    expect(exported()).toEqual(['F2', 'F3'])
    expect(await faceIds('F3')).toEqual(copyFaces)
    await waitFor(() => expect(camRowRefs()).toEqual([
      { bodyId: 'F2', lineageId: 'F1' },
      { bodyId: 'F3', lineageId: 'F3' },
    ]))

    // colour: each body row has its own; the copy did not borrow the
    // original's red, and colouring the copy leaves the original red
    await waitFor(() => expect(screen.getByTestId('body-row-F3')).toBeTruthy())
    expect(hooks().appearanceStore.bodyColor('F2')).toEqual([1, 0, 0])
    expect(hooks().appearanceStore.bodyColor('F3')).toBeUndefined()
    expect(camRowColor('F3')).toBeUndefined()
    fireEvent.change(screen.getByTestId('body-color-input-F3'), { target: { value: '#0000ff' } })
    await waitFor(() => expect(camRowColor('F3')).toBe('#0000ff'))
    await hooks().fullResync(['F3'])
    expect(camRowColor('F2')).toBe('#ff0000')
    expect(hooks().appearanceStore.bodyColor('F2')).toEqual([1, 0, 0])
    expect(hooks().appearanceStore.bodyColor('F3')).toEqual([0, 0, 1])

    // hide the original from its row: the copy stays shown
    fireEvent.click(screen.getByTestId('body-visible-F2'))
    await waitFor(() => expect(hooks().getBodyPresentationVisible('F2')).toBe(false))
    expect(hooks().getBodyPresentationVisible('F3')).not.toBe(false)
    expect((screen.getByTestId('body-visible-F3') as HTMLInputElement).checked).toBe(true)
    fireEvent.click(screen.getByTestId('body-visible-F2'))
    await waitFor(() => expect(hooks().getBodyPresentationVisible('F2')).not.toBe(false))

    // pick: a hit on the retained history mesh of F1 belongs to the original,
    // never to the copy (the copy replaced nothing)
    expect(currentBodyOwnerForRenderedHit(hooks().dag, 'F1', liveIds())).toBe('F2')
    expect(currentBodyOwnerForRenderedHit(hooks().dag, 'F3', liveIds())).toBe('F3')
  }, 180_000)

  it('suppress the mirror exposes the source only; suppress the source takes the copy; delete the copy leaves the source', async () => {
    await bootWithNotchedBlock()
    await applyMirrorCopy()

    hooks().history.execute(new SetSuppressedCommand('F3', true))
    await hooks().fullResync(['F3'])
    await waitFor(() => expect(exported()).toEqual(['F2']))
    hooks().history.undo()
    await hooks().fullResync(['F3'])
    await waitFor(() => expect(exported()).toEqual(['F2', 'F3']), { timeout: 30_000 })

    // the notch suppressed: the block is the body again and the copy goes with it
    hooks().history.execute(new SetSuppressedCommand('F2', true))
    await hooks().fullResync(['F2'])
    expect(hooks().dag.isEffectivelySuppressed('F3')).toBe(true)
    await waitFor(() => expect(exported()).toEqual(['F1']))
    hooks().history.undo()
    await hooks().fullResync(['F2'])
    await waitFor(() => expect(exported()).toEqual(['F2', 'F3']), { timeout: 30_000 })

    // delete the copy: only the copy goes, the source keeps working
    const plan = planFeatureDelete(hooks().dag, 'F3')
    expect(plan.ok && [...plan.idsToRemove]).toEqual(['F3'])
    if (!plan.ok) return
    hooks().history.execute(new CompositeCommand(plan.removalOrder.map((id) => new RemoveNodeCommand(id))))
    await hooks().fullResync([])
    await waitFor(() => expect(exported()).toEqual(['F2']))
    expect(hooks().scheduler.statusOf('F2')).toBe('ok')
    expect(await volume('F2')).toBeCloseTo(228, 6)
    // delete the source: the existing dependent plan takes the copy with it
    hooks().history.undo()
    await hooks().fullResync(['F3'])
    await waitFor(() => expect(hooks().getBodyHandle('F3')).not.toBeUndefined(), { timeout: 30_000 })
    const sourcePlan = planFeatureDelete(hooks().dag, 'F2')
    expect(sourcePlan.ok && [...sourcePlan.idsToRemove].sort()).toEqual(['F2', 'F3'])
  }, 180_000)

  it('editing New body <-> Replace original removes and restores the same copy identity, also after reopen', async () => {
    await bootWithNotchedBlock()
    await applyMirrorCopy()
    const copyFaces = await faceIds('F3')

    // copy -> replace: one body, the reflection, carrying the original's lineage
    await editMirrorKeepOriginal(false)
    await waitFor(() => expect(exported()).toEqual(['F3']))
    expect(hooks().dag.getNode('F3')!.payload.result).toBe('replace')
    expect(await xExtent('F3')).toEqual([30, 40])
    expect(projectBodyLineages(hooks().dag, bodyFeatureIds(hooks().dag), liveIds())).toEqual([{ bodyId: 'F3', lineageId: 'F1' }])
    expect(hooks().getBodyPresentationVisible('F2')).toBe(false)

    // the document round-trips the mode
    const reopened = loadDocumentArchive(createDocumentArchive({ dag: hooks().dag, elementMapDeltas: [] })).dag
    expect(reopened.getNode('F3')!.payload.result).toBe('replace')

    // replace -> copy: the original is back beside the same copy identity
    await editMirrorKeepOriginal(true)
    await waitFor(() => expect(exported()).toEqual(['F2', 'F3']))
    expect(hooks().getBodyPresentationVisible('F2')).not.toBe(false)
    expect(await faceIds('F3')).toEqual(copyFaces)
    expect(await xExtent('F2')).toEqual([0, 10])
    expect(projectBodyLineages(hooks().dag, bodyFeatureIds(hooks().dag), liveIds())).toEqual([
      { bodyId: 'F2', lineageId: 'F1' },
      { bodyId: 'F3', lineageId: 'F3' },
    ])
    const again = loadDocumentArchive(createDocumentArchive({ dag: hooks().dag, elementMapDeltas: [] })).dag
    expect(again.getNode('F3')!.payload).toMatchObject({ result: 'copy', sourceBodyId: 'F2' })
  }, 180_000)

  // Fix round 3 (audit deepseek-41): keeping the original is so the operator
  // can keep working on it. A later fillet/hole/push-pull on the original
  // supersedes it in the live census, but the copy reads its source as it
  // stood at the copy's own position in history, so editing the Mirror (or a
  // reopen's full rebuild) still rebuilds the copy beside it.
  it.each(['fillet', 'hole', 'pushPull'] as const)('a %s on the kept original, then a Mirror edit: the copy rebuilds beside it', async (kind) => {
    await bootWithNotchedBlock()
    await applyMirrorCopy()
    await laterFeatureOnOriginal(kind)
    expect(liveIds()).toEqual(['F3', 'F4'])

    await editMirrorPlane()
    expect(hooks().scheduler.statusOf('F3')).toBe('ok')
    expect(hooks().scheduler.statusOf('F4')).toBe('ok')
    expect(liveIds()).toEqual(['F3', 'F4'])
    await waitFor(() => expect(exported()).toEqual(['F3', 'F4']))
    expect(await volume('F3')).toBeCloseTo(228, 6)
    expect(await xExtent('F3')).toEqual([50, 60])
    await waitFor(() => expect(screen.getByTestId('body-row-F3')).toBeTruthy())
    await waitFor(() => expect(camRows().map((g) => g.modelBody!.ref.bodyId).sort()).toEqual(['F3', 'F4']))

    // what a reopen runs: every node again, in topological order
    await hooks().fullResync(hooks().dag.nodeIds())
    expect(hooks().scheduler.statusOf('F3')).toBe('ok')
    expect(hooks().scheduler.statusOf('F4')).toBe('ok')
    expect(liveIds()).toEqual(['F3', 'F4'])
    expect(await volume('F3')).toBeCloseTo(228, 6)
    expect(await xExtent('F3')).toEqual([50, 60])
  }, 180_000)

  // Fix round 3: a refused replay of a copy never destroys the copy's last
  // good body - it is disposed only once its replacement exists.
  it('a New body copy whose replay refuses keeps its last good body', async () => {
    await bootWithNotchedBlock()
    await applyMirrorCopy()
    const good = hooks().getBodyHandle('F3')
    refuseTransform = true
    try {
      await hooks().fullResync(['F3'])
    } finally {
      refuseTransform = false
    }
    expect(hooks().scheduler.statusOf('F3')).toBe('failed')
    expect(hooks().getBodyHandle('F3')).toBe(good)
    expect(await volume('F3')).toBeCloseTo(228, 6)
    expect(await xExtent('F3')).toEqual([30, 40])
    expect(liveIds()).toEqual(['F2', 'F3'])
    expect(exported()).toEqual(['F2', 'F3'])
    expect(hooks().hasSceneMesh('F3')).toBe(true)
    expect(hooks().getBodyPresentationVisible('F3')).toBe(true)
    await waitFor(() => expect(screen.getByTestId('body-row-F3')).toBeTruthy())

    // the next good replay replaces it
    await hooks().fullResync(['F3'])
    expect(hooks().scheduler.statusOf('F3')).toBe('ok')
    expect(hooks().getBodyHandle('F3')).not.toBe(good)
    expect(await volume('F3')).toBeCloseTo(228, 6)
  }, 180_000)

  // The CAM body rows across a mode edit (granted src/lib/cam/modelBodyAdapter.ts
  // fix, fix round 3). reconcileModelBodies used to match a row by lineage and
  // then FALL BACK to its raw bodyId: after New body -> Replace original the
  // live set is [{F3, lineage F1}], the original's row matched by lineage F1
  // and the copy's row (lineage F3, gone) fell back to bodyId F3 - two rows
  // named body F3. Now a lineage row falls back only to a body of the same
  // lineage, and one body matches at most one row.
  it('a mode edit keeps one CAM row per body', async () => {
    await bootWithNotchedBlock()
    await applyMirrorCopy()
    await waitFor(() => expect(camRowRefs()).toEqual([
      { bodyId: 'F2', lineageId: 'F1' },
      { bodyId: 'F3', lineageId: 'F3' },
    ]))
    await editMirrorKeepOriginal(false)
    await waitFor(() => expect(exported()).toEqual(['F3']))
    await hooks().fullResync([])
    expect(camRowRefs()).toEqual([{ bodyId: 'F3', lineageId: 'F1' }])
    // and back to New body: one row each again, never two rows on lineage F1
    await editMirrorKeepOriginal(true)
    await waitFor(() => expect(exported()).toEqual(['F2', 'F3']))
    await hooks().fullResync([])
    await waitFor(() => expect(camRowRefs()).toEqual([
      { bodyId: 'F2', lineageId: 'F1' },
      { bodyId: 'F3', lineageId: 'F3' },
    ]))
  }, 180_000)
})
