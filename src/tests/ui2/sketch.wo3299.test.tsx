import { CONSTRAINTS } from '../../ui2/sketch/tools'
// @vitest-environment jsdom
//
// WO-3299 (UI M2 W2-6a): one Sketch workspace for 2D and 3D. A CAM sketch (the Sketch tab) and a
// sketch on a model plane or face (the Model workbench) get the same ribbon, the M1 picture's:
// Create, Modify, Constrain and Exit last, every other tool in its group's caption menu (Project
// and Image under Create, Construction and Delete under Modify, the other constraints, Reference,
// Glyphs and Measure under Constrain); block edit is a mode with its own Exit. The strip holds
// SKETCH, the definition chip (an over-defined sketch opens the conflict card from it), one chip per
// profile and the tool's step words; the Browser is the open sketch's tree (Profiles, Constraints,
// Projected geometry) under its name; the Sketch card is headed by the armed tool, holds its input,
// the sketch's plane, units and grid, the snaps and the status, and ends Cancel and Done. Every
// button runs the shared sketcher engine or the active host's overlay port, so the same press does
// the same thing in both hosts.
import { makeSketchLayer } from '../../lib/sketch/layers'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ComponentType } from 'react'
import { typedMock } from '../support/typedMock'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    get length() { return mem.size },
    clear: () => mem.clear(),
    getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
    key: (i: number) => Array.from(mem.keys())[i] ?? null,
    removeItem: (k: string) => { mem.delete(k) },
    setItem: (k: string, v: string) => { mem.set(k, String(v)) },
  } satisfies Storage,
})

const insertCamImage = vi.fn(async (_file: File) => true)
vi.mock('../../components/panels/sketch/ReferenceImage2d', async importOriginal => typedMock<typeof import('../../components/panels/sketch/ReferenceImage2d')>({
  ...await importOriginal<typeof import('../../components/panels/sketch/ReferenceImage2d')>(),
  insertReferenceImage2dFile: insertCamImage,
}))

const { useCamStore } = await import('../../store')
const { createBlankSketch } = await import('../../lib/sketch/blankSketch')
const { sketcherToolStore, sketcherTools } = await import('../../lib/sketch/sketcher')
const { planConstraintForSelection } = await import('../../lib/sketch/constraintActions')
const { sketchSessionStore } = await import('../../components/model3d/workbench/sketchSessionStore')
const { SelectionReasons } = await import('../../ui2/sketch/toolCard')
const { workbenchOverlaysPort } = await import('../../components/model3d/workbench/workbenchOverlaysPort')
const { ARMABLE_TOOLS } = await import('../../lib/sketch/tools/toolMachine')
const { SKETCH_SECTIONS } = await import('../../components/model3d/workbench/WorkbenchToolRail')
const { publishSketchSessionCommands } = await import('../../components/sketch3d-shared/sessionCommands')
const { createWorkspaceRegistry, WorkspaceRegistryProvider } = await import('../../ui2/registry')
const sketchModule = await import('../../ui2/sketch/registration')
const { resolveMessage } = await import('../../notices')
const { Ribbon } = await import('../../ui2/shell/RibbonBand')
type Registry = import('../../ui2/registry').WorkspaceRegistry
type Workspace = import('../../ui2/registry').Workspace
type Sketch = import('../../lib/sketch/types').Sketch

/** The shell's own table, as WO-3306 registers it (Project, and the Sketch tab's one-button Sketch
 *  group that this lane takes over). */
const { SHELL_RIBBON_GROUPS } = await import('../../ui2/shell/ribbon')
const SHELL = { owner: 'shell', ribbonGroups: SHELL_RIBBON_GROUPS }

function sketchRegistry(): Registry {
  const registry = createWorkspaceRegistry()
  registry.register(SHELL)
  registry.register(sketchModule.registration)
  return registry
}

const groupsOf = (registry: Registry, workspace: Workspace) => registry.ribbonGroups(workspace)

/** The mode watcher the registration mounts once at the root of the New UI. */
function mountModeSync(registry: Registry) {
  const windows = registry.windows()
  expect(windows.map(w => w.id), 'the registration mounts a mode watcher window').toContain('sketch.modes')
  const Sync = windows.find(w => w.id === 'sketch.modes')!.Component
  return render(<WorkspaceRegistryProvider registry={registry}><Sync /></WorkspaceRegistryProvider>)
}

function groupComponent(registry: Registry, workspace: Workspace, id: string): ComponentType {
  const group = groupsOf(registry, workspace).find(g => g.id === id)
  expect(group, `group ${id} in ${workspace}`).toBeDefined()
  expect(group!.Component, `group ${id} draws its own tools`).toBeDefined()
  const C = group!.Component!
  return function InRegistry() { return <WorkspaceRegistryProvider registry={registry}><C /></WorkspaceRegistryProvider> }
}

/** Press a ribbon action the way the shell does: its registered command, else its own run. */
async function pressAction(registry: Registry, action: { commandId?: `${string}.${string}`; run?(): void }, workspace: Workspace) {
  await act(async () => {
    if (action.commandId !== undefined && registry.commandRegistry.get(action.commandId)) await registry.commandRegistry.run(action.commandId, { workspace })
    else action.run?.()
  })
}

/** Open every group caption menu and family menu that is closed (a pick closes its menu). */
function openMenus() {
  for (const b of screen.queryAllByTestId(/-(more|caption)$/)) {
    const id = b.getAttribute('data-testid')!
    const menu = id.endsWith('-more') ? id.replace(/-more$/, '-menu') : `${id}-menu`
    if (screen.queryByTestId(menu) === null) fireEvent.click(b)
  }
}

function renderGroups(registry: Registry, workspace: Workspace) {
  const groups = groupsOf(registry, workspace).filter(g => g.Component !== undefined)
  expect(groups.length, `sketch groups in ${workspace}`).toBeGreaterThan(0)
  return render(<WorkspaceRegistryProvider registry={registry}>{groups.map(g => { const C = g.Component!; return <div key={g.id} data-group={g.id}><C /></div> })}</WorkspaceRegistryProvider>)
}

