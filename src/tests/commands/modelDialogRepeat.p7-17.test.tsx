// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { typedMock } from '../support/typedMock'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createDefaultRegistry, WorkspaceRegistryProvider } from '../../ui2/registry'
import { ModelSceneRuntime } from '../../components/model3d/runtime/ModelSceneRuntime'
import { FeatureCard } from '../../ui2/model/FeatureCard'
import { getModelRuntimeState } from '../../components/model3d/runtime/modelRuntimeTools'
import { getRunningCard } from '../../components/model3d/runtime/runningCard'
import { bindDeclaredShortcuts, createShortcutManager, dialogStack, installShortcutListener } from '../../commands'
import { createLocalGeomService } from '../../geom'
import { createFakeSceneRuntime } from '../model3d/fakeSceneRuntime'
import { mintRectangleSketch } from '../model3d/mintRectangleSketch'
import { modelPort } from '../../ui2/model/modelPort'
import { OffsetPlaneDialog } from '../../components/model3d/dialogs/OffsetPlaneDialog'
import { CommandHistory, FeatureDag } from '../../doc'
import { FeaturePatternDialog } from '../../components/model3d/dialogs/FeaturePatternDialog'
import { BodyCopiesDialog } from '../../components/model3d/dialogs/BodyCopiesDialog'
import { DraftDialog } from '../../components/model3d/dialogs/DraftDialog'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { useCamStore } from '../../store'
import { resolveEditedStlMesh, primeBoringKernel } from '../../mesh/edit'
import { recognizeMeshFeatures } from '../../mesh/recognition'
import { computeBoundingBox } from '../../mesh/analysis'
import { NODE_ID_BY_BASE_PLANE } from '../../components/model3d/workbench/basePlanes'

const { stlCache } = vi.hoisted(() => ({ stlCache: new Map<string, ArrayBuffer>() }))
vi.mock('../../lib/stlCache', () => typedMock<typeof import('../../lib/stlCache')>({
  cacheSTL: async (id: string, bytes: ArrayBuffer) => { stlCache.set(id, bytes) },
  loadCachedSTL: async (id: string) => stlCache.get(id) ?? null,
  removeCachedSTL: async (id: string) => { stlCache.delete(id) },
}))
afterEach(() => { cleanup(); vi.restoreAllMocks(); stlCache.clear() })

