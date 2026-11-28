// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import { Box } from 'lucide-react'
import { useCamStore, camSketchDocumentPort } from '../../store'
import { useUiPrefs } from '../../store/uiPrefs'
import { useProjectPicker } from '../../lib/projectOpen/picker'
import { bindSketcherDocument, sketcherTools, sketcherToolStore } from '../../lib/sketch/sketcher'
import { createDefaultRegistry, WorkspaceRegistryProvider } from '../../ui2/registry'
import { Ui2Shell } from '../../ui2/shell'
import { placement } from '../../ui2/setup/placement'
import { clearModelRuntime, publishModelRuntime } from '../../components/model3d/runtime/modelRuntimeTools'
import { sketchSessionStore } from '../../components/model3d/workbench/sketchSessionStore'
import { effectiveShortcut } from '../../commands'

// WebGL hosts are irrelevant to key dispatch; shell, registry, tool handlers and stores are real.
vi.mock('../../ui2/shell/hosts', async () => {
  const { createElement: el } = await import('react')
  const { typedMock } = await import('../support/typedMock')
  return typedMock<typeof import('../../ui2/shell/hosts')>({
    MachineStatusHost: () => el('span'), ViewportHost: () => el('div'),
    ModelWorkspaceHost: () => el('div'), ControlWorkspaceHost: () => el('div'),
    WindowHosts: () => el('div'), useAppWiring: () => {},
  })
})

afterEach(() => { cleanup(); vi.restoreAllMocks(); placement.reset(); sketchSessionStore.end() })