const line = (id: string, x0: number, y0: number, x1: number, y1: number) =>
  ({ id, kind: 'line' as const, construction: false, start: { x: x0, y: y0 }, end: { x: x1, y: y1 } })

/** The M1 picture's sketch: a 48 x 36 profile, a 20 mm bore and an open two-line ledge, with
 *  their dimensions and constraints. */
function profileSketch(): Sketch {
  const P = (entityId: string, site: 'start' | 'end') => ({ entityId, site })
  return {
    ...createBlankSketch('layer-wo3299', () => 'wo3299'),
    entities: [
      line('l1', 0, 0, 48, 0), line('l2', 48, 0, 48, 36), line('l3', 48, 36, 0, 36), line('l4', 0, 36, 0, 0),
      { id: 'c1', kind: 'circle', construction: false, center: { x: 84, y: 26 }, radius: 10 },
      line('l5', 70, -20, 106, -20), line('l6', 70, -20, 70, -46),
    ],
    constraints: [
      { id: 'p1', kind: 'perpendicular', a: 'l1', b: 'l2' }, { id: 'p2', kind: 'perpendicular', a: 'l2', b: 'l3' },
      { id: 'p3', kind: 'perpendicular', a: 'l3', b: 'l4' }, { id: 'p4', kind: 'perpendicular', a: 'l5', b: 'l6' },
      { id: 'q1', kind: 'parallel', a: 'l1', b: 'l3' }, { id: 'q2', kind: 'parallel', a: 'l2', b: 'l4' },
    ],
    dimensions: [
      { id: 'd1', kind: 'distance', driving: true, value: 48, a: P('l1', 'start'), b: P('l1', 'end') },
      { id: 'd2', kind: 'distance', driving: true, value: 36, a: P('l2', 'start'), b: P('l2', 'end') },
      { id: 'd3', kind: 'diameter', driving: true, value: 20, entityId: 'c1' },
    ],
  }
}

function twoLines(): Sketch {
  return { ...createBlankSketch('layer-wo3299', () => 'wo3299'), entities: [line('a', 0, 0, 10, 0), line('b', 0, 5, 10, 6)] }
}

function openCamSketch(sketch: Sketch = twoLines(), selected: string[] = []) {
  act(() => {
    useCamStore.setState({
      workspace: 'cam',
      viewer: { ...useCamStore.getState().viewer, mode: 'sketch' },
      activeSketch: sketch,
      sketchSelectedIds: selected,
      sketchSolveStatus: null,
      sketchBlockEditId: null,
    })
  })
}

function openModelSketch(sketch: Sketch = twoLines(), selected: string[] = []) {
  act(() => {
    useCamStore.setState({ workspace: 'part', activeSketch: null, sketchSelectedIds: [] })
    sketchSessionStore.setState({ active: true, sketch, selectedIds: selected, solverAvailability: 'ready' })
  })
}

const toolIds = () => screen.queryAllByTestId(/^sketch-tool-/).map(e => e.getAttribute('data-testid')!.slice('sketch-tool-'.length))
const pressed = (testId: string) => screen.getByTestId(testId).getAttribute('aria-pressed')

let unpublish: (() => void) | null = null

beforeEach(() => {
  act(() => {
    sketcherTools.armTool('select')
    sketcherToolStore.setState({ measureOpen: false, constructionMode: false, snapEntity: true, snapGrid: true, snapInference: true })
    sketchSessionStore.end()
    useCamStore.setState({ workspace: 'cam', activeSketch: null, sketchSelectedIds: [], sketchBlockEditId: null, sketchSolveStatus: null, viewer: { ...useCamStore.getState().viewer, mode: 'setup' } })
  })
  insertCamImage.mockClear()
})
afterEach(() => {
  cleanup()
  unpublish?.()
  unpublish = null
  vi.restoreAllMocks()
})