it('F4 reopens a completed Model dialog with its last committed settings after a canceled edit', async () => {
  const registry = createDefaultRegistry()
  const commands = registry.commandRegistry
  let runtime = createFakeSceneRuntime()
  const content = (modelItemId?: string) => <WorkspaceRegistryProvider registry={registry}>
    <ModelSceneRuntime modelItemId={modelItemId} createClient={createLocalGeomService} createSceneRuntime={() => runtime} />
    <FeatureCard />
  </WorkspaceRegistryProvider>
  const view = render(content())
  await waitFor(() => expect(getModelRuntimeState().status).toMatch(/ready/i), { timeout: 20_000 })
  const manager = createShortcutManager({ registry: commands, dialogs: dialogStack, context: () => ({ workspace: 'model' }) })
  const unbind = bindDeclaredShortcuts(manager, commands)
  const uninstall = installShortcutListener(document, manager)
  const run = async (id: Parameters<typeof commands.run>[0]) => {
    await act(async () => { expect((await commands.run(id, { workspace: 'model' })).ran).toBe(true) })
  }
  const field = (id: string) => getRunningCard()!.sections.flatMap(s => s.fields).find(f => f.id === id)
  const pressF4 = async (kind = 'fillet') => {
    await act(async () => { fireEvent.keyDown(document.body, { key: 'F4' }); await Promise.resolve() })
    await waitFor(() => expect(getRunningCard()?.kind).toBe(kind))
  }
  try {
    await act(async () => { await mintRectangleSketch({ width: 40, height: 20, offset: 10 }) })
    await run('model.extrude')
    act(() => { getRunningCard()!.setField('distance', 20) })
    await waitFor(() => expect(getRunningCard()!.applyBlocked).toBeUndefined())
    await act(async () => { getRunningCard()!.apply() })
    await waitFor(() => expect(window.__solidsWorkbenchHooks!.getBodyHandle('F1')).toBeDefined())
    await run('model.fillet')
    runtime.rayOverride = { origin: { x: 30, y: 0, z: 100 }, direction: { x: 0, y: 0, z: -1 } }
    fireEvent.click(screen.getByTestId('solids-workbench-canvas'))
    act(() => {
      getRunningCard()!.setField('radiusMode', 'variable')
      getRunningCard()!.setField('radius', 3.5)
      getRunningCard()!.setField('radiusEnd', 1.5)
      getRunningCard()!.setField('flip', true)
    })
    await waitFor(() => expect(getRunningCard()!.applyBlocked).toBeUndefined(), { timeout: 20_000 })
    await act(async () => { getRunningCard()!.apply() })
    await waitFor(() => expect(getRunningCard()).toBeNull())
    expect(window.__solidsWorkbenchHooks!.dag.getNode('F2')?.payload.radius).toBe(3.5)
    await pressF4()
    expect(field('radius'), 'repeat restores the committed radius rather than the 2 mm factory default').toMatchObject({ value: 3.5 })
    expect(field('radiusMode')).toMatchObject({ value: 'variable' })
    expect(field('radiusEnd')).toMatchObject({ value: 1.5 })
    expect(field('flip')).toMatchObject({ on: true })
    expect(Number((screen.getByTestId('model-field-radius').querySelector('input') as HTMLInputElement).value)).toBe(3.5)
    act(() => {
      getRunningCard()!.setField('radius', 7)
      getRunningCard()!.setField('radiusMode', 'constant')
      getRunningCard()!.cancel()
    })
    await pressF4()
    expect(field('radius'), 'cancel does not replace committed settings').toMatchObject({ value: 3.5 })
    expect(field('radiusMode')).toMatchObject({ value: 'variable' })
    act(() => { getRunningCard()!.cancel() })

    // A different committed default must not replace an existing feature's own values.
    await run('model.extrude')
    act(() => { getRunningCard()!.setField('distance', 12) })
    await act(async () => { getRunningCard()!.apply() })
    await waitFor(() => expect(getRunningCard()).toBeNull())
    act(() => { modelPort().actions.editFeature!('F1') })
    await waitFor(() => expect(getRunningCard()?.kind).toBe('extrude'))
    expect(field('distance')).toMatchObject({ value: 20 })
    act(() => { getRunningCard()!.cancel() })
    await run('model.extrude')
    expect(field('distance')).toMatchObject({ value: 12 })
    act(() => { getRunningCard()!.cancel() })

    // Construction values use the same commit boundary and the production F4 route.
    await run('model.plane')
    act(() => {
      getRunningCard()!.setField('distance', 17)
      getRunningCard()!.setField('flip', true)
    })
    await waitFor(() => expect(getRunningCard()!.applyBlocked).toBeUndefined())
    await act(async () => { getRunningCard()!.apply() })
    await waitFor(() => expect(getRunningCard()).toBeNull())
    await pressF4('offset-plane')
    expect(field('distance')).toMatchObject({ value: 17 })
    expect(field('flip')).toMatchObject({ on: true })
    act(() => { getRunningCard()!.setField('distance', 22); getRunningCard()!.cancel() })

    const dag = window.__solidsWorkbenchHooks!.dag
    // Exercise the real dialog's asynchronous refusal contract, without committing a failed feature.
    const refused = render(<OffsetPlaneDialog settingsScope={dag} mode="create"
      sources={[{ id: NODE_ID_BY_BASE_PLANE.xy, label: 'XY' }]} initialSourceId={NODE_ID_BY_BASE_PLANE.xy}
      initialName="Plane" initialDistance={10} initialFlipNormal={false}
      onApply={async () => 'refused by the test apply adapter'} onClose={() => {}} />)
    act(() => { getRunningCard()!.setField('distance', 29) })
    await act(async () => { getRunningCard()!.apply() })
    expect(getRunningCard()?.needsDialog).toBe(true)
    refused.unmount()
    await pressF4('offset-plane')
    expect(field('distance'), 'cancel and refusal cannot replace committed construction settings').toMatchObject({ value: 17 })
    act(() => { getRunningCard()!.cancel() })

    runtime = createFakeSceneRuntime()
    view.rerender(content('p7-17-isolated-document'))
    await waitFor(() => expect(getModelRuntimeState().status).toMatch(/ready/i), { timeout: 20_000 })
    expect(window.__solidsWorkbenchHooks!.dag).not.toBe(dag)
    await pressF4('offset-plane')
    expect(field('distance'), 'another document gets its own defaults').toMatchObject({ value: 10 })
    expect(field('flip')).toMatchObject({ on: false })
  } finally { uninstall(); unbind() }
}, 60_000)


