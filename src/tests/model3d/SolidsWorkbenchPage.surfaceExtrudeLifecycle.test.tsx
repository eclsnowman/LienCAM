// @vitest-environment jsdom
//
// WO-3239: Surface output on the real Model page and the shipped kernel.
//
// Choose Output Surface, pick the open chain under "Surface from", see the
// uncapped preview, Apply (New body only - Result is fixed and one line says
// why), measure area with volume unavailable, edit the distance and Cancel
// (nothing changes), edit and Apply (one undo step), undo; extrude a closed
// boundary as a surface; save and reopen the document and get the same wire
// request back; switch a chain back to Solid (one line, Apply off).
//
// Measured against (WO "Measured against"):
//   30 x 8 open sheet A = 240 mm2 (30 x 10 after the edit: 300 mm2)
//   40 x 20 closed boundary extruded 8 A = 960 mm2
//   zero solids, no caps, volume / mass unavailable.

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { waitForLoadedModel3d as waitFor } from './loadTolerantWaitFor'
import { SolidsWorkbenchPage, type SolidsWorkbenchHooks } from '../../components/model3d'
import { createFeatureCommand } from '../../components/model3d/dialogs/createFeatureCommand'
import { NODE_ID_BY_BASE_PLANE } from '../../components/model3d/workbench/basePlanes'
import { createLocalGeomService, type GeomClient } from '../../geom'
import type { ExtrudeRequest, OpResult } from '../../geom/geom-service'
import { createFakeSceneRuntime } from './fakeSceneRuntime'
import { stubCanvas2d } from './stubCanvas2d'
import { createDocumentArchive, loadDocumentArchive } from '../../doc/persist'
import { CURRENT_SCHEMA_VERSION } from '../../doc/persist/versioning'
import { buildExtrudeRequest, type ExtrudeParamsInput } from '../../components/model3d/workbench/extrudeParams'
import { resolveExtrudeSelection, type ProfileSelector } from '../../components/model3d/workbench/regionSelector'
import type { Sketch } from '../../lib/sketch/types'

const GHOST_ID = '__extrude-preview__'
const XY = NODE_ID_BY_BASE_PLANE.xy
const OPEN = 'sketch3d:OPEN'
const RECT = 'sketch3d:RECT'

let restoreCanvas: (() => void) | null = null
beforeEach(() => { restoreCanvas = stubCanvas2d() })
afterEach(() => {
  cleanup()
  restoreCanvas?.()
  restoreCanvas = null
})

function hooks(): SolidsWorkbenchHooks {
  if (window.__solidsWorkbenchHooks === undefined) throw new Error('workbench hooks unavailable')
  return window.__solidsWorkbenchHooks
}

interface Built { req: ExtrudeRequest; area: number | undefined; volumeRefused: boolean; ok: boolean; reason: string }

function recordingKernel(log: Built[]): () => GeomClient {
  return () => {
    const client = createLocalGeomService()
    const makeExtrude = client.makeExtrude.bind(client)
    client.makeExtrude = async (req: ExtrudeRequest): Promise<OpResult> => {
      const r = await makeExtrude(req)
      let area: number | undefined
      let volumeRefused = false
      if (r.ok && r.body !== undefined) {
        area = (await client.measure(r.body, 'area')).value
        volumeRefused = await client.measure(r.body, 'volume').then(() => false, () => true)
      }
      log.push({ req: structuredClone({ ...req, target: undefined }), area, volumeRefused, ok: r.ok, reason: JSON.stringify(r.diagnostics) })
      return r
    }
    return client
  }
}

async function boot(createClient: () => GeomClient): Promise<void> {
  render(<SolidsWorkbenchPage createClient={createClient} createSceneRuntime={() => createFakeSceneRuntime()} />)
  await waitFor(() => expect(screen.getByTestId('solids-workbench-status').textContent).toMatch(/ready/i), { timeout: 20_000 })
}

const lineE = (id: string, x: number, y: number, xx: number, yy: number): Sketch['entities'][number] =>
  ({ id, kind: 'line', construction: false, start: { x, y }, end: { x: xx, y: yy } })