describe('WO-3299 the Sketch ribbon', () => {
  it('shows Create, Modify, Constrain and Insert on the Sketch tab, and no Exit group (one Finish, 11-05)', () => {
    const registry = sketchRegistry()
    // the shell's Project group (WO-3304 moves it to the app bar) is not this lane's
    const groups = groupsOf(registry, 'sketch').filter(g => g.id !== 'project')
    // Repinned 11-05 (owner: "I see no way to add an image as reference in a sketch"): Insert
    // (Project, Image) sits last.
    // Repinned 11-05 (the owner's option C card, "one Finish"): the ribbon has no Exit group; the sketch's
    // Cancel and Finish are in its Properties card header only (pinned in the strip/card tests below)
    expect(groups.map(g => g.id)).toEqual(['sketch.create', 'sketch.modify', 'sketch.constrain', 'sketch.insert'])
    expect(groups.map(g => resolveMessage(g.captionKey))).toEqual(['Create', 'Modify', 'Constrain', 'Insert'])
    // the shell's one-button Sketch group (Edit sketch) is taken over, not shown twice
    expect(groups.some(g => g.id === 'sketch')).toBe(false)
  })

  it('a sketch on a model plane or face opens the same groups, with no ribbon Exit, once its page publishes them', () => {
    const registry = sketchRegistry()
    openModelSketch()
    mountModeSync(registry)
    // nothing published: no Sketch ribbon and no Exit on Model; the rail is the way out
    expect(registry.activeMode('model')).toBeUndefined()
    expect(groupsOf(registry, 'model').map(g => g.id).filter(id => id !== 'project')).toEqual(['model'])
    act(() => { unpublish = publishSketchSessionCommands('model', { finish: vi.fn(), cancel: vi.fn() }) })
    expect(registry.activeMode('model')?.id).toBe('sketch.face')
    const tab = groupsOf(registry, 'sketch').filter(g => g.Component !== undefined)
    // (11-02: the part editor's sketch also carries the Layers drop-down, its own group, first)
    const all = groupsOf(registry, 'model')
    expect(all.some(g => g.id === 'sketch.face.layers')).toBe(true)
    const face = all.filter(g => g.id !== 'sketch.face.layers')
    expect(face.map(g => g.Component), 'the same group components, in the same order').toEqual(tab.map(g => g.Component))
    // Repinned 11-05 (one Finish): no Exit group on the band; Finish and Cancel are the sketch card's
    expect(all.some(g => g.id === 'exit')).toBe(false)
    // the session ends (the rail's own Finish): the Model ribbon comes back
    act(() => { sketchSessionStore.end() })
    expect(registry.activeMode('model')).toBeUndefined()
    expect(groupsOf(registry, 'model').map(g => g.id).filter(id => id !== 'project')).toEqual(['model'])
  })

  it('the shell draws a group\'s own Component in place of its actions; a card-exit mode draws no Exit (R1, one Finish)', () => {
    const registry = sketchRegistry()
    const { unmount } = render(<WorkspaceRegistryProvider registry={registry}><Ribbon active="sketch" captions /></WorkspaceRegistryProvider>)
    const create = screen.queryByTestId('ui2-group-sketch.create')
    expect(create, 'the Create group is in the band').not.toBeNull()
    if (create === null) return
    expect(within(create).getByTestId('sketch-group-create'), 'Create draws its own Component').toBeTruthy()
    expect(within(create).queryByTestId('ui2-ribbon-sketch.tool.line'), 'not the plain actions').toBeNull()
    unmount()

    unpublish = publishSketchSessionCommands('model', { finish: vi.fn(), cancel: vi.fn() })
    openModelSketch()
    mountModeSync(registry)
    render(<WorkspaceRegistryProvider registry={registry}><Ribbon active="model" captions /></WorkspaceRegistryProvider>)
    // Repinned 11-05 (one Finish): the face sketch's mode draws no Exit group (cardExit)
    expect(screen.queryByTestId('ui2-group-exit')).toBeNull()
    expect(screen.queryByTestId('ui2-ribbon-exit')).toBeNull()
  })

  it('a band that does not fit folds plain groups right to left into menus, and never the mode\'s Exit', async () => {
    const registry = createWorkspaceRegistry()
    registry.register(SHELL)
    const ran = vi.fn()
    const plain = (n: number) => ({
      id: `probe.g${n}`, workspace: 'model' as const, order: 300 + n, mode: 'probe.mode', captionKey: 'ui2-sketch.wo3299:project' as const,
      actions: [0, 1, 2].map(i => ({ id: `probe.a${n}${i}`, labelKey: 'ui2-sketch.wo3299:glyphs' as const, run: ran })),
    })
    registry.register({
      owner: 'probe',
      ribbonGroups: [1, 2, 3, 4].map(plain),
      modes: [{ id: 'probe.mode', workspace: 'model', labelKey: 'ui2-sketch.wo3299:sketch', exitLabelKey: 'sketch-and-model-workbench:SketchChrome.finish' }],
    })
    act(() => { registry.enterMode('probe.mode') })
    // the band is 250 wide; each group drawn from its actions needs 100, a folded one 40, Exit 40
    const width = (band: HTMLElement) => [...band.querySelectorAll('[role="group"]')].reduce((w, g) => w + (g.querySelector('[data-testid^="ui2-group-fold-"]') !== null || g.getAttribute('data-testid') === 'ui2-group-exit' ? 40 : 100), 0)
    const sw = vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) { return this.classList.contains('ui2-band') ? width(this) : 0 })
    const cw = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) { return this.classList.contains('ui2-band') ? 250 : 0 })
    try {
      render(<WorkspaceRegistryProvider registry={registry}><Ribbon active="model" captions /></WorkspaceRegistryProvider>)
      // 440 wide; folding right to left: g4 (380), g3 (320), g2 (260), then g1 (200 fits)
      await waitFor(() => expect(screen.queryByTestId('ui2-group-fold-probe.g1')).not.toBeNull())
      for (const n of [2, 3, 4]) expect(screen.queryByTestId(`ui2-group-fold-probe.g${n}`), `g${n} folded`).not.toBeNull()
      expect(within(screen.getByTestId('ui2-group-exit')).getByTestId('ui2-ribbon-exit'), 'Exit never folds').toBeTruthy()
      // a folded group opens its actions in a menu; a pick runs the action and closes it
      fireEvent.click(screen.getByTestId('ui2-group-fold-probe.g3'))
      const menu = screen.getByTestId('ui2-group-fold-probe.g3-menu')
      // (the ribbon drop-down, 10-31: the kit menu's rows)
      expect(within(menu).getAllByRole('menuitem').map(b => b.getAttribute('data-testid'))).toEqual(['ui2-ribbon-probe.a30', 'ui2-ribbon-probe.a31', 'ui2-ribbon-probe.a32'])
      fireEvent.click(within(menu).getByTestId('ui2-ribbon-probe.a31'))
      expect(ran).toHaveBeenCalledTimes(1)
      expect(screen.queryByTestId('ui2-group-fold-probe.g3-menu')).toBeNull()
    } finally {
      sw.mockRestore()
      cw.mockRestore()
    }
  })

  it('has a place for every tool of both of today\'s sketchers', () => {
    const registry = sketchRegistry()
    openModelSketch()
    renderGroups(registry, 'sketch')
    openMenus()
    openMenus()
    const placed = new Set(toolIds())
    const camTools = [...ARMABLE_TOOLS]
    const railTools = SKETCH_SECTIONS.flatMap(s => s.tools.map(t => t.id)).filter(id => id !== 'select')
    expect([...new Set([...camTools, ...railTools])].filter(id => !placed.has(id)), 'tools with no button').toEqual([])
    for (const id of ['sketch-construction', 'sketch-delete', 'sketch-reference', 'sketch-measure', 'sketch-glyphs', 'sketch-pierce']) {
      expect(screen.queryAllByTestId(id), id).toHaveLength(1)
    }
    // (a drop-down row's pin, 10-31, carries the row's test id and -pin)
    const kinds = screen.queryAllByTestId(/^sketch-constraint-(?!.*-pin$)/).map(e => e.getAttribute('data-testid')!.slice('sketch-constraint-'.length))
    const camKinds = CONSTRAINTS.map(c => c.kind)
    expect([...kinds].sort()).toEqual([...camKinds].sort())
  })

  it('a split button arms its family\'s tools and its face remembers the last pick', () => {
    const registry = sketchRegistry()
    openCamSketch()
    const Create = groupComponent(registry, 'sketch', 'sketch.create')
    render(<Create />)
    const family = screen.getByTestId('sketch-family-rectangle')
    fireEvent.click(within(family).getByTestId('sketch-family-rectangle-more'))
    const menu = screen.getByTestId('sketch-family-rectangle-menu')
    expect(within(menu).queryAllByTestId(/^sketch-tool-(?!.*-pin$)/).map(e => e.textContent)).toEqual(['Rectangle', 'Center Rect'])
    fireEvent.click(within(menu).getByTestId('sketch-tool-rect-center'))
    expect(sketcherToolStore.getState().tool).toBe('rect-center')
    expect(screen.queryByTestId('sketch-family-rectangle-menu')).toBeNull()
    expect(pressed('sketch-family-rectangle-face')).toBe('true')
    // Review B-12 (repin, rule 7): pressing the lit face starts the tool again (it put the pointer
    // back to Select, so a first line could quietly not draw); Escape is the way back to Select
    fireEvent.click(screen.getByTestId('sketch-family-rectangle-face'))
    expect(sketcherToolStore.getState().tool).toBe('rect-center')
    act(() => { sketcherTools.armTool('select') })
    fireEvent.click(screen.getByTestId('sketch-family-rectangle-face'))
    expect(sketcherToolStore.getState().tool).toBe('rect-center')
    // a single-tool family is one plain button
    fireEvent.click(screen.getByTestId('sketch-tool-line'))
    expect(sketcherToolStore.getState().tool).toBe('line')
    expect(pressed('sketch-tool-line')).toBe('true')
  })
})