const cardField = (id: string) => getRunningCard()!.sections.flatMap(s => s.fields).find(f => f.id === id)
const numeric = (id: string, value: number) => {
  const input = screen.getByTestId(id).querySelector('input')!
  fireEvent.change(input, { target: { value: String(value) } }); fireEvent.blur(input)
}

it('repeats pattern quantities but derives geometry from the new seed and enables every new member', () => {
  const dag = new FeatureDag()
  const history = new CommandHistory(dag)
  for (const [id, normal] of [['A', { x: 0, y: 0, z: 1 }], ['B', { x: 1, y: 0, z: 0 }]] as const) {
    dag.insertNode({ id, kind: 'feature', payload: { opType: 'hole', faceId: `${id}:top`,
      points: [{ x: 10, y: 10, z: 5 }], normal, style: { kind: 'simple', diameter: 4 }, depth: { kind: 'throughAll' } } })
  }
  const props = { dag, history, bodyOptions: [{ id: 'A', label: 'First seed' }, { id: 'B', label: 'Second seed' }], onApplied: () => {}, onClose: () => {} }
  const first = render(<FeaturePatternDialog {...props} mode="create" seedFeatureId="A" />)
  act(() => {
    getRunningCard()!.setField('direction', 'ny')
    getRunningCard()!.setField('spacing', 13)
    getRunningCard()!.setField('count', 4)
    getRunningCard()!.setField('member-2', false)
  })
  fireEvent.change(screen.getByTestId('feature-pattern-kind'), { target: { value: 'circular' } })
  numeric('feature-pattern-origin-x', 25)
  numeric('feature-pattern-angle', 180)
  fireEvent.change(screen.getByTestId('feature-pattern-extent'), { target: { value: 'arc' } })
  act(() => { getRunningCard()!.apply() })
  expect(dag.getNode('F1')?.payload).toMatchObject({ opType: 'featurePattern', suppressedSlots: [2] })
  first.unmount()
  const second = render(<FeaturePatternDialog {...props} mode="create" seedFeatureId="B" />)
  expect.soft((screen.getByTestId('feature-pattern-kind') as HTMLSelectElement).value).toBe('circular')
  for (const [id, value] of [['origin-x', 0], ['axis-x', 1], ['axis-z', 0]] as const) {
    expect.soft(Number((screen.getByTestId(`feature-pattern-${id}`).querySelector('input') as HTMLInputElement).value), id).toBe(value)
  }
  expect.soft(cardField('direction')).toMatchObject({ value: 'py' })
  expect.soft(cardField('spacing')).toMatchObject({ value: 13 })
  expect.soft(cardField('count')).toMatchObject({ value: 4 })
  expect.soft(cardField('member-2')).toMatchObject({ on: true })
  expect.soft(Number((screen.getByTestId('feature-pattern-angle').querySelector('input') as HTMLInputElement).value)).toBe(180)
  expect.soft((screen.getByTestId('feature-pattern-extent') as HTMLSelectElement).value).toBe('arc')
  second.unmount()

  const copies = render(<BodyCopiesDialog {...props} />)
  act(() => { getRunningCard()!.setField('member-2', false) })
  act(() => { getRunningCard()!.apply() })
  copies.unmount()
  render(<BodyCopiesDialog {...props} bodyOptions={[props.bodyOptions[1]]} />)
  expect.soft(cardField('source')).toMatchObject({ value: 'B' })
  expect.soft(cardField('member-2')).toMatchObject({ on: true })
})