const rectEntities = (): Sketch['entities'] => [
  lineE('r0', 0, 0, 40, 0), lineE('r1', 40, 0, 40, 20), lineE('r2', 40, 20, 0, 20), lineE('r3', 0, 20, 0, 0),
]
function sketchOf(entities: Sketch['entities']): Sketch {
  return { id: 'S', layers: [{ id: 'plane', name: 'Layer 1', color: '#4fc3f7', lineLook: 'solid', visible: true, locked: false }], currentLayerId: 'plane', entities, constraints: [], dimensions: [], solveStatus: null }
}

async function mintSketch(id: string, entities: Sketch['entities']): Promise<void> {
  hooks().history.execute(createFeatureCommand(hooks().dag, {
    id, kind: 'sketch', consumes: [XY], refs: [],
    payload: { name: id.replace('sketch3d:', ''), planeNodeId: XY, sketch: sketchOf(entities), externalRefs: [], dimensionDiagnostics: [] },
  }))
  await hooks().fullResync([id])
  await waitFor(() => expect(screen.getByTestId(`feature-row-${id}`)).toBeTruthy())
}

function commitField(testId: string, raw: string): void {
  const input = screen.getByTestId(testId).querySelector('input') as HTMLInputElement
  fireEvent.change(input, { target: { value: raw } })
  fireEvent.blur(input)
}

function chooseOption(testId: string, text: RegExp): void {
  const select = screen.getByTestId(testId) as HTMLSelectElement
  const option = Array.from(select.options).find((o) => text.test(o.textContent ?? '') || text.test(o.value))
  expect(option, `${testId} offers ${text}`).toBeDefined()
  fireEvent.change(select, { target: { value: option!.value } })
}

const previewStatus = (): string | null => screen.queryByTestId('extrude-preview-status')?.getAttribute('data-status') ?? null

async function waitForSurface(log: Built[], distance: number, featureId?: string): Promise<Built> {
  await waitFor(() => {
    expect(previewStatus()).toBe('ready')
    const last = log.at(-1)
    expect(last?.req.output).toBe('surface')
    expect(last?.req.end).toEqual({ kind: 'blind', distance })
    if (featureId !== undefined) expect(last?.req.featureId).not.toBe(featureId)
  }, { timeout: 20_000 })
  return log.at(-1)!
}

async function liveArea(id: string): Promise<number> {
  const handle = hooks().getBodyHandle(id)
  if (handle === undefined) throw new Error(`${id} has no body`)
  return (await hooks().client.measure(handle, 'area')).value
}
async function liveVolumeRefused(id: string): Promise<boolean> {
  const handle = hooks().getBodyHandle(id)
  if (handle === undefined) throw new Error(`${id} has no body`)
  return hooks().client.measure(handle, 'volume').then(() => false, () => true)
}

function openEdit(id: string): void {
  const edit = hooks().editEntryFor(id)
  if (edit === undefined || !('onEdit' in edit)) throw new Error(`${id} must route to its Extrude edit dialog`)
  edit.onEdit()
}

function comparable(req: ExtrudeRequest): Record<string, unknown> {
  const { featureId, end, op, output, wires, profiles, thin } = req
  return { featureId, end, op, output, wires, profiles, thin }
}

const rel = (a: number, e: number): number => Math.abs(a - e) / e