describe('Workflow review B-16 and B-12 (ranks 53 and 49)', () => {
  it('B-16: Horizontal, Vertical, Coincident, Equal and Construction are buttons in Constrain, not in menus', () => {
    const registry = sketchRegistry()
    openModelSketch()
    const { container } = renderGroups(registry, 'sketch')
    const constrain = container.querySelector('[data-group*="constrain"]') ?? container
    for (const id of ['sketch-constraint-horizontal', 'sketch-constraint-vertical', 'sketch-constraint-coincident', 'sketch-constraint-equal', 'sketch-construction']) {
      // before: Horizontal and Vertical were in the group's menu, Construction in Modify's
      expect(constrain.querySelector(`[data-testid="${id}"]`), id).not.toBeNull()
    }
  })

  it('B-12: pressing the armed tool starts it again; it does not turn it off', () => {
    act(() => { sketcherTools.armTool('line') })
    const spec = (sketchModule.registration.commands ?? []).find(c => c.id === 'sketch.tool.line')
    expect(spec, 'the Line command').toBeDefined()
    act(() => { void spec!.run({} as never) })
    // before: 'select', so a first line could quietly not draw
    expect(sketcherToolStore.getState().tool).toBe('line')
  })
})

describe('WO-3299 one set of actions for both hosts', () => {
  it('every ribbon button runs a registered command and shows that command\'s availability', () => {
    const registry = sketchRegistry()
    const run = vi.spyOn(registry.commandRegistry, 'run').mockResolvedValue({ ran: true })
    openModelSketch(twoLines(), ['a'])
    unpublish = publishSketchSessionCommands('model', { finish: vi.fn(), cancel: vi.fn(), insertReferenceImage: vi.fn(async () => {}) })
    mountModeSync(registry)
    renderGroups(registry, 'model')
    // a pick closes its menu: open every closed menu again before each press
    openMenus()
    openMenus()
    // (a drop-down row's pin and Reset pins, 10-31, run no command; nor does the Layers drop-down, 11-02,
    // whose list edits the open sketch's layers directly)
    const ids = [...new Set([...screen.getAllByRole('button'), ...screen.queryAllByRole('menuitem')].map(b => b.getAttribute('data-testid') ?? '').filter(id => id !== '' && id !== 'sketch-layers-button' && !/-(more|caption|pin|reset)$/.test(id)))]
    expect(ids.length).toBeGreaterThan(40)
    for (const id of ids) {
      openMenus()
      // Spline and Slot show in the grid and again in Create's menu (their other kinds): the first
      const b = screen.getAllByTestId(id)[0]
      const before = run.mock.calls.length
      const unavailable = b.getAttribute('aria-disabled') === 'true'
      fireEvent.click(b)
      // an unavailable button does nothing; an available one runs exactly one command
      expect(run.mock.calls.length - before, id).toBe(unavailable ? 0 : 1)
      if (!unavailable) {
        const commandId = run.mock.calls[run.mock.calls.length - 1][0]
        expect(registry.commandRegistry.availability(commandId, { workspace: 'model' }).ready, id).toBe(true)
      }
    }
    // the unavailable ones are exactly the commands whose availability() says not ready
    openMenus()
    const delta = screen.getByTestId('sketch-reference')
    expect(delta.getAttribute('aria-disabled')).toBe(String(!registry.commandRegistry.availability('sketch.reference', { workspace: 'model' }).ready))
  })

  it('Constrain applies through the CAM store in a CAM sketch and through the workbench port on a model face', () => {
    const registry = sketchRegistry()
    const camApply = vi.fn()
    act(() => { useCamStore.setState({ applySketchConstraint: camApply }) })
    const modelApply = vi.spyOn(workbenchOverlaysPort, 'applyConstraint').mockImplementation(() => {})
    const Constrain = groupComponent(registry, 'sketch', 'sketch.constrain')

    // Review B-16 (repin, rule 7): Parallel moved to the group's menu; Equal, still a button, takes
    // the same two lines
    openCamSketch(twoLines(), [])
    const { unmount } = render(<Constrain />)
    const equal = screen.getByTestId('sketch-constraint-equal')
    // nothing selected: the reason the app already gives, and the press does nothing
    expect(equal.getAttribute('aria-disabled')).toBe('true')
    const plan = planConstraintForSelection(twoLines(), [], 'equal')
    expect(plan.ok).toBe(false)
    expect(within(equal.parentElement!).getByRole('tooltip').textContent).toBe(plan.ok ? '' : plan.reason)
    fireEvent.click(equal)
    expect(camApply).not.toHaveBeenCalled()

    openCamSketch(twoLines(), ['a', 'b'])
    expect(screen.getByTestId('sketch-constraint-equal').getAttribute('aria-disabled')).toBe('false')
    fireEvent.click(screen.getByTestId('sketch-constraint-equal'))
    expect(camApply).toHaveBeenCalledWith('equal')
    unmount()

    openModelSketch(twoLines(), ['a', 'b'])
    render(<Constrain />)
    fireEvent.click(screen.getByTestId('sketch-constraint-equal'))
    expect(modelApply).toHaveBeenCalledWith('equal')
    expect(camApply).toHaveBeenCalledTimes(1)
  })

  it('Delete removes the selection through the active host', () => {
    const registry = sketchRegistry()
    const camDelete = vi.fn()
    act(() => { useCamStore.setState({ deleteSketchSelection: camDelete }) })
    const modelDelete = vi.spyOn(workbenchOverlaysPort, 'deleteSelection').mockImplementation(() => {})
    const Modify = groupComponent(registry, 'sketch', 'sketch.modify')
    openCamSketch(twoLines(), ['a'])
    const { unmount } = render(<Modify />)
    openMenus()
    fireEvent.click(screen.getByTestId('sketch-delete'))
    expect(camDelete).toHaveBeenCalledTimes(1)
    unmount()
    openModelSketch(twoLines(), ['a'])
    render(<Modify />)
    openMenus()
    fireEvent.click(screen.getByTestId('sketch-delete'))
    expect(modelDelete).toHaveBeenCalledTimes(1)
  })

  it('Create > Image places a reference image in a CAM sketch and on a model face', async () => {
    const registry = sketchRegistry()
    const Insert = groupComponent(registry, 'sketch', 'sketch.create')
    const png = new File([new Uint8Array([137, 80, 78, 71])], 'trace.png', { type: 'image/png' })

    openCamSketch()
    const { unmount } = render(<Insert />)
    openMenus()
    const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {})
    expect(screen.queryByTestId('sketch-insert-image'), 'Image in the Create menu').not.toBeNull()
    fireEvent.click(screen.getByTestId('sketch-insert-image'))
    expect(click).toHaveBeenCalledTimes(1)
    await act(async () => { fireEvent.change(screen.getByTestId('sketch-insert-image-file'), { target: { files: [png] } }) })
    expect(insertCamImage).toHaveBeenCalledWith(png)
    unmount()

    // a model face whose page has not offered image insert keeps its rail's own button
    openModelSketch()
    const r2 = render(<Insert />)
    openMenus()
    expect(screen.queryByTestId('sketch-insert-image')).toBeNull()
    r2.unmount()
    const modelInsert = vi.fn(async (_file: File) => {})
    unpublish = publishSketchSessionCommands('model', { finish: vi.fn(), cancel: vi.fn(), insertReferenceImage: modelInsert })
    render(<Insert />)
    openMenus()
    fireEvent.click(screen.getByTestId('sketch-insert-image'))
    expect(click).toHaveBeenCalledTimes(2)
    await act(async () => { fireEvent.change(screen.getByTestId('sketch-insert-image-file'), { target: { files: [png] } }) })
    expect(modelInsert).toHaveBeenCalledWith(png)
    expect(insertCamImage).toHaveBeenCalledTimes(1)
  })

  // Repinned 11-05 (the owner's option C card, "one Finish"): the sketch's Finish and Cancel left the
  // ribbon's Exit group for the sketch's Properties card header; they run the same host actions
  it('Finish and Cancel sit in the sketch card\'s header and run the CAM sketch\'s own actions, and the model face\'s', async () => {
    const registry = sketchRegistry()
    const finish = vi.fn()
    const cancel = vi.fn()
    act(() => { useCamStore.setState({ finishSketch: finish, cancelActiveSketch: cancel }) })
    openCamSketch()
    expect(groupsOf(registry, 'sketch').some(g => g.id === 'sketch.exit' || g.id === 'exit'), 'no ribbon Exit').toBe(false)
    const SketchToolCard = registry.propertiesCards('sketch').find(c => c.id === 'sketch.card')!.Component
    const { unmount } = render(<SketchToolCard />)
    const finishBtn = screen.getByTestId('sketch-finish')
    const cancelBtn = screen.getByTestId('sketch-cancel')
    expect(finishBtn.closest('.kit-card-header'), 'in the card header').not.toBeNull()
    fireEvent.click(finishBtn)
    fireEvent.click(cancelBtn)
    expect(finish).toHaveBeenCalledTimes(1)
    expect(cancel).toHaveBeenCalledTimes(1)
    // Finish is the accent button with its check; Cancel the quiet one; each says on hover what it
    // does to the changes (the shell's one tooltip delay, 1 s)
    expect(finishBtn.getAttribute('data-emphasis')).toBe('primary')
    expect(cancelBtn.getAttribute('data-emphasis')).toBe('ghost')
    // Owner 2026-11-09 W2a: header actions use the monochrome line set; finish behavior is unchanged.
    expect(finishBtn.querySelector('[data-icon="check"]')).not.toBeNull()
    fireEvent.mouseEnter(finishBtn)
    await waitFor(() => expect(screen.getByText('Keep changes and close the sketch')).toBeTruthy(), { timeout: 3000 })
    fireEvent.mouseLeave(finishBtn)
    fireEvent.mouseEnter(cancelBtn)
    await waitFor(() => expect(screen.getByText('Discard changes and close the sketch')).toBeTruthy(), { timeout: 3000 })
    fireEvent.mouseLeave(cancelBtn)
    unmount()

    // the model face's: its mode draws no Exit; its commands stay (search, Esc) and run the face's
    const faceFinish = vi.fn()
    const faceCancel = vi.fn()
    unpublish = publishSketchSessionCommands('model', { finish: faceFinish, cancel: faceCancel })
    openModelSketch()
    mountModeSync(registry)
    expect(registry.activeMode('model')?.id).toBe('sketch.face')
    expect(groupsOf(registry, 'model').some(g => g.id === 'exit')).toBe(false)
    await pressAction(registry, registry.activeMode('model')!.exitActions![0], 'model')
    expect(faceCancel).toHaveBeenCalledTimes(1)
    act(() => { registry.exitMode('model') })
    expect(faceFinish).toHaveBeenCalledTimes(1)
    expect(finish).toHaveBeenCalledTimes(1)
  })

  it('block edit is a mode of Sketch; Finish block and Cancel block are in the sketch card\'s header', async () => {
    const registry = sketchRegistry()
    const finishBlock = vi.fn()
    const cancelBlock = vi.fn()
    act(() => { useCamStore.setState({ finishSketchBlockEdit: finishBlock, cancelSketchBlockEdit: cancelBlock }) })
    openCamSketch()
    mountModeSync(registry)
    expect(registry.activeMode('sketch')).toBeUndefined()
    act(() => { useCamStore.setState({ sketchBlockEditId: 'block-1' }) })
    expect(registry.activeMode('sketch')?.id).toBe('sketch.block')
    const groups = groupsOf(registry, 'sketch')
    expect(groups.some(g => g.id === 'project'), 'only the mode\'s groups while it is active').toBe(false)
    expect(groups.some(g => g.id === 'exit'), 'no ribbon Exit (one Finish, 11-05)').toBe(false)
    const SketchToolCard = registry.propertiesCards('sketch').find(c => c.id === 'sketch.card')!.Component
    render(<SketchToolCard />)
    expect(screen.getByTestId('sketch-card-block-finish').textContent).toBe('Finish block')
    fireEvent.click(screen.getByTestId('sketch-card-block-cancel'))
    expect(cancelBlock).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByTestId('sketch-card-block-finish'))
    expect(finishBlock).toHaveBeenCalledTimes(1)
  })
})