it('a managed Draft keeps face-normal and flip off while repeating its committed angle and offset', () => {
  const dag = new FeatureDag()
  dag.insertNode({ id: 'F1', kind: 'feature', payload: { opType: 'extrude' } })
  const props = { dag, history: new CommandHistory(dag), onApplied: () => {}, onClose: () => {} }
  const first = render(<DraftDialog {...props} mode="create" ownerId="F1" faceIds={['side']} />)
  act(() => {
    getRunningCard()!.setField('direction', 'x')
    getRunningCard()!.setField('flip', true)
    getRunningCard()!.setField('angle', 7)
    getRunningCard()!.setField('offset', 2)
  })
  act(() => { getRunningCard()!.apply() })
  expect(dag.getNode('F2')?.payload).toMatchObject({ pullMode: 'axis', pullFlip: true })
  first.unmount()
  const managed = render(<DraftDialog {...props} mode="create" ownerId="F1" faceIds={['neutral', 'side']}
    selectedFaceFrame={{ origin: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 0, z: 1 } }} selectionStep="faces" />)
  expect.soft(cardField('flip')).toMatchObject({ on: false })
  expect.soft(cardField('angle')).toMatchObject({ value: 7 })
  expect.soft(cardField('offset')).toMatchObject({ value: 2 })
  act(() => { getRunningCard()!.apply() })
  expect.soft(dag.getNode('F3')?.payload).toMatchObject({ pullMode: 'face-normal', pullFlip: false, faceFrameSourceId: 'neutral' })
  managed.unmount()
})

it('a named Plane command opens its own type after another type was committed from its card', async () => {
  const registry = createDefaultRegistry()
  const runtime = createFakeSceneRuntime()
  render(<WorkspaceRegistryProvider registry={registry}>
    <ModelSceneRuntime createClient={createLocalGeomService} createSceneRuntime={() => runtime} /><FeatureCard />
  </WorkspaceRegistryProvider>)
  await waitFor(() => expect(getModelRuntimeState().status).toMatch(/ready/i), { timeout: 20_000 })
  const run = async (id: Parameters<typeof registry.commandRegistry.run>[0]) => {
    await act(async () => { expect((await registry.commandRegistry.run(id, { workspace: 'model' })).ran).toBe(true) })
  }
  await act(async () => { await mintRectangleSketch({ width: 40, height: 20, offset: 10 }) })
  await run('model.extrude')
  act(() => { getRunningCard()!.setField('distance', 20) })
  await waitFor(() => expect(getRunningCard()!.applyBlocked).toBeUndefined())
  await act(async () => { getRunningCard()!.apply() })
  await waitFor(() => expect(window.__solidsWorkbenchHooks!.getBodyHandle('F1')).toBeDefined())
  await run('model.tangentPlane')
  act(() => { getRunningCard()!.setField('type', 'point-parallel') })
  runtime.rayOverride = { origin: { x: 49.99, y: 19.99, z: 100 }, direction: { x: 0, y: 0, z: -1 } }
  fireEvent.click(screen.getByTestId('solids-workbench-canvas'))
  await waitFor(() => expect(getRunningCard()!.applyBlocked).toBeUndefined())
  act(() => { getRunningCard()!.setField('flip', true) })
  await act(async () => { getRunningCard()!.apply() })
  await waitFor(() => expect(getRunningCard()).toBeNull())
  await run('model.tangentPlane')
  expect.soft(cardField('type')).toMatchObject({ value: 'tangent' })
  expect.soft(cardField('flip')).toMatchObject({ on: false })
  act(() => { getRunningCard()!.cancel() })
  await run('model.planePointParallel')
  expect.soft(cardField('type')).toMatchObject({ value: 'point-parallel' })
  expect.soft(cardField('flip')).toMatchObject({ on: true })
}, 60_000)