describe('WO-3239 Surface output on the Model page', () => {
  it('choose the chain, preview, apply, measure, edit, cancel, undo, closed boundary, save and reopen', async () => {
    const log: Built[] = []
    await boot(recordingKernel(log))
    await mintSketch(OPEN, [lineE('a', 0, 0, 30, 0)])
    await mintSketch(RECT, rectEntities())
    const historyBefore = hooks().history.size()

    // Create: the open sketch, distance 8, Output Surface, the chain under "Surface from".
    fireEvent.click(screen.getByTestId('workbench-extrude'))
    fireEvent.change(screen.getByTestId('extrude-profile-select'), { target: { value: OPEN } })
    commitField('extrude-distance', '8')
    const outputs = Array.from((screen.getByTestId('extrude-output-select') as HTMLSelectElement).options).map((o) => o.value)
    expect(outputs).toEqual(['solid', 'surface'])
    fireEvent.change(screen.getByTestId('extrude-output-select'), { target: { value: 'surface' } })
    // A surface is a new body and never Thin: Result is fixed, one line says why.
    expect(screen.queryByTestId('extrude-thin-toggle')).toBeNull()
    expect((screen.getByTestId('extrude-boolmode-select') as HTMLSelectElement).disabled).toBe(true)
    expect((screen.getByTestId('extrude-boolmode-select') as HTMLSelectElement).value).toBe('newBody')
    expect(screen.getByTestId('extrude-surface-new-body-only').textContent).toMatch(/always a new body/)
    expect(screen.getByTestId('extrude-surface-summary').textContent).toMatch(/no floor or lid/)
    chooseOption('extrude-surface-chain-select', /\ba\b/)
    expect((screen.getByTestId('extrude-surface-chain-select') as HTMLSelectElement).value).not.toBe('')
    const created = await waitForSurface(log, 8)
    expect(created.ok).toBe(true)
    expect(created.req.op).toBe('newBody')
    expect(created.req.thin).toBeUndefined()
    expect(created.req.profiles).toBeUndefined()
    expect(created.req.wires!.chains).toEqual([{ segments: [expect.objectContaining({ kind: 'line', srcId: 'a' })], closed: false }])
    expect(rel(created.area!, 240)).toBeLessThan(1e-9)
    expect(created.volumeRefused).toBe(true)
    expect(hooks().getBodyPresentationVisible(GHOST_ID)).toBe(true)
    expect(hooks().dag.has('F1')).toBe(false)

    fireEvent.click(screen.getByTestId('dialog-shell-apply'))
    await waitFor(() => expect(hooks().getBodyHandle('F1')).not.toBeUndefined(), { timeout: 20_000 })
    expect(hooks().dag.getNode('F1')!.payload).toMatchObject({ output: 'surface', boolMode: 'newBody', distance: 8, profileSelector: { kind: 'sketch-chain', sketchId: OPEN } })
    expect(hooks().dag.getNode('F1')!.payload.wallMode).toBeUndefined()
    expect(hooks().dag.getNode('F1')!.payload.targetFeatureId).toBeUndefined()
    expect(rel(await liveArea('F1'), 240)).toBeLessThan(1e-9)
    expect(await liveVolumeRefused('F1')).toBe(true)
    await waitFor(() => expect(hooks().getBodyPresentationVisible(GHOST_ID)).toBeUndefined())
    const afterCreate = hooks().history.size()
    expect(afterCreate).toBe(historyBefore + 1)

    // Edit: Surface and the chain come back; change the distance and Cancel - nothing changes.
    openEdit('F1')
    await waitFor(() => expect((screen.getByTestId('extrude-output-select') as HTMLSelectElement).value).toBe('surface'))
    expect((screen.getByTestId('extrude-surface-chain-select') as HTMLSelectElement).value).not.toBe('')
    commitField('extrude-distance', '10')
    const previewed = await waitForSurface(log, 10)
    expect(rel(previewed.area!, 300)).toBeLessThan(1e-9)
    fireEvent.click(screen.getByTestId('dialog-shell-cancel'))
    await waitFor(() => expect(hooks().getBodyPresentationVisible('F1')).toBe(true))
    expect(hooks().dag.getNode('F1')!.payload.distance).toBe(8)
    expect(hooks().history.size()).toBe(afterCreate)
    expect(rel(await liveArea('F1'), 240)).toBeLessThan(1e-9)

    // Edit and Apply 10: one undo step, the taller sheet.
    openEdit('F1')
    await waitFor(() => expect(screen.getByTestId('extrude-output-select')).toBeTruthy())
    commitField('extrude-distance', '10')
    await waitForSurface(log, 10)
    fireEvent.click(screen.getByTestId('dialog-shell-apply'))
    await waitFor(() => expect(hooks().dag.getNode('F1')!.payload.distance).toBe(10))
    expect(hooks().dag.getNode('F1')!.payload.output).toBe('surface')
    expect(hooks().history.size()).toBe(afterCreate + 1)
    await waitFor(async () => expect(rel(await liveArea('F1'), 300)).toBeLessThan(1e-9), { timeout: 20_000 })

    fireEvent.click(screen.getByTestId('workbench-undo'))
    await waitFor(() => expect(hooks().dag.getNode('F1')!.payload.distance).toBe(8))
    await waitFor(async () => expect(rel(await liveArea('F1'), 240)).toBeLessThan(1e-9), { timeout: 20_000 })

    // Solid with the chain still chosen: one line naming Thin and Surface, Apply off.
    openEdit('F1')
    await waitFor(() => expect(screen.getByTestId('extrude-output-select')).toBeTruthy())
    fireEvent.change(screen.getByTestId('extrude-output-select'), { target: { value: 'solid' } })
    expect(screen.getByTestId('extrude-thin-open-needs-thin').textContent).toMatch(/only as a Thin wall.*Surface output/)
    expect((screen.getByTestId('dialog-shell-apply') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByTestId('dialog-shell-cancel'))
    await waitFor(() => expect(hooks().getBodyPresentationVisible('F1')).toBe(true))
    expect(hooks().dag.getNode('F1')!.payload.output).toBe('surface')
    expect(hooks().history.size()).toBe(afterCreate)

    // A closed boundary as a surface: the rectangle's four walls, no floor, no lid.
    fireEvent.click(screen.getByTestId('workbench-extrude'))
    fireEvent.change(screen.getByTestId('extrude-profile-select'), { target: { value: RECT } })
    commitField('extrude-distance', '8')
    fireEvent.change(screen.getByTestId('extrude-output-select'), { target: { value: 'surface' } })
    expect((screen.getByTestId('extrude-surface-chain-select') as HTMLSelectElement).value).toBe('')
    const boundary = await waitForSurface(log, 8)
    expect(boundary.req.wires!.chains).toHaveLength(1)
    expect(boundary.req.wires!.chains[0].closed).toBe(true)
    expect(boundary.req.wires!.chains[0].segments.map((s) => s.srcId).sort()).toEqual(['r0', 'r1', 'r2', 'r3'])
    expect(rel(boundary.area!, 960)).toBeLessThan(1e-9)
    expect(boundary.volumeRefused).toBe(true)
    fireEvent.click(screen.getByTestId('dialog-shell-apply'))
    await waitFor(() => expect(hooks().getBodyHandle('F2')).not.toBeUndefined(), { timeout: 20_000 })
    expect(rel(await liveArea('F2'), 960)).toBeLessThan(1e-9)
    expect(await liveVolumeRefused('F2')).toBe(true)

    // Save and reopen: the same payloads at the new schema, building the same wire requests.
    const reopened = loadDocumentArchive(createDocumentArchive({ dag: hooks().dag, elementMapDeltas: [] }))
    expect(reopened.manifest.schemaVersion).toBe(CURRENT_SCHEMA_VERSION)
    expect(CURRENT_SCHEMA_VERSION).toBeGreaterThanOrEqual(10)
    expect(reopened.migrationsApplied).toEqual([])
    for (const [id, sketchId] of [['F1', OPEN], ['F2', RECT]] as const) {
      const payload = reopened.dag.getNode(id)!.payload
      expect(payload).toEqual(hooks().dag.getNode(id)!.payload)
      const lastBuilt = [...log].reverse().find((b) => b.req.featureId === id && b.ok)!
      const selection = resolveExtrudeSelection(
        sketchId,
        reopened.dag.getNode(sketchId)!.payload.regions as never,
        payload.profileSelector as ProfileSelector | undefined,
        (nodeId) => reopened.dag.getNode(nodeId),
      )
      expect(selection.ok).toBe(true)
      if (!selection.ok) return
      const rebuilt = buildExtrudeRequest({
        featureId: id,
        payload: payload as ExtrudeParamsInput,
        profiles: selection.profiles,
        openChain: selection.openChain,
        distance: payload.distance as number,
        lookupTarget: () => undefined,
        modelItemId: lastBuilt.req.modelItemId,
      })
      expect(rebuilt.ok && comparable(rebuilt.req)).toEqual(comparable(lastBuilt.req))
    }
  }, 180_000)
})