it('F4 reactivates the last Design or Setup tool, retains live settings, and never repeats machine commands', async () => {
  localStorage.clear()
  useUiPrefs.setState({ commandShortcutOverrides: null })
  act(() => {
    useCamStore.getState().newProject()
    useCamStore.getState().closeModal()
    useCamStore.getState().startNewSketch()
  })
  bindSketcherDocument(camSketchDocumentPort)
  // Constraint solving runs in a browser worker; the repeat proof observes the committed entities.
  vi.spyOn(useCamStore.getState(), 'solveSketch').mockImplementation(() => {})
  const registry = createDefaultRegistry()
  render(<WorkspaceRegistryProvider registry={registry}><Ui2Shell /></WorkspaceRegistryProvider>)
  act(() => { useProjectPicker.getState().close() })
  const commands = registry.commandRegistry
  const run = async (id: Parameters<typeof commands.run>[0], workspace: 'setup' | 'sketch' | 'model') => {
    await act(async () => { expect((await commands.run(id, { workspace })).ran).toBe(true) })
  }
  const press = async (target: HTMLElement = document.body, init: KeyboardEventInit = {}) => {
    await act(async () => {
      target.dispatchEvent(new KeyboardEvent('keydown', { key: 'F4', bubbles: true, cancelable: true, ...init }))
      for (let i = 0; i < 8; i++) await Promise.resolve()
    })
  }

  await run('sketch.tool.line', 'sketch')
  const entityCount = () => useCamStore.getState().activeSketch!.entities.filter(e => e.kind === 'line').length
  const drawPolygon = (x: number) => {
    sketcherTools.click({ x, y: 0 }, 0.01, null, false)
    sketcherTools.click({ x: x + 10, y: 0 }, 0.01, null, false)
  }
  const before = entityCount()
  act(() => {
    // Sketch letter keys and pointer menus arm the shared controller directly.
    sketcherTools.armTool('polygon')
    sketcherToolStore.setState({ polygonSides: 9, constructionMode: true })
    drawPolygon(0)
    sketcherTools.armTool('select') // Escape/finishing a tool is not a new tool choice.
  })
  const firstCount = entityCount() - before
  expect(firstCount).toBe(9)
  await press()
  expect(sketcherToolStore.getState().tool, 'repeat re-arms the completed Design tool').toBe('polygon')
  expect(sketcherToolStore.getState()).toMatchObject({ polygonSides: 9, constructionMode: true })
  act(() => { drawPolygon(30) })
  expect(entityCount() - before).toBe(2 * firstCount)
  const partId = useCamStore.getState().activeSketch!.ownerGeometryId!

  // A logical action can share Project's engine state, as Pierce does. Repeat that action,
  // then let a directly armed Project replace it even though the engine tool id is unchanged.
  const sharedAction = vi.fn(() => { sketcherTools.armTool('project') })
  const removeShared = commands.register({ id: 'sketch.sharedAction', labelKey: 'ui2-shell.wo3285:repeatLastTool',
    place: 'sketch', group: 'create', kind: 'choice', repeatable: true,
    availability: () => ({ ready: true }), run: sharedAction })
  await run('sketch.sharedAction', 'sketch')
  act(() => {
    sketcherToolStore.setState({ tool: 'project', chain: null }) // same-tool progress is not a new choice
    sketcherTools.armTool('select')
  })
  await press()
  expect(sharedAction).toHaveBeenCalledTimes(2)
  act(() => { sketcherTools.armTool('project'); sketcherTools.armTool('select') })
  await press()
  expect(sharedAction, 'a direct tool choice replaces the logical action sharing its engine id').toHaveBeenCalledTimes(2)
  expect(sketcherToolStore.getState().tool).toBe('project')
  removeShared()

  act(() => {
    useCamStore.getState().setViewerMode('setup')
    useCamStore.getState().setSelectedGeometry(partId)
  })
  await run('setup.place.rotate', 'setup')
  act(() => { placement.reset() })
  await press()
  expect(placement.get().mode, 'repeat re-arms Setup Rotate').toBe('rotate')

  // The listener's existing guards also cover the new key.
  act(() => { placement.reset() })
  const field = document.createElement('input')
  document.body.append(field)
  await press(field)
  expect(placement.get().mode).toBe('translate')
  field.remove()
  await press(document.body, { repeat: true })
  expect(placement.get().mode).toBe('translate')
  act(() => { useCamStore.getState().openModal('settings') })
  await press()
  expect(placement.get().mode).toBe('translate')
  act(() => { useCamStore.getState().closeModal() })

  const repeat = commands.get('edit.repeatLastTool')!
  expect(repeat.shortcut).toBe('F4')
  expect(commands.list().filter(s => effectiveShortcut(s, null) === 'F4').map(s => s.id)).toEqual([repeat.id])
  const removed = commands.register({ id: 'control.repeatProbe', labelKey: repeat.labelKey,
    place: 'control', group: 'motion', kind: 'momentary', repeatable: true,
    availability: () => ({ ready: true }), run: vi.fn() })
  const motion = commands.get('control.repeatProbe')!.run
  await commands.run('control.repeatProbe', { workspace: 'control' })
  await commands.run(repeat.id, { workspace: 'control' })
  expect(motion).toHaveBeenCalledTimes(1)
  removed()

  // Model tools use the runtime's current handler, not a stale closure saved by repeat.
  const owner = {}
  const modelRun = vi.fn()
  publishModelRuntime(owner, { status: '', busy: false, mode: null, picking: false,
    sections: [{ id: 'create', title: 'Create', tools: [{ testId: 'workbench-extrude', label: 'Extrude', icon: Box, onClick: modelRun }] }] })
  try {
    act(() => { useCamStore.getState().setWorkspace('part') })
    await run('model.extrude', 'model')
    await press()
    expect(modelRun).toHaveBeenCalledTimes(2)
    act(() => {
      sketchSessionStore.setState({ active: true })
      sketcherTools.armTool('polygon')
      sketcherTools.armTool('select')
    })
    await press()
    expect(sketcherToolStore.getState().tool, 'a face sketch repeats its sketch tool inside Model').toBe('polygon')
    expect(modelRun).toHaveBeenCalledTimes(2)
    act(() => { sketchSessionStore.end() })
    act(() => { useCamStore.getState().setWorkspace('cam'); useCamStore.getState().setViewerMode('setup') })
    await press()
    expect(placement.get().mode, 'switching workspaces preserves Setup history').toBe('rotate')
    expect(modelRun).toHaveBeenCalledTimes(2)
  } finally { clearModelRuntime(owner) }
})