it('solid hole picks repeat only successful resizes while reporting measured size, preserving Edit and document isolation', async () => {
  const registry = createDefaultRegistry()
  let runtime = createFakeSceneRuntime()
  runtime.projectToCanvasResult = { x: 300, y: 200 }
  const real = createLocalGeomService()
  let refuseAdoption = false
  const client = { ...real, tessellate: async (...args: Parameters<typeof real.tessellate>) => {
    if (refuseAdoption) { refuseAdoption = false; throw new Error('test adoption adapter refusal') }
    return real.tessellate(...args)
  } }
  const content = (modelItemId?: string) => <WorkspaceRegistryProvider registry={registry}>
    <ModelSceneRuntime modelItemId={modelItemId} createClient={() => client} createSceneRuntime={() => runtime} /><FeatureCard />
  </WorkspaceRegistryProvider>
  const view = render(content())
  await waitFor(() => expect(getModelRuntimeState().status).toMatch(/ready/i), { timeout: 20_000 })
  const run = async (id: Parameters<typeof registry.commandRegistry.run>[0]) => {
    await act(async () => { expect((await registry.commandRegistry.run(id, { workspace: 'model' })).ran).toBe(true) })
  }
  const pick = (x: number, y: number) => {
    runtime.rayOverride = { origin: { x, y, z: 100 }, direction: { x: 0, y: 0, z: -1 } }
    fireEvent.click(screen.getByTestId('solids-workbench-canvas'))
  }
  const build = async () => {
    await act(async () => { await mintRectangleSketch({ width: 40, height: 20, offset: 10 }) })
    await run('model.extrude')
    act(() => { getRunningCard()!.setField('distance', 20) })
    await waitFor(() => expect(getRunningCard()!.applyBlocked).toBeUndefined())
    await act(async () => { getRunningCard()!.apply() })
    await waitFor(() => expect(window.__solidsWorkbenchHooks!.getBodyHandle('F1')).toBeDefined())
    for (const [x, diameter, id] of [[20, 4, 'F2'], [40, 6, 'F3']] as const) {
      await run('model.hole')
      pick(x, 10)
      act(() => { getRunningCard()!.setField('diameter', diameter); getRunningCard()!.setField('blindDistance', 5) })
      await waitFor(() => expect(getRunningCard()!.applyBlocked).toBeUndefined(), { timeout: 20_000 })
      await act(async () => { getRunningCard()!.apply() })
      await waitFor(() => expect(window.__solidsWorkbenchHooks!.getBodyHandle(id)).toBeDefined(), { timeout: 20_000 })
    }
    await run('model.resizeHole')
    await waitFor(() => expect(screen.getByTestId('solids-workbench-resizehole-hint').textContent).not.toMatch(/recognizing/i))
  }
  const input = () => screen.getByTestId('resize-hole-anchor-entry-input') as HTMLInputElement
  const current = () => screen.getByTestId('resize-hole-anchor-entry-current').textContent
  const entry = async (x: number) => { pick(x, 10); await waitFor(() => expect(input()).toBeTruthy()) }
  const draft = (value: number) => fireEvent.change(input(), { target: { value: String(value) } })
  const preview = () => waitFor(() => expect(screen.getByTestId('resize-hole-anchor-entry-status').getAttribute('data-status')).toBe('ready'), { timeout: 20_000 })
  const apply = async () => {
    await preview()
    fireEvent.click(screen.getByTestId('resize-hole-anchor-entry-apply'))
    await waitFor(() => expect(screen.queryByTestId('resize-hole-anchor-entry')).toBeNull(), { timeout: 20_000 })
    await waitFor(() => expect(screen.getByTestId('solids-workbench-resizehole-hint').textContent).not.toMatch(/recognizing/i))
  }
  const cancel = () => fireEvent.click(screen.getByTestId('resize-hole-anchor-entry-cancel'))
  await build()
  await entry(20)
  expect(current()).toContain('4 mm')
  expect(input().value).toBe('4')
  draft(8); await apply()
  expect(window.__solidsWorkbenchHooks!.dag.getNode('F4')?.payload).toMatchObject({ currentDiameter: 4, newDiameter: 8 })
  await entry(40)
  expect(current()).toContain('6 mm')
  expect(input().value, 'the second pick uses the applied target and keeps its own measured current size').toBe('8')
  draft(9); cancel()
  await entry(40)
  expect(input().value).toBe('8')
  draft(9); await preview()
  const before = window.__solidsWorkbenchHooks!.history.serialize()
  refuseAdoption = true
  fireEvent.click(screen.getByTestId('resize-hole-anchor-entry-apply'))
  await waitFor(() => expect(screen.getByTestId('resize-hole-anchor-entry-apply-error').textContent).toContain('test adoption adapter refusal'))
  expect(window.__solidsWorkbenchHooks!.history.serialize()).toEqual(before)
  cancel(); await entry(40)
  expect(input().value, 'a refused adoption cannot replace the committed default').toBe('8')
  draft(9); await apply()
  fireEvent.click(screen.getByTestId('workbench-cancel-resizehole'))
  act(() => { modelPort().actions.editFeature!('F4') })
  await waitFor(() => expect(input()).toBeTruthy(), { timeout: 20_000 })
  expect(current()).toContain('4 mm')
  expect(input().value, 'Edit uses this recorded resize, despite the later 9 mm default').toBe('8')
  cancel()
  const dag = window.__solidsWorkbenchHooks!.dag
  runtime = createFakeSceneRuntime(); runtime.projectToCanvasResult = { x: 300, y: 200 }
  view.rerender(content('p7-17-solid-isolation'))
  await waitFor(() => expect(window.__solidsWorkbenchHooks!.dag).not.toBe(dag))
  await waitFor(() => expect(getModelRuntimeState().status).toMatch(/ready/i), { timeout: 20_000 })
  await build(); await entry(40)
  expect(current()).toContain('6 mm')
  expect(input().value, 'a new document starts from the measured hole').toBe('6')
}, 120_000)


