// @vitest-environment jsdom
//
// WO-3300 (UI M2 W2-7a): the Model workbench page splits into a scene runtime and tools, and the
// New UI can mount the runtime without the old page's chrome.
//
// 1. Structure: the workbench page is a host of the runtime (it calls useWorkbenchRuntime) and stays
//    under about 800 lines, as does every file under model3d/runtime/ (M2-PLAN standard 12).
// 2. ModelSceneRuntime mounts the same runtime with no left panel, tool rail, console or status strip,
//    and publishes its tools. Every rail tool is a model.* command with availability() (the architect's
//    7:46 ruling on PR #142): not ready, with a reason that says what makes it ready, exactly when the
//    rail greys the button (checked for every tool in each state), and a pick in progress is the
//    reason while one greys the tools; running model.extrude does what the rail button does (the
//    dialog opens and Apply makes the body). While mounted it is the Model port the New UI's Browser,
//    history and feature card read and act through (WO-3310): suppress, undo, select, the tool running.
// 3. The host can hand the runtime a Browser slot and a status slot: the model tree and the status
//    line draw there (portals, same runtime). While mounted, the runtime publishes the model-face
//    sketch session's Finish, Cancel and reference image through the sketch session seam (WO-3299),
//    and the commands use the ribbon's words for Boolean (model.combine) and Offset plane (model.plane).
// 4. The old page (New UI switch off) keeps every piece of its chrome.
// 5. The New UI shell draws Model on its own grid (the architect's G1 ruling on PR #147): the runtime
//    is the view, the model tree draws in the Browser card and the status line in the strip. The
//    shell's other hosts are stood in for (as in the shell's own test); the Model host is the real
//    runtime.
import { describe, it, expect, afterEach, vi } from 'vitest'
import { Profiler } from 'react'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react'
import { waitForLoadedModel3d as waitFor } from '../model3d/loadTolerantWaitFor'
import { SolidsWorkbenchPage, type SolidsWorkbenchHooks } from '../../components/model3d'
import {
  ModelSceneRuntime,
  getModelRuntimeState,
  modelToolCommandId,
  registerModelToolCommands,
} from '../../components/model3d/runtime'
import { decorateFeatureRow } from '../../components/model3d/runtime/useModelPort'
import { createCommandRegistry, type CommandContext } from '../../commands'
import { createDefaultRegistry } from '../../ui2/registry'
import { sketchSessionCommands } from '../../components/sketch3d-shared/sessionCommands'
import { createLocalGeomService } from '../../geom'
import { fakeCreateSceneRuntime } from '../model3d/fakeSceneRuntime'
import { mintRectangleSketch } from '../model3d/mintRectangleSketch'
import { useCamStore } from '../../store'
import { Ui2Shell } from '../../ui2/shell'
import { modelPort } from '../../ui2/model/modelPort'

vi.mock('../../ui2/shell/hosts', async () => {
  const { createElement: h } = await import('react')
  const { typedMock } = await import('../support/typedMock')
  const runtime = await import('../../components/model3d/runtime')
  const { createLocalGeomService: createClient } = await import('../../geom')
  const { fakeCreateSceneRuntime: createSceneRuntime } = await import('../model3d/fakeSceneRuntime')
  const stand = (id: string) => () => h('div', { 'data-testid': id })
  return typedMock<typeof import('../../ui2/shell/hosts')>({
    MachineStatusHost: () => h('span', { 'data-testid': 'host-machine-status' }),
    ViewportHost: () => h('div', { 'data-testid': 'host-viewport' }),
    ModelWorkspaceHost: ({ modelItemId, browserSlot, statusSlot }: { modelItemId: string | undefined; loading: string; browserSlot: Element | null; statusSlot: Element | null }) =>
      h(runtime.ModelSceneRuntime, { embedded: true, modelItemId, browserSlot, statusSlot, createClient, createSceneRuntime }),
    ControlWorkspaceHost: stand('host-control'),
    WindowHosts: stand('host-windows'),
    useAppWiring: () => {},
  })
})

afterEach(cleanup)

const MODEL3D = join(process.cwd(), 'src', 'components', 'model3d')
const LINE_BUDGET = 800
// "about 800 lines": one statement of the old page (the regen replay executor) is itself ~875 lines
const RUNTIME_FILE_CEILING = 950

