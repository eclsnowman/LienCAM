// @vitest-environment jsdom
// P11-3: real New UI runtime, real geometry, held worker replies. The hold models a kernel
// that cannot process a cancel message; only terminating its worker can stop the operation.
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createLocalGeomService, type GeomClient } from '../../geom'
import { MODE_SLOT_ID } from '../../components/model3d/runtime/modeSlot'
import { ModelSceneRuntime } from '../../components/model3d/runtime/ModelSceneRuntime'
import { getModelRuntimeState, runModelRuntimeTool } from '../../components/model3d/runtime/modelRuntimeTools'
import { JobCard } from '../../ui2/jobs/JobCard'
import { longJobs, resetLongJobs } from '../../lib/jobs/longJobs'
import { createFakeSceneRuntime } from './fakeSceneRuntime'
import { mintRectangleSketch } from './mintRectangleSketch'

const transport = vi.hoisted(() => ({ create: vi.fn<() => GeomClient>() }))
vi.mock('../../geom', async (original) => {
  const { typedMock } = await import('../support/typedMock')
  return typedMock<typeof import('../../geom')>({
    ...await original<typeof import('../../geom')>(),
    createGeomService: () => transport.create(),
  })
})
vi.mock('../../components/model3d/runtime/spareKernel', async (original) => {
  const { typedMock } = await import('../support/typedMock')
  return typedMock<typeof import('../../components/model3d/runtime/spareKernel')>({
    ...await original<typeof import('../../components/model3d/runtime/spareKernel')>(),
    prepareSpareKernel: () => undefined,
  })
})

afterEach(() => { cleanup(); resetLongJobs(); vi.restoreAllMocks() })
const hooks = () => window.__solidsWorkbenchHooks!
const model = () => JSON.stringify({
  dag: hooks().dag.serialize(),
  ids: hooks().map.serializeIds(),
  geometry: hooks().map.liveIds().map(id => [id, hooks().map.snapshotOf(id)]),
})
const run = async (tool: string) => { await act(async () => { expect(runModelRuntimeTool(tool)).toBe(true) }) }

it('Esc stops a held fillet and boolean within 2 s on the shared card, with the model unchanged', async () => {
  const clients: GeomClient[] = []
  transport.create.mockImplementation(() => {
    const client = createLocalGeomService()
    vi.spyOn(client, 'terminate')
    clients.push(client)
    return client
  })
  const runtime = createFakeSceneRuntime()
  render(<><div id={MODE_SLOT_ID} /><ModelSceneRuntime createSceneRuntime={() => runtime} /><JobCard /></>)
  await waitFor(() => expect(getModelRuntimeState().status).toMatch(/ready/i), { timeout: 20_000 })
  await act(async () => { await mintRectangleSketch() })
  for (const id of ['F1', 'F2']) {
    await run('extrude')
    fireEvent.click(screen.getByTestId('dialog-shell-apply'))
    await waitFor(() => expect(hooks().getBodyHandle(id)).toBeDefined(), { timeout: 10_000 })
  }
  const before = model()
  const beforeVolume = await hooks().client.measure(hooks().getBodyHandle('F2')!, 'volume')

  // Review #2327: before the card appears, Esc still belongs to the Fillet palette.
  const previewClient = clients.at(-1)!
  const applyFillet = previewClient.applyFillet.bind(previewClient)
  let finishPreview!: () => Promise<void>
  const preview = vi.spyOn(previewClient, 'applyFillet').mockImplementation((...args) => new Promise((resolve, reject) => {
    finishPreview = async () => { try { resolve(await applyFillet(...args)) } catch (error) { reject(error) } }
  }))
  await run('fillet')
  runtime.rayOverride = { origin: { x: 30, y: 0, z: 20 }, direction: { x: 0, y: 0, z: -1 } }
  fireEvent.click(screen.getByTestId('solids-workbench-canvas'))
  await waitFor(() => expect(preview).toHaveBeenCalled())
  expect(screen.queryByTestId('ui2-job-card')).toBeNull()
  expect(screen.queryByTestId('fillet-workspace-palette')).not.toBeNull()
  fireEvent.keyDown(document.body, { key: 'Escape' })
  expect(previewClient.terminate).not.toHaveBeenCalled()
  expect(screen.queryByTestId('fillet-workspace-palette')).toBeNull()
  expect(model()).toBe(before)
  // Let the abandoned preview finish to check that its late reply cannot change the model.
  await act(async () => { await finishPreview() })
  await waitFor(() => expect(longJobs()).toHaveLength(0))
  expect(previewClient.terminate).not.toHaveBeenCalled()
  expect(model()).toBe(before)
  preview.mockRestore()
  console.log('P11-3 early Esc: palette closed; worker retained; model byte-identical after late preview reply')

  for (const operation of ['fillet', 'boolean'] as const) {
    const old = clients.at(-1)!
    const method = operation === 'fillet' ? 'applyFillet' : 'applyBoolean'
    const held = vi.spyOn(old, method).mockImplementation(() => new Promise<never>(() => undefined))
    await run(operation)
    if (operation === 'fillet') {
      runtime.rayOverride = { origin: { x: 30, y: 0, z: 20 }, direction: { x: 0, y: 0, z: -1 } }
      fireEvent.click(screen.getByTestId('solids-workbench-canvas'))
    } else {
      fireEvent.click(screen.getByTestId('workbench-cancel-boolean-pick'))
      fireEvent.change(screen.getByTestId('boolean-target-select'), { target: { value: 'F1' } })
      fireEvent.change(screen.getByTestId('boolean-tool-select'), { target: { value: 'F2' } })
      fireEvent.click(screen.getByRole('button', { name: 'Finish' }))
    }
    await waitFor(() => expect(held).toHaveBeenCalled(), { timeout: 10_000 })
    // Use real wall time: the job has genuinely exceeded the shared card's one-second delay.
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 1_300)) })
    // P10-3 (#2458): the Boolean dialog's live preview runs the same boolean on this worker before
    // Finish, so a held boolean can show two rows on the one card (preview, then Apply queued behind
    // it). Every row must name the operation; one Esc stops the shared worker and both.
    const shown = screen.queryAllByTestId('ui2-job-label').map(label => label.textContent ?? '')
    fireEvent.keyDown(document.body, { key: 'Escape' })
    await waitFor(() => expect(old.terminate, `${operation} worker must stop after Esc`).toHaveBeenCalledTimes(1), { timeout: 10_000 })
    expect(shown.length).toBeGreaterThan(0)
    for (const label of shown) expect(label).toMatch(new RegExp(operation, 'i'))
    await waitFor(() => expect(hooks().getBodyHandle('F2')).toBeDefined(), { timeout: 10_000 })
    await waitFor(() => expect(getModelRuntimeState().status).toMatch(/ready/i), { timeout: 10_000 })
    expect(model()).toBe(before)
    expect(await hooks().client.measure(hooks().getBodyHandle('F2')!, 'volume')).toEqual(beforeVolume)
    expect(hooks().getBodyPresentationVisible('F2')).toBe(true)
    expect(longJobs()).toHaveLength(0)
    expect(screen.queryByTestId('ui2-job-card')).toBeNull()
    // Close any remaining palette before starting the next operation.
    fireEvent.keyDown(document.body, { key: 'Escape' })
  }
}, 60_000)