describe('WO-3299 strip, Browser and the Sketch card', () => {
  it('the strip holds SKETCH, the definition chip, a chip per profile and the step words; over-defined opens the conflict card', () => {
    const registry = sketchRegistry()
    const items = registry.stripItems('sketch')
    expect(items.map(i => i.id)).toEqual(['sketch.strip'])
    const Strip = items[0].Component
    openCamSketch(profileSketch())
    act(() => { useCamStore.setState({ sketchSolveStatus: { dof: 2, conflicting: [], redundant: [] } }) })
    render(<Strip />)
    expect(screen.getByTestId('sketch-strip').textContent).toMatch(/^Sketch/)
    expect(screen.getByTestId('sketch-definition').textContent).toBe('2 degrees of freedom')
    const chips = screen.getAllByTestId(/^sketch-strip-profile-/)
    expect(chips.map(c => c.textContent)).toEqual(['Profile 1', 'Circle 1', 'Profile 2'])
    fireEvent.click(chips[0])
    expect(useCamStore.getState().sketchSelectedIds).toEqual(['l1', 'l2', 'l3', 'l4'])
    expect(screen.getByTestId('sketch-strip-profile-l1').getAttribute('aria-pressed')).toBe('true')
    act(() => { sketcherTools.armTool('line') })
    expect(screen.getByTestId('sketch-strip-hint').textContent).toBe('Click the start point')
    act(() => { useCamStore.setState({ sketchSolveStatus: { dof: 0, conflicting: ['p1', 'p2'], redundant: [] } }) })
    expect(screen.queryByTestId('sketch-conflict-card')).toBeNull()
    fireEvent.click(screen.getByTestId('sketch-definition'))
    expect(screen.getByTestId('sketch-conflict-card')).toBeTruthy()
  })

  it('P10-7: a sketch with freedom left lists the curves that can still move; pressing one selects it', () => {
    const Strip = sketchRegistry().stripItems('sketch')[0].Component
    openCamSketch(profileSketch())
    act(() => { useCamStore.setState({ sketchSolveStatus: { dof: 2, conflicting: [], redundant: [], fullyDefinedEntities: ['l1', 'l2', 'l3'] } }) })
    render(<Strip />)
    fireEvent.click(screen.getByTestId('sketch-definition'))
    const rows = screen.getByTestId('sketch-free-curves').querySelectorAll('button')
    expect(rows.length).toBeGreaterThan(0)
    expect(screen.queryByTestId('sketch-free-curve-l1')).toBeNull()
    fireEvent.click(rows[0])
    expect(useCamStore.getState().sketchSelectedIds).toEqual([rows[0].getAttribute('data-testid')!.replace('sketch-free-curve-', '')])
  })

  it('the Browser is the open sketch\'s tree under its name: Profiles, Constraints by kind, Projected geometry', () => {
    const registry = sketchRegistry()
    const sections = registry.browserSections('sketch')
    expect(sections.map(s => s.id).sort()).toEqual(['sketch.browser', 'sketch.browser.head'])
    const start = vi.fn()
    act(() => { useCamStore.setState({ startNewSketch: start }) })
    const header = sections.find(s => s.placement === 'header')!
    const Section = sections.find(s => s.placement !== 'header')!.Component
    expect(header.useTitle, 'the Browser names its own header').toBeTypeOf('function')
    const useTitle = header.useTitle!
    const Tools = header.Component
    function Head() { const title = useTitle(); return <header data-testid="head"><span data-testid="head-title">{title}</span><Tools /></header> }
    // no sketch open: the list of sketches under "Sketches". M3-D2: the header has no New sketch +;
    // Design's one way in is the Parts header's New part (it picks the sketch plane first), so the
    // sketch tools no longer start a loose sketch from here. sketch.new stays a command.
    render(<><Head /><Section /></>)
    expect(screen.getByTestId('head-title').textContent).toBe('Sketches')
    expect(screen.getByTestId('sketch-browser-sketches')).toBeTruthy()
    expect(screen.queryByTestId('sketch-new')).toBeNull()
    expect(start).not.toHaveBeenCalled()
    expect(registry.commandRegistry.get('sketch.new')).toBeDefined()
    // a sketch open: its tree, under its name
    openCamSketch(profileSketch())
    expect(screen.getByTestId('head-title').textContent).toBe('Sketch')
    const row = (id: string) => screen.getByTestId(id)
    expect(row('sketch-node-profiles').textContent).toContain('2 closed')
    expect(row('sketch-profile-l1').textContent).toBe('Profile 14 lines')
    expect(row('sketch-profile-c1').textContent).toBe('Circle 1Ø20')
    expect(row('sketch-profile-l5').textContent).toBe('Profile 22 lines')
    expect(row('sketch-node-constraints').textContent).toContain('9')
    expect(row('sketch-browser-constraint-d1').textContent).toBe('48 mmdistance')
    expect(row('sketch-browser-constraint-d3').textContent).toBe('Ø20 mmdiameter')
    expect(row('sketch-kind-perpendicular').textContent).toBe('Perpendicular × 4')
    expect(row('sketch-node-references').textContent).toContain('0')
    fireEvent.click(row('sketch-kind-perpendicular'))
    expect(useCamStore.getState().sketchSelectedIds).toEqual(['p1', 'p2', 'p3', 'p4'])
    expect(screen.queryByTestId('sketch-browser-constraint-p1')).toBeNull()
    fireEvent.click(within(row('sketch-kind-perpendicular')).getByRole('button'))
    expect(row('sketch-browser-constraint-p1')).toBeTruthy()
    fireEvent.click(row('sketch-profile-c1'))
    expect(useCamStore.getState().sketchSelectedIds).toEqual(['c1'])
    // a row deletes its constraint through the store's own action
    const del = vi.fn()
    act(() => { useCamStore.setState({ deleteSketchItems: del }) })
    fireEvent.click(row('sketch-browser-constraint-d1-delete'))
    expect(del).toHaveBeenCalledWith(['d1'])
    // Shift adds a row to the selection and takes it out again, as in the view
    fireEvent.click(row('sketch-profile-l1'), { shiftKey: true })
    expect(useCamStore.getState().sketchSelectedIds).toEqual(['c1', 'l1', 'l2', 'l3', 'l4'])
    fireEvent.click(row('sketch-profile-c1'), { shiftKey: true })
    expect(useCamStore.getState().sketchSelectedIds).toEqual(['l1', 'l2', 'l3', 'l4'])
    // a row lights what it names in the view while hovered (today's hover handle)
    const hover = vi.fn()
    Reflect.set(window, '__cncViewport', { setSketchHover: hover })
    fireEvent.mouseEnter(row('sketch-browser-constraint-p1').parentElement!)
    expect(hover).toHaveBeenLastCalledWith('p1')
    fireEvent.mouseLeave(row('sketch-browser-constraint-p1').parentElement!)
    expect(hover).toHaveBeenLastCalledWith(null)
    Reflect.deleteProperty(window, '__cncViewport')
    // a conflicting row says so in today's word; a projected piece whose source is gone says why
    act(() => { useCamStore.setState({ sketchSolveStatus: { dof: 0, conflicting: ['p1'], redundant: [] } }) })
    expect(row('sketch-browser-constraint-p1').textContent).toContain('conflict')
    act(() => {
      const sk = useCamStore.getState().activeSketch!
      const lost = { ...line('r1', 0, 60, 10, 60), provenance: 'projected', projectionLink: { id: 'pl', sourceKind: 'model-edge', sourceLabel: 'Edge 3', unresolved: true } } as never
      useCamStore.setState({ activeSketch: { ...sk, entities: [...sk.entities, lost] } })
    })
    fireEvent.click(within(row('sketch-node-references')).getByRole('button'))
    expect(row('sketch-reference-r1').textContent).toContain('unresolved')
    // Owner 11-18: no sentence under the row; a red dot, a one-word tooltip, the reason once it is selected
    expect(screen.queryByTestId('sketch-reference-r1-reason')).toBeNull()
    expect(row('sketch-reference-r1').getAttribute('data-status')).toBe('err')
    expect(row('sketch-reference-r1').parentElement!.getAttribute('data-tooltip')?.toLowerCase()).toBe('unresolved')
    expect(document.querySelectorAll('.ui2-sketch-browser p, [data-testid="sketch-browser"] p')).toHaveLength(0)
    {
      const card = render(<SelectionReasons sketch={useCamStore.getState().activeSketch} selectedIds={['r1']} />)
      expect(card.getByTestId('sketch-card-reason-r1').textContent).toContain('"Edge 3" could not be found')
      card.rerender(<SelectionReasons sketch={useCamStore.getState().activeSketch} selectedIds={[]} />)
      expect(card.queryByTestId('sketch-card-reason-r1')).toBeNull()
      card.unmount()
    }
    // the search filters the tree
    fireEvent.click(screen.getByTestId('sketch-browser-search'))
    fireEvent.change(within(screen.getByTestId('sketch-browser-search-field')).getByRole('textbox'), { target: { value: 'circle' } })
    expect(screen.queryByTestId('sketch-profile-l1')).toBeNull()
    expect(screen.getByTestId('sketch-profile-c1')).toBeTruthy()
    fireEvent.click(screen.getByTestId('sketch-browser-search'))
    expect(screen.getByTestId('sketch-profile-l1')).toBeTruthy()
    // a search left open does not carry over to the next sketch
    fireEvent.click(screen.getByTestId('sketch-browser-search'))
    fireEvent.change(within(screen.getByTestId('sketch-browser-search-field')).getByRole('textbox'), { target: { value: 'circle' } })
    openCamSketch({ ...profileSketch(), layers: [makeSketchLayer('layer-other', 'Other')], currentLayerId: 'layer-other' })
    expect(screen.queryByTestId('sketch-browser-search-field')).toBeNull()
    expect(screen.getByTestId('sketch-profile-l1')).toBeTruthy()
  })

  it('the Sketch tab reads "Editing <sketch>" while a sketch is open in it', () => {
    const registry = sketchRegistry()
    const labels = registry.tabLabels('sketch')
    expect(labels.map(l => l.id)).toEqual(['sketch.editing'])
    const useLabel = labels[0].useLabel
    function Label() { return <span data-testid="tab">{useLabel() ?? 'Sketch'}</span> }
    render(<Label />)
    expect(screen.getByTestId('tab').textContent).toBe('Sketch')
    openCamSketch()
    expect(screen.getByTestId('tab').textContent).toBe('Editing Sketch')
    // one part editor (11-02): in the part editor the tab stays Design, whatever sketch state is left
    act(() => { useCamStore.setState({ workspace: 'part' }) })
    expect(screen.getByTestId('tab').textContent).toBe('Sketch')
  })

  it('the Sketch card is headed by the armed tool and holds its input, the sketch, the snaps and the status; Cancel and Done end the tool', () => {
    const registry = sketchRegistry()
    const cards = registry.propertiesCards('sketch')
    // M3-B6: and the card for Sketch with no sketch open (Design makes none by itself)
    expect(cards.map(c => c.kind)).toEqual(['sketch', 'sketch-none'])
    expect(cards[0].matches(useCamStore.getState())).toBe(false)
    openCamSketch(profileSketch())
    act(() => { useCamStore.setState({ sketchSolveStatus: { dof: 2, conflicting: [], redundant: [] } }) })
    expect(cards[0].matches(useCamStore.getState())).toBe(true)
    const Body = cards[0].Component
    expect(cards[0].frame, 'the card draws its own frame: header and footer').toBe('own')
    render(<Body />)
    // the card's own kit frame: title, the "drawing" tag beside it, close and the footer
    const frame = screen.getByTestId('ui2-properties')
    const title = () => frame.querySelector('.kit-card-title')?.textContent
    const tag = () => frame.querySelector('.kit-card-tag')?.textContent ?? null
    const footer = (name: string) => within(frame.querySelector<HTMLElement>('.kit-card-footer')!).getByRole('button', { name })
    expect(title()).toBe('Sketch')
    expect(tag()).toBeNull()
    expect(within(frame.querySelector<HTMLElement>('.kit-card-footer')!).queryByRole('button', { name: 'Done' })).toBeNull()
    expect(screen.queryByTestId('sketch-card-options')).toBeNull()
    expect(screen.getByTestId('sketch-card-dof').textContent).toContain('2')
    expect(screen.getByTestId('sketch-card-profiles').textContent).toContain('2 closed')
    expect(screen.getByTestId('sketch-grid-spacing')).toBeTruthy()
    fireEvent.click(within(screen.getByTestId('sketch-snap-entity')).getByRole('checkbox'))
    expect(sketcherToolStore.getState().snapEntity).toBe(false)
    act(() => { sketcherTools.armTool('rect-center') })
    expect(title()).toBe('Center Rect')
    expect(tag()).toBe('drawing')
    expect(frame.querySelector('.kit-card-tag')?.getAttribute('data-tone')).toBe('accent')
    expect(screen.getByTestId('sketch-card-options').textContent).toMatch(/Step 1 of/)
    // the family's kinds are the Mode choice
    fireEvent.click(within(screen.getByTestId('sketch-card-mode-choice')).getByText('Rectangle'))
    expect(sketcherToolStore.getState().tool).toBe('rect-corner')
    act(() => { sketcherTools.armTool('fillet') })
    expect(screen.getByTestId('sketch-card').textContent).toMatch(/Fillet radius/)
    expect(tag()).toBeNull()
    act(() => { sketcherTools.armTool('polygon') })
    expect(screen.getByTestId('sketch-card').textContent).toMatch(/Sides/)
    // Done with nothing to confirm puts the pointer back to Select, as close does
    fireEvent.click(footer('Done'))
    expect(sketcherToolStore.getState().tool).toBe('select')
    act(() => { sketcherTools.armTool('line') })
    fireEvent.click(within(frame.querySelector<HTMLElement>('.kit-card-header')!).getByRole('button', { name: 'Close' }))
    expect(sketcherToolStore.getState().tool).toBe('select')
    act(() => { sketcherTools.armTool('line') })
    fireEvent.click(footer('Cancel'))
    expect(sketcherToolStore.getState().tool).toBe('select')
    fireEvent.click(footer('Construction'))
    expect(sketcherToolStore.getState().constructionMode).toBe(true)
  })

  it('adds no second key listener: single-key tools stay with the sketch view\'s own handler', () => {
    const registry = sketchRegistry()
    openCamSketch()
    renderGroups(registry, 'sketch')
    fireEvent.keyDown(document, { key: 'l' })
    fireEvent.keyDown(document.body, { key: 'c' })
    expect(sketcherToolStore.getState().tool).toBe('select')
  })

  it('every new word is in en, de, es and fr', () => {
    const files = import.meta.glob<{ default: Record<string, string> }>('../../i18n/locales/*/ui2-sketch.wo3299.ts', { eager: true })
    const byLang = Object.fromEntries(Object.entries(files).map(([path, mod]) => [path.split('/').at(-2)!, mod.default]))
    expect(Object.keys(byLang).sort()).toEqual(['de', 'en', 'es', 'fr'])
    for (const lang of ['de', 'es', 'fr']) expect(Object.keys(byLang[lang]).sort(), lang).toEqual(Object.keys(byLang.en).sort())
  })
})