it('STL hole picks repeat applied sizes, keep measured current size, ignore cancel/refusal and isolate the next document', async () => {
  act(() => { useCamStore.getState().newProject() })
  const file = readFileSync(resolve(__dirname, '../fixtures/WO-2080/export-step-test-with-holes.stl'))
  const bytes = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer
  const mesh = resolveEditedStlMesh(bytes, undefined).mesh
  const box = computeBoundingBox(mesh)
  const v = (p: readonly number[]) => ({ x: p[0], y: p[1], z: p[2] })
  const holes = recognizeMeshFeatures(mesh).features.filter(f => f.kind === 'blind-hole' && Math.abs(f.diameterMm - 5) < 0.01)
  const first = holes.find(f => Math.hypot(f.axis.origin[0] - 11.3634, f.axis.origin[1] - 32.9217) < 0.1)!
  const second = holes.find(f => Math.hypot(f.axis.origin[0] - first.axis.origin[0], f.axis.origin[1] - first.axis.origin[1]) > 10)!
  expect(first).toBeDefined(); expect(second).toBeDefined()
  const open = async (id: string) => {
    stlCache.set(id, bytes)
    act(() => { useCamStore.setState(s => ({ project: { ...s.project, geometry: [...s.project.geometry, {
      id, name: 'Hole repeat fixture', filename: 'hole-repeat.stl', type: 'mesh' as const, format: 'stl' as const,
      boundingBox: { min: v(box.min), max: v(box.max), size: v(box.max.map((n, i) => n - box.min[i])), center: v(box.max.map((n, i) => (n + box.min[i]) / 2)) },
      position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, loaded: true,
    }] } })) })
    await act(async () => { expect((await useCamStore.getState().openStlInModelScreen(id)).ok).toBe(true) })
    return useCamStore.getState().activeModelItemId!
  }
  const registry = createDefaultRegistry()
  let runtime = createFakeSceneRuntime(); runtime.projectToCanvasResult = { x: 300, y: 200 }
  const content = (modelItemId: string) => <WorkspaceRegistryProvider registry={registry}>
    <ModelSceneRuntime modelItemId={modelItemId} createClient={createLocalGeomService} createSceneRuntime={() => runtime} /><FeatureCard />
  </WorkspaceRegistryProvider>
  const view = render(content(await open('p7-17-stl-first')))
  const ready = async () => {
    await waitFor(() => expect(getModelRuntimeState().status).toMatch(/ready/i), { timeout: 20_000 })
    await waitFor(() => expect(window.__solidsWorkbenchHooks!.getExportBodies!().some(b => b.visible)).toBe(true), { timeout: 20_000 })
  }
  await ready()
  const run = async (id: Parameters<typeof registry.commandRegistry.run>[0]) => {
    await act(async () => { expect((await registry.commandRegistry.run(id, { workspace: 'model' })).ran).toBe(true) })
  }
  const pick = (hole: typeof first) => {
    const [x, y] = hole.axis.origin
    const dx = hole.diameterMm / 2, dz = -51.5, len = Math.hypot(dx, dz)
    runtime.rayOverride = { origin: { x, y, z: 50 }, direction: { x: dx / len, y: 0, z: dz / len } }
    fireEvent.click(screen.getByTestId('solids-workbench-canvas'))
  }
  const input = () => screen.getByTestId('resize-hole-anchor-entry-input') as HTMLInputElement
  const current = () => screen.getByTestId('resize-hole-anchor-entry-current').textContent
  const entry = async (hole: typeof first) => { await run('model.resizeHole'); pick(hole); await waitFor(() => expect(input()).toBeTruthy()) }
  const draft = (value: number) => fireEvent.change(input(), { target: { value: String(value) } })
  const preview = () => waitFor(() => expect(screen.getByTestId('resize-hole-anchor-entry-status').getAttribute('data-status')).toBe('ready'), { timeout: 30_000 })
  const apply = async () => {
    await preview()
    fireEvent.click(screen.getByTestId('resize-hole-anchor-entry-apply'))
    await waitFor(() => expect(screen.queryByTestId('resize-hole-anchor-entry')).toBeNull(), { timeout: 30_000 })
  }
  const cancel = () => fireEvent.click(screen.getByTestId('resize-hole-anchor-entry-cancel'))
  const journal = () => useCamStore.getState().project.geometry.find(g => g.id === 'p7-17-stl-first')!.meshEdits
  await primeBoringKernel()
  await entry(first)
  expect(current()).toContain('5 mm'); expect(input().value).toBe('5')
  draft(6); await apply()
  await waitFor(() => expect(journal()).toHaveLength(1))
  await entry(second)
  expect(current()).toContain('5 mm')
  expect(input().value).toBe('6')
  draft(7); cancel(); await entry(second)
  expect(input().value).toBe('6')
  draft(7); await preview()
  // Refuse at the real journal-write boundary after a successful real mesh preview.
  vi.spyOn(useCamStore.getState(), 'addMeshEdit').mockRejectedValueOnce(new Error('test journal adapter refusal'))
  fireEvent.click(screen.getByTestId('resize-hole-anchor-entry-apply'))
  await waitFor(() => expect(screen.getByTestId('resize-hole-anchor-entry-apply-error').textContent).toContain('test journal adapter refusal'), { timeout: 30_000 })
  expect(journal()).toHaveLength(1)
  cancel(); await entry(second)
  expect(input().value).toBe('6')
  cancel()
  // STL resize records have no Edit route; Move Hole records do. Exercise the supported hole Edit.
  await run('model.moveHole'); pick(second)
  await waitFor(() => expect(screen.getByTestId('move-hole-x')).toBeTruthy())
  fireEvent.change(screen.getByTestId('move-hole-x'), { target: { value: '1' } })
  await waitFor(() => expect(screen.getByTestId('move-hole-status').getAttribute('data-status')).toBe('ready'), { timeout: 30_000 })
  fireEvent.click(screen.getByTestId('move-hole-apply'))
  await waitFor(() => expect(screen.queryByTestId('move-hole-entry')).toBeNull(), { timeout: 30_000 })
  const moveId = journal()![1].id
  await run('model.moveHole'); pick({ ...second, axis: { ...second.axis, origin: [second.axis.origin[0] + 1, second.axis.origin[1], second.axis.origin[2]] } })
  await waitFor(() => expect((screen.getByTestId('move-hole-x') as HTMLInputElement).value).toBe('1'))
  fireEvent.change(screen.getByTestId('move-hole-x'), { target: { value: '2' } })
  await waitFor(() => expect(screen.getByTestId('move-hole-status').getAttribute('data-status')).toBe('ready'), { timeout: 30_000 })
  fireEvent.click(screen.getByTestId('move-hole-apply'))
  await waitFor(() => expect(screen.queryByTestId('move-hole-entry')).toBeNull(), { timeout: 30_000 })
  act(() => { modelPort().actions.editFeature!(`stl-edit:${moveId}`) })
  await waitFor(() => expect((screen.getByTestId('move-hole-x') as HTMLInputElement).value).toBe('1'))
  expect(journal()).toHaveLength(3)
  fireEvent.click(screen.getByTestId('move-hole-cancel'))
  const dag = window.__solidsWorkbenchHooks!.dag
  view.unmount()
  runtime = createFakeSceneRuntime(); runtime.projectToCanvasResult = { x: 300, y: 200 }
  render(content(await open('p7-17-stl-isolated')))
  await ready()
  expect(window.__solidsWorkbenchHooks!.dag).not.toBe(dag)
  await entry(second)
  expect(current()).toContain('5 mm')
  expect(input().value).toBe('5')
}, 150_000)