function lineCount(path: string): number {
  return readFileSync(path, 'utf8').split('\n').length
}

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? filesUnder(path) : [path]
  })
}

function hooks(): SolidsWorkbenchHooks {
  const h = window.__solidsWorkbenchHooks
  if (h === undefined) throw new Error('__solidsWorkbenchHooks not installed')
  return h
}

function commitField(testId: string, raw: string): void {
  const input = screen.getByTestId(testId).querySelector('input') as HTMLInputElement
  fireEvent.change(input, { target: { value: raw } })
  fireEvent.blur(input)
}

describe('WO-3300 Model scene runtime split', () => {
  it('the workbench page is a host of the runtime, and the split files stay under the size budget', () => {
    const pagePath = join(MODEL3D, 'SolidsWorkbenchPage.tsx')
    const page = readFileSync(pagePath, 'utf8')
    expect(page).toMatch(/\buseWorkbenchRuntime\(/)
    expect(lineCount(pagePath)).toBeLessThanOrEqual(LINE_BUDGET)
    const runtimeFiles = filesUnder(join(MODEL3D, 'runtime'))
    expect(runtimeFiles.length).toBeGreaterThan(10)
    const oversized = runtimeFiles
      .map((path) => ({ path: path.slice(MODEL3D.length + 1), lines: lineCount(path) }))
      .filter((file) => file.lines > RUNTIME_FILE_CEILING)
    expect(oversized).toEqual([])
  })

  it('ModelSceneRuntime mounts the view without the old chrome and runs tools as model.* commands', async () => {
    const registry = createCommandRegistry()
    const undoRegistration = registerModelToolCommands(registry)
    const ctx: CommandContext = { workspace: 'model' }
    // every tool of the old rail is declared as a command of the Model workspace, also in the app's registry
    expect(registry.list({ place: 'model' }).length).toBeGreaterThanOrEqual(32)
    const app = createDefaultRegistry()
    expect(app.commandRegistry.get('model.extrude')?.place).toBe('model')
    expect(app.commandRegistry.list({ place: 'model' }).map((spec) => spec.id)).toEqual(expect.arrayContaining(registry.list({ place: 'model' }).map((spec) => spec.id)))
    // nothing mounted: the commands say what makes them available
    expect(registry.availability('model.extrude', ctx)).toEqual({ ready: false, reason: 'model-runtime.wo3300:reason.openModel' })

    // At every commit, the commands read the same runtime the card shows (the reviewer-2 flake, 11-06):
    // the state the commands read was published a passive effect later than the card's, so a command
    // run just after a card change could still see the last render's greyed tools and not run.
    const lagging: string[] = []
    const atCommit = () => {
      const running = modelPort().snapshot().running?.kind
      if ((running === 'fillet' || running === 'chamfer') && !getModelRuntimeState().picking) lagging.push(`${running} card with no pick in progress`)
    }
    render(<Profiler id="wo3300-commit" onRender={atCommit}><ModelSceneRuntime createClient={createLocalGeomService} createSceneRuntime={fakeCreateSceneRuntime} /></Profiler>)
    await waitFor(() => expect(screen.getByTestId('solids-workbench-canvas')).toBeTruthy())

    // no chrome of the old page: the New UI puts its own ribbon, browser and cards around the view
    expect(screen.queryByTestId('workbench-left-panel')).toBeNull()
    expect(screen.queryByTestId('workbench-split')).toBeNull()
    expect(screen.queryByTestId('workbench-status-strip')).toBeNull()
    expect(screen.queryByTestId('workbench-extrude')).toBeNull()
    expect(screen.queryByTestId('workbench-undo')).toBeNull()

    // the runtime publishes its status and every tool of the old rail, each a registered command
    await waitFor(() => expect(getModelRuntimeState().status).toMatch(/ready/i))
    const toolIds = getModelRuntimeState().sections.flatMap((section) => section.tools.map((tool) => tool.id))
    const expected = [
      'new-sketch', 'extrude', 'revolve', 'sweep', 'loft', 'form', 'relief', 'boolean',
      'offset-plane', 'midplane', 'angle-plane', 'axis', 'plane-through', 'tangent-plane', 'point',
      'push-pull', 'fillet', 'chamfer', 'shell', 'draft', 'hole', 'move-hole', 'resize-hole', 'defeature', 'mirror', 'edit-feature',
      'undo', 'redo', 'import-step', 'export-step', 'export-stl', 'debug-export',
    ]
    expect(toolIds).toEqual(expect.arrayContaining(expected))
    for (const id of toolIds) expect(registry.get(modelToolCommandId(id))?.place).toBe('model')
    expect(modelToolCommandId('push-pull')).toBe('model.pushPull')

    // availability() follows the rail for every tool: ready exactly when its button is not greyed
    const agreesWithRail = () => {
      for (const tool of getModelRuntimeState().sections.flatMap((section) => section.tools)) {
        expect([tool.id, registry.availability(modelToolCommandId(tool.id), ctx).ready]).toEqual([tool.id, !tool.disabled])
      }
    }
    agreesWithRail()
    // availability() follows the rail: no sketch yet, so Extrude is not ready and says why
    expect(registry.availability('model.extrude', ctx)).toEqual({ ready: false, reason: 'model-runtime.wo3300:reason.drawSketchFirst' })
    expect(await registry.run('model.extrude', ctx)).toEqual({ ran: false, availability: { ready: false, reason: 'model-runtime.wo3300:reason.drawSketchFirst' } })
    expect(screen.queryByTestId('extrude-distance')).toBeNull()
    expect(registry.availability('model.newSketch', ctx)).toEqual({ ready: true })

    // with a sketch, model.extrude does what the rail button did: the dialog opens, Apply makes the body
    await mintRectangleSketch({ width: '40', height: '20', offset: '10' })
    await waitFor(() => expect(registry.availability('model.extrude', ctx)).toEqual({ ready: true }))
    agreesWithRail()
    expect(await registry.run('model.extrude', ctx)).toEqual({ ran: true })
    await waitFor(() => expect(screen.getByTestId('extrude-distance')).toBeTruthy())
    commitField('extrude-distance', '20')
    fireEvent.click(screen.getByTestId('dialog-shell-apply'))
    await waitFor(() => expect(hooks().getBodyHandle('F1')).not.toBeUndefined())
    const volume = await hooks().client.measure(hooks().getBodyHandle('F1')!, 'volume')
    expect(Math.abs(volume.value - 16000) / 16000).toBeLessThan(1e-6)
    await waitFor(() => expect(registry.availability('model.undo', ctx)).toEqual({ ready: true }))
    agreesWithRail()
    // a pick in progress greys the other tools, and that is the reason they give
    expect(await registry.run('model.pushPull', ctx)).toEqual({ ran: true })
    await waitFor(() => expect(getModelRuntimeState().picking).toBe(true))
    agreesWithRail()
    expect(registry.availability('model.newSketch', ctx)).toEqual({ ready: false, reason: 'model-runtime.wo3300:reason.pickInProgress' })
    expect(registry.availability('model.fillet', ctx)).toEqual({ ready: false, reason: 'model-runtime.wo3300:reason.pickInProgress' })

    // the Model port (WO-3310's Browser, history and card) is the runtime's while mounted: rows act on the model
    const port = modelPort()
    expect(port.actions.toggleSuppress).toBeTypeOf('function')
    await waitFor(() => expect(port.snapshot().features.some((row) => row.id === 'F1')).toBe(true))
    // rows carry their tool's icon, and a sketch names its plane
    expect(port.snapshot().features.find((row) => row.id === 'F1')?.icon).toBe('extrude')
    const sketchRow = port.snapshot().features.find((row) => row.kind === 'sketch')!
    const nodes: Record<string, { payload: Record<string, unknown> }> = {
      [sketchRow.id]: { payload: { planeNodeId: 'DP1' } }, DP1: { payload: { name: 'Top face plane', datumType: 'plane' } },
    }
    const dag = { getNode: (id: string) => nodes[id] } as unknown as Parameters<typeof decorateFeatureRow>[0]
    expect(decorateFeatureRow(dag, sketchRow).meta).toBe('Top face plane')
    expect(decorateFeatureRow(dag, { ...sketchRow, id: 'DP1', kind: 'datum' }).icon).toBe('plane')
    port.actions.toggleSuppress?.('F1')
    await waitFor(() => expect(port.snapshot().features.find((row) => row.id === 'F1')?.suppressed).toBe(true))
    // P7-16: Push/Pull's pick is still armed, so the first Undo leaves it (as Esc does) and undoes
    // nothing; the next Undo undoes the suppress
    port.actions.undo?.()
    await waitFor(() => expect(getModelRuntimeState().picking).toBe(false))
    expect(port.snapshot().features.find((row) => row.id === 'F1')?.suppressed).toBe(true)
    port.actions.undo?.()
    await waitFor(() => expect(port.snapshot().features.find((row) => row.id === 'F1')?.suppressed).toBe(false))
    port.actions.select?.('F1')
    await waitFor(() => expect(port.snapshot().selectedId).toBe('F1'))
    expect(await registry.run('model.extrude', ctx)).toEqual({ ran: true })
    await waitFor(() => expect(port.snapshot().running).toMatchObject({ kind: 'extrude', mode: 'create', icon: 'extrude', titleKey: 'sketch-and-model-workbench:SolidsWorkbenchPage.extrude' }))
    // the Extrude dialog's values are the card's sections, and an edit from the card is the dialog's edit
    await waitFor(() => expect(port.snapshot().running?.sections?.map((section) => section.id)).toEqual(['input', 'extent', 'result', 'options']))
    const fieldOf = (id: string) => port.snapshot().running?.sections?.flatMap((section) => section.fields).find((field) => field.id === id)
    port.actions.setField?.('distance', 7)
    await waitFor(() => expect(fieldOf('distance')).toMatchObject({ kind: 'number', value: 7 }))
    expect((screen.getByTestId('extrude-distance').querySelector('input') as HTMLInputElement).value).toBe('7')
    port.actions.setField?.('boolMode', 'add')
    await waitFor(() => expect(fieldOf('target')).toMatchObject({ kind: 'select' }))
    // the prompt bar: nothing to wait for with a profile ready; Up to face waits for its pick
    expect(port.snapshot().running?.prompt).toBeUndefined()
    port.actions.setField?.('endCondition', 'toFace')
    await waitFor(() => expect(port.snapshot().running?.prompt).toBe('Pick face or plane'))
    expect(fieldOf('endTarget')).toMatchObject({ kind: 'reference', label: 'Pick face or plane', value: null })
    expect(fieldOf('terminalOffset')).toMatchObject({ kind: 'number' })
    // the card stands in for the dialog: still mounted (it owns the values), not drawn
    expect(screen.getByTestId('model-runtime-dialogs').dataset.cardStandsIn).toBe('true')
    expect(screen.getByTestId('model-runtime-dialogs').hidden).toBe(true)
    port.actions.cancel?.()
    await waitFor(() => expect(port.snapshot().running).toBeNull())
    expect(screen.queryByTestId('extrude-distance')).toBeNull()
    // Fillet: its palette's values are the card's, the prompt asks for edges, and the card stands in for the palette
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(getModelRuntimeState().picking).toBe(false))
    expect(await registry.run('model.fillet', ctx)).toEqual({ ran: true })
    await waitFor(() => expect(port.snapshot().running).toMatchObject({ kind: 'fillet', icon: 'fillet', prompt: 'Select edges in the viewport',
      applyBlocked: 'sketch-and-model-workbench:FilletDialog.selectEdgesInTheViewport' }))
    expect(port.snapshot().running?.sections?.map((section) => section.id)).toEqual(['input', 'size'])
    expect(fieldOf('edges')).toMatchObject({ kind: 'reference', value: null, count: 0, active: true })
    port.actions.setField?.('radius', 3)
    await waitFor(() => expect(fieldOf('radius')).toMatchObject({ kind: 'number', value: 3 }))
    expect((screen.getByTestId('fillet-radius').querySelector('input') as HTMLInputElement).value).toBe('3')
    expect(screen.getByTestId('fillet-workspace-palette').hidden).toBe(true)
    port.actions.cancel?.()
    await waitFor(() => expect(port.snapshot().running).toBeNull())
    // Chamfer: the same card, with its distance
    expect(await registry.run('model.chamfer', ctx)).toEqual({ ran: true })
    await waitFor(() => expect(port.snapshot().running).toMatchObject({ kind: 'chamfer', icon: 'chamfer', prompt: 'Select edges in the viewport' }))
    expect(port.snapshot().running?.sections?.map((section) => section.id)).toEqual(['input', 'size'])
    port.actions.setField?.('distance', 1.5)
    await waitFor(() => expect(fieldOf('distance')).toMatchObject({ kind: 'number', value: 1.5 }))
    expect((screen.getByTestId('chamfer-distance').querySelector('input') as HTMLInputElement).value).toBe('1.5')
    expect(screen.getByTestId('chamfer-workspace-palette').hidden).toBe(true)
    port.actions.cancel?.()
    await waitFor(() => expect(port.snapshot().running).toBeNull())
    // Construct: Axis, Plane and Point give the card their type, pick and options
    expect(await registry.run('model.axis', ctx)).toEqual({ ran: true })
    await waitFor(() => expect(port.snapshot().running).toMatchObject({ kind: 'axis', icon: 'axis',
      applyBlocked: 'sketch-and-model-workbench:AxisDialog.pickInTheViewport' }))
    expect(port.snapshot().running?.prompt).toBeTypeOf('string')
    expect(fieldOf('pick')).toMatchObject({ kind: 'reference', value: null, active: true })
    port.actions.setField?.('flip', true)
    await waitFor(() => expect((screen.getByTestId('axis-flip') as HTMLInputElement).checked).toBe(true))
    port.actions.setField?.('type', 'edge')
    await waitFor(() => expect(fieldOf('type')).toMatchObject({ kind: 'select', value: 'edge' }))
    port.actions.cancel?.()
    await waitFor(() => expect(port.snapshot().running).toBeNull())
    expect(await registry.run('model.plane', ctx)).toEqual({ ran: true })
    await waitFor(() => expect(port.snapshot().running).toMatchObject({ kind: 'offset-plane', icon: 'plane' }))
    expect(port.snapshot().running?.sections?.map((section) => section.id)).toEqual(['input', 'size', 'options'])
    port.actions.setField?.('distance', 5)
    await waitFor(() => expect((screen.getByTestId('offset-plane-distance') as HTMLInputElement).value).toBe('5'))
    port.actions.cancel?.()
    await waitFor(() => expect(port.snapshot().running).toBeNull())
    expect(await registry.run('model.point', ctx)).toEqual({ ran: true })
    await waitFor(() => expect(port.snapshot().running).toMatchObject({ kind: 'point-datum', icon: 'point-3d',
      applyBlocked: 'sketch-and-model-workbench:ConstructDatumDialog.pickInTheViewport' }))
    expect(port.snapshot().running?.sections?.map((section) => section.id)).toEqual(['input'])
    port.actions.cancel?.()
    await waitFor(() => expect(port.snapshot().running).toBeNull())

    expect(lagging, 'the commands lag the card at a commit').toEqual([])

    // unmounted: the commands go back to "open the Model workspace first"
    cleanup()
    expect(getModelRuntimeState().mounted).toBe(false)
    expect(registry.availability('model.undo', ctx)).toEqual({ ready: false, reason: 'model-runtime.wo3300:reason.openModel' })
    expect(modelPort()).not.toBe(port)
    undoRegistration()
  }, 60_000)

  it('the host gives the runtime Browser and status slots, and the model sketch session is published', async () => {
    const registry = createCommandRegistry()
    const undoRegistration = registerModelToolCommands(registry)
    expect(modelToolCommandId('boolean')).toBe('model.combine')
    expect(modelToolCommandId('offset-plane')).toBe('model.plane')
    expect(registry.get('model.combine')?.place).toBe('model')
    expect(registry.get('model.plane')?.place).toBe('model')
    expect(sketchSessionCommands('model')).toBeUndefined()

    const browserSlot = document.body.appendChild(document.createElement('div'))
    const statusSlot = document.body.appendChild(document.createElement('div'))
    render(
      <ModelSceneRuntime
        createClient={createLocalGeomService}
        createSceneRuntime={fakeCreateSceneRuntime}
        browserSlot={browserSlot}
        statusSlot={statusSlot}
      />,
    )
    await waitFor(() => expect(getModelRuntimeState().status).toMatch(/ready/i))
    // the model tree and the status line draw in the host's slots, nothing else of the chrome
    expect(within(browserSlot).getByTestId('workbench-left-panel')).toBeTruthy()
    expect(within(browserSlot).getByTestId('workbench-left-panel-collapse')).toBeTruthy()
    expect(within(statusSlot).getByTestId('workbench-status-strip').textContent).toMatch(/ready/i)
    expect(screen.queryByTestId('workbench-split')).toBeNull()
    expect(screen.queryByTestId('workbench-extrude')).toBeNull()

    // the sketch session's own Finish, Cancel and Image, for the New UI's Sketch ribbon
    const session = sketchSessionCommands('model')
    expect(session).toBeDefined()
    expect(typeof session?.finish).toBe('function')
    expect(typeof session?.cancel).toBe('function')
    expect(typeof session?.insertReferenceImage).toBe('function')

    cleanup()
    expect(sketchSessionCommands('model')).toBeUndefined()
    browserSlot.remove()
    statusSlot.remove()
    undoRegistration()
  }, 60_000)

  it('the New UI shell draws Model on its grid: runtime as the view, the registered Browser and history in place of the runtime\'s tree and status line', async () => {
    window.history.replaceState(null, '', '/?newui=1')
    useCamStore.setState({ workspace: 'part', activeModal: null })
    render(<Ui2Shell />)
    const host = screen.getByTestId('part-workspace-host')
    expect(host.className).toBe('ui2-cam')
    expect(host.dataset.active).toBe('true')
    const view = within(host).getByTestId('ui2-model-view')
    await waitFor(() => expect(within(view).getByTestId('solids-workbench-canvas')).toBeTruthy())
    // WO-3310 registers the Model Browser (header and groups) and the history strip, so the runtime's
    // own tree and status line give way to them
    await waitFor(() => expect(within(host).getByTestId('ui2-browser-section-model-bodies')).toBeTruthy())
    // Option C (11-05, repinned): the Browser header's title names the open part and is the parts switch
    expect(within(host).getByTestId('model-switcher-title')).toBeTruthy()
    expect(screen.queryByTestId('design-partbar')).toBeNull()
    // still mounted (the drawings list behind Drawing mode lives there) but hidden
    expect((screen.getByTestId('ui2-model-browser-slot') as HTMLElement).hidden).toBe(true)
    expect((screen.getByTestId('ui2-model-status') as HTMLElement).hidden).toBe(true)
    await waitFor(() => expect(within(screen.getByTestId('ui2-model-status')).getByTestId('workbench-status-strip').textContent).toMatch(/ready/i))
    expect(within(host).getByTestId('ui2-model-card-properties')).toBeTruthy()
    // none of the old page's own chrome
    for (const testId of ['workbench-split', 'workbench-extrude', 'workbench-undo']) expect(screen.queryByTestId(testId)).toBeNull()

    // on another tab Model is hidden, not unmounted, and its status line leaves with the strip
    useCamStore.setState({ workspace: 'cam' })
    await waitFor(() => expect(screen.getByTestId('part-workspace-host').dataset.active).toBe('false'))
    expect(within(screen.getByTestId('part-workspace-host')).getByTestId('solids-workbench-canvas')).toBeTruthy()
    expect(screen.queryByTestId('ui2-model-status')).toBeNull()
    expect(screen.queryByTestId('workbench-status-strip')).toBeNull()
    window.history.replaceState(null, '', '/')
  }, 60_000)

  it('the old page keeps its chrome with the New UI switch off', async () => {
    render(<SolidsWorkbenchPage createClient={createLocalGeomService} createSceneRuntime={fakeCreateSceneRuntime} />)
    await waitFor(() => expect(screen.getByTestId('solids-workbench-status').textContent).toMatch(/ready/i))
    for (const testId of ['workbench-left-panel', 'workbench-split', 'workbench-status-strip', 'workbench-extrude', 'workbench-undo', 'solids-workbench-canvas']) {
      expect(screen.getByTestId(testId)).toBeTruthy()
    }
  }, 60_000)
})
