// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { waitForLoadedModel3d as waitFor } from './loadTolerantWaitFor'
import { createFakeSceneRuntime } from './fakeSceneRuntime'
import { stubCanvas2d } from './stubCanvas2d'
import { mintRectangleSketch } from './mintRectangleSketch'
import type { SolidsWorkbenchHooks } from '../../components/model3d'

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

const { SolidsWorkbenchPage } = await import('../../components/model3d/SolidsWorkbenchPage')
const { createLocalGeomService } = await import('../../geom')
const { createFeatureCommand } = await import('../../components/model3d/dialogs/createFeatureCommand')
const { InsertNodeCommand } = await import('../../doc')
const { buildOffsetPlaneDatumNodeInput } = await import('../../sketch3d/datumPlane')
const { BASE_PLANE_YZ_NODE_ID } = await import('../../doc/genesis')
const { liveBodyFeatureIds } = await import('../../components/model3d/bodyLineage')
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


const { bodyCopiesCommand, parseBodyCopiesPayload } = await import('../../doc/features/bodyCopies')
const liveIds = () => liveBodyFeatureIds(hooks().dag, id => hooks().getBodyHandle(id) !== undefined).sort()
async function applyRow() {
  // Kernel resync resolves before React necessarily adopts the new live-body
  // list. An operator can click only once the toolbar enables this action.
  await waitFor(() => expect((screen.getByTestId('workbench-body-copies') as HTMLButtonElement).disabled).toBe(false))
  fireEvent.click(screen.getByTestId('workbench-body-copies'))
  await waitFor(() => expect(screen.getByTestId('body-copies-dialog')).toBeTruthy())
  fireEvent.click(screen.getByTestId('dialog-shell-apply'))
  await waitFor(() => expect(hooks().getBodyHandle('F3-member-3')).toBeDefined(), { timeout: 30_000 })
}
async function editRow() {
  const entry = hooks().editEntryFor('F3')
  if (!entry || !('onEdit' in entry)) throw new Error('Group has no edit entry')
  entry.onEdit()
  await waitFor(() => expect(screen.getByTestId('body-copies-dialog')).toBeTruthy())
}
it('WO-3246: creates four 228 mm3 bodies at x 0..55, suppresses slot 2, and edits spacing without fusion', async () => {
  await bootWithNotchedBlock()
  await applyRow()
  expect(hooks().scheduler.statusOf('F3')).toBe('ok')
  expect(hooks().getBodyHandle('F3')).toBeUndefined()
  expect(liveIds()).toEqual(['F2', 'F3-member-1', 'F3-member-2', 'F3-member-3'])
  for (const id of liveIds()) expect(await volume(id)).toBeCloseTo(228, 6)
  expect(await xExtent('F3-member-3')).toEqual([45, 55])
  expect((hooks().getExportBodies?.() ?? []).map(b => b.id).sort()).toEqual(liveIds())
  await editRow()
  fireEvent.change(screen.getByTestId('body-copies-suppressed'), { target: { value: '2' } })
  fireEvent.click(screen.getByTestId('dialog-shell-apply'))
  await waitFor(() => expect(liveIds()).toEqual(['F2', 'F3-member-1', 'F3-member-3']))
  expect(await xExtent('F3-member-3')).toEqual([45, 55])
  await editRow()
  // NumericInput protects an operator's draft while focused. Model the actual
  // focus/change/blur sequence so a late resync cannot replace an unfocused draft.
  fireEvent.focus(screen.getByLabelText('Spacing (mm)'))
  fireEvent.change(screen.getByLabelText('Spacing (mm)'), { target: { value: '5' } })
  fireEvent.blur(screen.getByLabelText('Spacing (mm)'))
  fireEvent.click(screen.getByTestId('dialog-shell-apply'))
  await waitFor(async () => expect(await xExtent('F3-member-3')).toEqual([15, 25]), { timeout: 30_000 })
  for (const id of liveIds()) expect(await volume(id)).toBeCloseTo(228, 6)
}, 120_000)
it('WO-3246: shrink cancellation changes nothing; confirmation deletes dependents and undo restores them', async () => {
  await bootWithNotchedBlock()
  await applyRow()
  await editRow()
  fireEvent.focus(screen.getByLabelText('Quantity (including source)'))
  fireEvent.change(screen.getByLabelText('Quantity (including source)'), { target: { value: '2' } })
  fireEvent.blur(screen.getByLabelText('Quantity (including source)'))
  fireEvent.click(screen.getByTestId('dialog-shell-apply'))
  await waitFor(() => expect(screen.getByTestId('tree-delete-confirm')).toBeTruthy())
  fireEvent.click(screen.getByTestId('tree-delete-confirm-cancel'))
  expect(hooks().dag.getNode('F3')!.payload.count).toBe(4)
  expect(hooks().dag.has('F3-member-3')).toBe(true)
  fireEvent.click(screen.getByTestId('dialog-shell-apply'))
  fireEvent.click(screen.getByTestId('tree-delete-confirm-confirm'))
  await waitFor(() => expect(hooks().dag.has('F3-member-3')).toBe(false))
  hooks().history.undo()
  await hooks().fullResync(['F3'])
  expect(hooks().dag.has('F3-member-3')).toBe(true)
  expect(await volume('F3-member-3')).toBeCloseTo(228, 6)
}, 120_000)
it('WO-3246: a resource failure publishes no partial replacement of the last good row', async () => {
  await bootWithNotchedBlock()
  await applyRow()
  const before = hooks().getBodyHandle('F3-member-1')
  refuseTransform = true
  try {
    const p = parseBodyCopiesPayload(hooks().dag.getNode('F3')!.payload)!
    hooks().history.execute(bodyCopiesCommand(hooks().dag, 'F3', { ...p, spacingMm: 7 }))
    await hooks().fullResync(['F3'])
    expect(hooks().scheduler.statusOf('F3')).toBe('failed')
    expect(hooks().getBodyHandle('F3-member-1')).toBe(before)
    expect(await xExtent('F3-member-3')).toEqual([45, 55])
  } finally { refuseTransform = false }
}, 120_000)
