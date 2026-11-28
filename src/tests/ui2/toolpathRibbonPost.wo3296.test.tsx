import { fixturePath } from '../../../tools/lib/evidence-paths.mjs'
// @vitest-environment jsdom
//
// WO-3296 (UI M2 W2-3): the Toolpath ribbon, the Operations browser section and Post as a Toolpath
// group. The lane registers through the registry shapes of WO-3306; this test drives its
// registration, its components and the store the same way the shell will.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { typedMock } from '../support/typedMock'
import type { Project, Setup } from '../../types'

vi.mock('../../lib/stlCache', () => typedMock<typeof import('../../lib/stlCache')>({
  cacheSTL: vi.fn(async () => {}),
  loadCachedSTL: vi.fn(async () => null),
  removeCachedSTL: vi.fn(async () => {}),
}))
vi.mock('../../lib/stepCache', () => typedMock<typeof import('../../lib/stepCache')>({
  cacheStep: vi.fn(async () => {}),
  loadCachedStep: vi.fn(async () => null),
  loadCachedStepDisplay: vi.fn(async () => null),
  removeCachedStep: vi.fn(async () => {}),
}))

const { useCamStore } = await import('../../store')
const { resetDocumentHolder } = await import('../../doc/documentHolder')
const { registration: toolpath } = await import('../../ui2/toolpath/registration')
const { registration: post } = await import('../../ui2/post/registration')
const { OperationsSection } = await import('../../ui2/toolpath/OperationsSection')
const { GRID_2D, GRID_3D } = await import('../../ui2/toolpath/opTypes')
const { PostWorkspaceHost } = await import('../../ui2/post/PostSlots')
const { postActions } = await import('../../ui2/post/postHosts')
const { Button: KitButton } = await import('../../components/kit')
// the Browser frame's shared search and fold state (WO-3294); a source from before it has none to reset
const FRAME_STATE = '../../ui2/browser/frameState'
const frame = await import(/* @vite-ignore */ FRAME_STATE).catch(() => undefined) as typeof import('../../ui2/browser/frameState') | undefined
const { postProject } = await import('../../lib/post/postProject')
const { UCCNC_CONFIG } = await import('../../lib/post/dialects/uccnc')
const { makeOp: baseOp, makeStock, makeTool, makeWcs, move, stampGenerationCurrent } = await import('../post/helpers')

const { smartHeightAuthorityFixture } = await import('../helpers/smartHeightAuthorityFixture')

function makeOp(overrides: Parameters<typeof baseOp>[0]) {
  const op = baseOp(overrides)
  op.smartHeight = smartHeightAuthorityFixture(op.type, { heights: op.heights })
  return op
}

const state = () => useCamStore.getState()
const cut = (x: number) => [move({ type: 'rapid', x, y: 10, z: 5 }), move({ x: x + 20, y: 30, z: -1 })]

function seedProject(): Project {
  resetDocumentHolder()
  state().newProject()
  const tool = makeTool()
  state().addTool(tool)
  state().addSetup({ id: 's1', name: 'Top', wcs: makeWcs({ id: 'wcs-s1', label: 'G54', fixtureOffset: 54 }),
    stock: makeStock(), notes: '', operations: [] } as Setup)
  state().addOperation('s1', makeOp({ id: 'a', name: 'Outline', type: 'contour_2d', toolId: tool.id, toolpathMoves: cut(10) }))
  state().addOperation('s1', makeOp({ id: 'b', name: 'Pocket', type: 'pocket_2d', toolId: tool.id, toolpathMoves: cut(40) }))
  const project = structuredClone({ ...state().project, toolLibrary: state().toolLibrary }) as Project
  const setup = project.setups.find(s => s.id === 's1')!
  for (const op of setup.operations) stampGenerationCurrent(project, setup, op, project.toolLibrary.find(t => t.id === op.toolId)!)
  return project
}

const byId = (id: string): HTMLElement => {
  const el = screen.queryByTestId(id)
  expect(el, `${id} is on screen`).not.toBeNull()
  return el as HTMLElement
}
const ids = (list: readonly { id: string }[] | undefined) => (list ?? []).map(x => x.id)
const commandRun = (id: string) => {
  const spec = [...(toolpath.commands ?? []), ...(post.commands ?? [])].find(c => c.id === id)
  expect(spec, `command ${id} is registered`).toBeDefined()
  act(() => { void spec?.run({ workspace: 'toolpath' }) })
}

beforeEach(() => {
  frame?.browserFrame.reset()
  localStorage.clear()
  seedProject()
  useCamStore.setState({ activeModal: null })
})
afterEach(cleanup)

describe('WO-3296 Toolpath ribbon', () => {
  it('registers the 2D, 3D, Generate and Output groups in ribbon order, laid out as the M1 picture', () => {
    // the Toolpath ribbon; Play mode's Back to Toolpath (M3 B7) sits in the Play ribbon
    const groups = [...(toolpath.ribbonGroups ?? []), ...(post.ribbonGroups ?? [])].filter(g => g.workspace === 'toolpath').sort((a, b) => a.order - b.order)
    // M3 File/Help: one Output group (Post, Export G-code, Send to Control); the post library rows and
    // the setup sheet moved to the File menu and stay declared commands
    expect(ids(groups)).toEqual(['toolpath-2d', 'toolpath-3d', 'toolpath-generate', 'post'])
    expect(groups.every(g => g.workspace === 'toolpath')).toBe(true)
    // M1: the common types are big icon buttons, the rest stacked small rows; Stop and Macro sit in 2D
    expect(GRID_2D.map(g => g.type)).toEqual([
      'face', 'adaptive_clearing_2d', 'pocket_2d', 'contour_2d', 'drill', 'chamfer', 'engrave', 'vcarve', 'thread_mill', 'bore', 'pattern'])
    expect(GRID_3D.map(g => g.type)).toEqual([
      'parallel_3d', 'waterline_3d', 'scallop_3d', 'pencil_3d', 'steep_shallow_3d', 'adaptive_3d'])
    const big = (g: (typeof groups)[number]) => g.actions.filter(a => a.form === 'big').map(a => a.id)
    expect(big(groups[0])).toEqual(['new-face', 'new-adaptive_clearing_2d', 'new-pocket_2d', 'new-contour_2d', 'new-drill'])
    expect(groups[0].actions.slice(-2).map(a => a.commandId)).toEqual(['toolpath.operatorStop', 'toolpath.runMacro'])
    expect(big(groups[1])).toEqual(['new-parallel_3d', 'new-waterline_3d', 'new-adaptive_3d'])
    // types the M1 band does not draw open from the group caption's menu
    const menu = (g: (typeof groups)[number]) => g.actions.filter(a => a.form === 'menu').map(a => a.id)
    // review C-05 re-cut: Pattern keeps its button (the card now creates it); C-06: Slot joins them
    // Rule 7 repin (W2d WO-3386, recon D): Operator stop and Run macro are the 2D group's less used
    // entries, in its caption menu only
    expect(menu(groups[0])).toEqual(['new-bore', 'new-pattern', 'new-slot', 'operator-stop', 'run-macro'])
    // Owner 2026-11-08 C8: roughing is a visible button, like finishing.
    expect(menu(groups[1])).toEqual([])
    expect(groups[2].actions.map(a => a.commandId)).toEqual(['toolpath.generate', 'toolpath.generateAll', 'tools.open'])
    expect(big(groups[2])).toEqual(['generate', 'generate-all', 'feeds'])
    expect(groups[3].actions.map(a => a.commandId)).toEqual(['toolpath.post', 'post.export', 'post.sendToControl'])
    expect((post.commands ?? []).map(c => c.id)).toEqual(
      ['toolpath.post', 'post.importPost', 'post.sharePost', 'post.savePostAs', 'post.export', 'post.setupSheet', 'post.sendToControl'])
    // every toolpath button that the icon set covers draws its icon; every button has a form
    for (const g of groups.slice(0, 3)) for (const a of g.actions) {
      expect(a.form, a.id).toBeDefined()
      const { container, unmount } = render(<KitButton kind="momentary" form={a.form === 'menu' ? 'small' : a.form} icon={a.icon} label={a.id} onPress={() => {}} />)
      expect(container.querySelector('.kit-icon svg'), `${a.id} draws its icon ${a.icon}`).not.toBeNull()
      unmount()
    }
  })

  it('Feeds & speeds opens the tool library, where each tool keeps its feeds and speeds', () => {
    const feeds = toolpath.ribbonGroups?.find(g => g.id === 'toolpath-generate')?.actions.find(a => a.id === 'feeds')
    act(() => { feeds?.run?.() })
    expect(state().activeModal).toBe('tool-library')
  })

  it('a type press opens the Operation card on its own type (M3 B11); no press opens the old New Operation window', async () => {
    const { createCommandId } = await import('../../ui2/operation-card/commands')
    const group = toolpath.ribbonGroups?.find(g => g.id === 'toolpath-2d')
    expect(group, 'the 2D group is registered').toBeDefined()
    expect(group?.actions[2]?.commandId).toBe(createCommandId('pocket_2d'))
    // review C-05 (repinned): Pattern's button opened the old full-screen window on Contour; it now
    // names the card's own Pattern create, and no type press opens that window
    expect(group?.actions.find(a => a.id === 'new-pattern')?.commandId).toBe(createCommandId('pattern'))
    for (const g of toolpath.ribbonGroups ?? []) for (const a of g.actions.filter(x => x.id.startsWith('new-'))) {
      act(() => { a.run?.() })
      expect(state().activeModal, a.id).not.toBe('new-operation')
    }
  })

  it('review C-06: Slot (centerline) is in the 2D menu and opens the card on an Engrave set to Trace on the line', async () => {
    const slot = toolpath.ribbonGroups?.find(g => g.id === 'toolpath-2d')?.actions.find(a => a.id === 'new-slot')
    expect(slot, 'Slot is in the 2D group').toBeDefined()
    expect(slot?.form).toBe('menu')
    const { registration: card } = await import('../../ui2/operation-card/registration')
    const spec = (card.commands ?? []).find(c => c.id === slot?.commandId)
    expect(spec, `command ${slot?.commandId} is registered`).toBeDefined()
    act(() => { void spec?.run({ workspace: 'toolpath' }) })
    const { useOperationCreateTarget } = await import('../../ui2/operation-card/createTarget')
    const target = useOperationCreateTarget.getState()
    // the same Engrave the New Operation window's shortcut makes (WO-3250): no new operation type
    expect(target?.opType).toBe('engrave')
    expect([target?.values['params.mode'], target?.values['params.side'], target?.values['params.engraveStyle'], target?.values['params.useWidthForDepth']])
      .toEqual(['trace', 'center', 'plain', false])
    expect(target?.draft.name).toBe('Slot')
    expect(state().activeModal).not.toBe('new-operation')
    act(() => { useOperationCreateTarget.setState(null, true) })
  })

  it('review C-05 re-cut: the Pattern button opens the card on Pattern, and a Pattern draft creates', async () => {
    const card = await import('../../ui2/operation-card/createTarget')
    const { registration: cardReg } = await import('../../ui2/operation-card/registration')
    // a Pattern cuts inside the setup's stock: give s1 one, as the Setup workspace does
    const stock = { id: 'stock-1', name: 'Stock 1', mode: 'explicit', position: { x: 0, y: 0, z: 0 },
      bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 100, y: 80, z: 20 }, size: { x: 100, y: 80, z: 20 }, center: { x: 50, y: 40, z: 10 } } }
    act(() => { useCamStore.setState(st => ({ project: { ...st.project, stocks: [stock] as never,
      setups: st.project.setups.map(x => x.id === 's1' ? { ...x, wcs: { ...x.wcs, stockId: stock.id } } : x) } })) })
    const button = toolpath.ribbonGroups?.find(g => g.id === 'toolpath-2d')?.actions.find(a => a.id === 'new-pattern')
    const spec = (cardReg.commands ?? []).find(c => c.id === button?.commandId)
    expect(spec, `command ${button?.commandId} is registered`).toBeDefined()
    act(() => { void spec?.run({ workspace: 'toolpath' }) })
    const target = card.useOperationCreateTarget.getState()
    expect(target?.opType, 'the card opens on Pattern').toBe('pattern')
    expect(state().activeModal, 'not the old window').not.toBe('new-operation')
    act(() => { card.editLiveDraft('toolId', state().toolLibrary[0].id) })
    const result = card.createFromDraft(card.useOperationCreateTarget.getState()!)
    expect(result, JSON.stringify(result)).toMatchObject({ ok: true })
    const made = state().project.setups.find(x => x.id === 's1')?.operations.filter(op => op.type === 'pattern') ?? []
    expect(made, 'one Pattern operation is in the setup').toHaveLength(1)
  })

  it('review C-05 re-cut: the Operations "+" opens the window on the selected operation type, or its default', async () => {
    const { takeNewOperationTypeHint } = await import('../../store/slices/toolpaths')
    const { startOperation } = await import('../../ui2/toolpath/actions')
    const card = await import('../../ui2/operation-card/createTarget')
    takeNewOperationTypeHint()
    act(() => { state().setActiveOperation('b') })
    act(() => { startOperation() })
    expect(state().activeModal).toBe('new-operation')
    expect(takeNewOperationTypeHint(), 'on the selected Pocket').toBe('pocket_2d')
    act(() => { state().closeModal(); state().setActiveOperation(null) })
    act(() => { startOperation() })
    expect(state().activeModal).toBe('new-operation')
    expect(takeNewOperationTypeHint(), 'nothing selected: the window\'s default').toBeNull()
    act(() => { state().closeModal() })
    // a selected Pattern opens the card on Pattern (the window has no Pattern)
    act(() => { state().addOperation('s1', makeOp({ id: 'p', name: 'Rose', type: 'pattern', toolId: state().toolLibrary[0].id })); state().setActiveOperation('p') })
    act(() => { startOperation() })
    expect(state().activeModal).not.toBe('new-operation')
    expect(card.useOperationCreateTarget.getState()?.opType).toBe('pattern')
    card.cancelOperationCreate()
  })

  it('Generate and Generate all run the compute actions of G and Shift+G', () => {
    const one = vi.fn(async () => {})
    const all = vi.fn(async () => {})
    useCamStore.setState({ computeOperationToolpath: one, computeAllToolpaths: all })
    act(() => state().setActiveOperation('b'))
    commandRun('toolpath.generate')
    expect(one).toHaveBeenCalledWith('s1', 'b')
    commandRun('toolpath.generateAll')
    expect(all).toHaveBeenCalledTimes(1)
  })

  it('Generate, Generate all and the type grid say why they are unavailable, and are ready once there is something to act on', () => {
    const availability = (id: string) => {
      const spec = (toolpath.commands ?? []).find(c => c.id === id)
      expect(spec, `command ${id} is registered`).toBeDefined()
      return spec?.availability({ workspace: 'toolpath' })
    }
    const setActive = (setupId: string | null, opId: string | null) =>
      act(() => { useCamStore.setState({ project: { ...state().project, activeSetupId: setupId, activeOperationId: opId } }) })
    setActive('s1', 'b')
    expect(availability('toolpath.generate')).toEqual({ ready: true })
    expect(availability('toolpath.generateAll')).toEqual({ ready: true })
    expect(availability('toolpath.newOperation')).toEqual({ ready: true })
    setActive('s1', null)
    expect(availability('toolpath.generate')).toMatchObject({ ready: false, reason: 'ui2-toolpath-post.wo3296:reasonNoOperation' })
    expect(availability('toolpath.generateAll')).toEqual({ ready: true })
    setActive(null, null)
    expect(availability('toolpath.newOperation')).toMatchObject({ ready: false, reason: 'ui2-toolpath-post.wo3296:reasonNoSetup' })
    act(() => { useCamStore.setState({ project: { ...state().project, setups: state().project.setups.map(s => ({ ...s, operations: [] })) } }) })
    expect(availability('toolpath.generateAll')).toMatchObject({ ready: false, reason: 'ui2-toolpath-post.wo3296:reasonNoOperations' })
    const grid = toolpath.ribbonGroups?.find(g => g.id === 'toolpath-2d')
    // M3 B11: each type press names the card's create command for its type (review C-05: every one)
    expect(grid?.actions.filter(a => a.id.startsWith('new-')).every(a =>
      a.commandId === `operation.create.${a.id.slice(4).replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase())}`)).toBe(true)
  })

  it('Operator stop and Run macro add the machine action to the active setup list', () => {
    commandRun('toolpath.operatorStop')
    commandRun('toolpath.runMacro')
    const kinds = (state().project.setups[0].machineActions ?? []).map(a => a.kind)
    expect(kinds).toEqual(['operator_stop', 'run_macro'])
  })

  it('the Show card gets the roughing preview and the M1 move rows plus loop back, each flipping the viewer flag', () => {
    const rows = toolpath.showRows!
    // Rule 7: origin/main has the wall-follow row too; the old eleven-row pin is stale.
    // M3 (B2): the roughing preview and twelve move rows; stock, model, fixtures, origin and grid
    // are the view lane's rows, the same in every workspace
    expect(rows).toHaveLength(13)
    expect(rows.filter(r => r.group === 'view').map(r => r.id)).toEqual(['toolpath-roughing-preview'])
    expect(rows.filter(r => r.group === 'moves')).toHaveLength(12)
    expect(rows.some(r => r.id === 'toolpath-role-wall_follow')).toBe(true)
    expect(rows.every(r => r.workspace === 'toolpath')).toBe(true)
    const lead = rows.find(r => r.id === 'toolpath-role-lead_in')!
    act(() => lead.toggle())
    expect(state().viewer.hiddenToolpathRoles).toEqual(expect.arrayContaining(['lead_in', 'lead_out']))
    act(() => lead.toggle())
    expect(lead.isOn(state())).toBe(true)
    const rapid = rows.find(r => r.id === 'toolpath-role-rapid')!
    expect(rapid.isOn(state())).toBe(true)
    act(() => rapid.toggle())
    expect(rapid.isOn(state())).toBe(false)
    expect(state().viewer.hiddenToolpathRoles).toContain('rapid')
    const preview = rows.find(r => r.id === 'toolpath-roughing-preview')!
    const before = preview.isOn(state())
    act(() => preview.toggle())
    expect(preview.isOn(state())).toBe(!before)
  })
})

describe('WO-3296 Operations browser section', () => {
  it('lists the setup, its operations in order, and selecting a row selects the operation', () => {
    render(<OperationsSection />)
    const rows = within(byId('ui2-operations')).getAllByRole('treeitem')
    // M3 B7: the setup sits under its bed (a project without beds reads as Bed 1)
    expect(rows.map(r => r.getAttribute('data-testid'))).toEqual(['ui2-bed-bed-1', 'ui2-setup-s1', 'ui2-op-a', 'ui2-op-b'])
    fireEvent.click(byId('ui2-op-b'))
    expect(state().project.activeOperationId).toBe('b')
  })

  it('suppress, reorder, duplicate, rename and delete are the store actions the design tree calls', () => {
    render(<OperationsSection />)
    const ops = () => state().project.setups[0].operations
    const suppress = byId('ui2-op-suppress-a')
    expect(suppress.getAttribute('aria-label')).toBe('Suppress')
    expect(suppress.querySelector('.kit-icon[data-icon="ban"] svg')).not.toBeNull()
    fireEvent.click(suppress)
    expect(suppress.getAttribute('aria-label')).toBe('Enable')
    expect(ops().find(o => o.id === 'a')!.enabled).toBe(false)
    expect(byId('ui2-op-a').getAttribute('data-muted')).toBe('true')

    fireEvent.click(byId('ui2-op-menu-b'))
    fireEvent.click(byId('ui2-op-moveUp-b'))
    expect(ops().map(o => o.id).slice(0, 2)).toEqual(['b', 'a'])

    fireEvent.click(byId('ui2-op-menu-a'))
    fireEvent.click(byId('ui2-op-duplicate-a'))
    expect(ops()).toHaveLength(3)

    fireEvent.click(byId('ui2-op-menu-b'))
    fireEvent.click(byId('ui2-op-rename-b'))
    const field = within(byId('ui2-op-name-b')).getByRole('textbox')
    fireEvent.change(field, { target: { value: 'Rough pocket' } })
    fireEvent.click(byId('ui2-op-rename-ok-b'))
    expect(ops().find(o => o.id === 'b')!.name).toBe('Rough pocket')

    fireEvent.click(byId('ui2-op-menu-b'))
    fireEvent.click(byId('ui2-op-remove-b'))
    expect(ops().find(o => o.id === 'b')).toBeUndefined()
  })

  it('a folder suppression control toggles its whole subtree', () => {
    let parent = '', child = ''
    act(() => {
      parent = state().addOperationFolder('s1', 'P')
      child = state().addOperationFolder('s1', 'C', parent)
      state().setOperationFolderId('s1', 'a', child)
    })
    render(<OperationsSection />)
    const ops = () => state().project.setups[0].operations
    // P holds no operation directly; its one operation sits in C and is enabled
    expect((byId(`ui2-folder-toggle-${parent}`).getAttribute('aria-label') ?? '')).toBe('Suppress')
    fireEvent.click(byId(`ui2-folder-toggle-${parent}`))
    expect(ops().find(o => o.id === 'a')?.enabled).toBe(false)
    expect(byId(`ui2-folder-${parent}`).getAttribute('data-muted')).toBe('true')
    expect((byId(`ui2-folder-toggle-${parent}`).getAttribute('aria-label') ?? '')).toBe('Enable')
    // a mixed subtree offers Enable all
    act(() => { state().setOperationFolderId('s1', 'b', parent) })
    expect(ops().find(o => o.id === 'b')?.enabled).toBe(true)
    expect((byId(`ui2-folder-toggle-${parent}`).getAttribute('aria-label') ?? '')).toBe('Enable')
    fireEvent.click(byId(`ui2-folder-toggle-${parent}`))
    expect(ops().filter(o => o.folderId != null).every(o => o.enabled)).toBe(true)
  })

  it('P10-8: a closed folder or setup shows the worst problem inside it; open or clean ones show none', () => {
    let folder = '', clean = ''
    act(() => {
      folder = state().addOperationFolder('s1', 'F')
      clean = state().addOperationFolder('s1', 'Clean')
      state().setOperationFolderId('s1', 'a', folder)
      state().setOperationFolderId('s1', 'b', folder)
      state().updateOperation('s1', 'a', { status: 'outdated', outdatedReason: 'params' } as never)
      state().updateOperation('s1', 'b', { status: 'error', errorMessage: 'x' })
    })
    render(<OperationsSection />)
    // open (the default): the rows themselves show it
    expect(screen.queryByTestId(`ui2-folder-rolled-${folder}`)).toBeNull()
    fireEvent.click(within(byId(`ui2-folder-${folder}`)).getByRole('button', { name: /collapse/i }))
    const mark = screen.getByTestId(`ui2-folder-rolled-${folder}`)
    expect(mark.getAttribute('data-tone')).toBe('err')
    expect(mark.getAttribute('data-tooltip')).toBe('Something inside has an error')
    expect(screen.queryByTestId(`ui2-folder-rolled-${clean}`)).toBeNull()
    // closing the setup rolls its operations up the same way
    fireEvent.click(within(byId('ui2-setup-s1')).getByRole('button', { name: /collapse/i }))
    expect(screen.getByTestId('ui2-setup-rolled-s1').getAttribute('data-tone')).toBe('err')
  })

  it('shows the status of each row and the reason an operation is not ready', () => {
    act(() => state().updateOperation('s1', 'a', { status: 'error', errorMessage: 'Tool is too wide for the pocket' }))
    act(() => state().updateOperation('s1', 'b', { status: 'outdated', outdatedReason: 'params' } as never))
    render(<OperationsSection />)
    const a = byId('ui2-op-a')
    expect(a.getAttribute('data-status')).toBe('err')
    // Rule 7 repin (W2d WO-3386, spec 6.7 no extra words in a row): the reason is on the card, not a
    // "Why?" in the row (operationState, toolpathAudit2.m3b7)
    expect(within(a).queryByTestId('ui2-op-why-a')).toBeNull()
    expect(byId('ui2-op-b').getAttribute('data-status')).toBe('warn')
  })

  it('lists a machine action in run order and can suppress and remove it', () => {
    commandRun('toolpath.operatorStop')
    render(<OperationsSection />)
    const rows = within(byId('ui2-operations')).getAllByRole('treeitem').map(r => r.getAttribute('data-testid'))
    expect(rows.filter(r => r?.startsWith('ui2-action-'))).toHaveLength(1)
    const actionId = state().project.setups[0].machineActions![0].id
    fireEvent.click(byId(`ui2-action-suppress-${actionId}`))
    expect(state().project.setups[0].machineActions![0].enabled).toBe(false)
    fireEvent.click(byId(`ui2-action-menu-${actionId}`))
    fireEvent.click(byId(`ui2-action-remove-${actionId}`))
    expect(state().project.setups[0].machineActions ?? []).toHaveLength(0)
  })
})

describe('WO-3296 Operations browser run order', () => {
  const order = () => within(byId('ui2-operations')).getAllByRole('treeitem').map(r => r.getAttribute('data-testid'))
  const stopAfter = (afterOpId: string | null) => {
    let id = ''
    act(() => {
      id = state().addMachineAction('s1', 'operator_stop')
      useCamStore.setState({ project: { ...state().project, setups: state().project.setups.map(su => su.id !== 's1' ? su
        : { ...su, machineActions: (su.machineActions ?? []).map(m => m.id === id ? { ...m, afterOpId } : m) }) } })
    })
    return `ui2-action-${id}`
  }
  let folder = ''
  const putInFolder = (...opIds: string[]) => act(() => {
    folder = state().addOperationFolder('s1', 'F')
    for (const id of opIds) state().setOperationFolderId('s1', id, folder)
  })

  it('shows a stop before the first operation above the folders, since it runs before them', () => {
    putInFolder('a', 'b')
    const stop = stopAfter(null)
    render(<OperationsSection />)
    expect(order()).toEqual(['ui2-bed-bed-1', 'ui2-setup-s1', stop, `ui2-folder-${folder}`, 'ui2-op-a', 'ui2-op-b'])
  })

  it('shows a stop after A inside the folder right after A, before B', () => {
    putInFolder('a', 'b')
    const stop = stopAfter('a')
    render(<OperationsSection />)
    expect(order()).toEqual(['ui2-bed-bed-1', 'ui2-setup-s1', `ui2-folder-${folder}`, 'ui2-op-a', stop, 'ui2-op-b'])
  })

  it('shows a folder and then a loose operation, a stop after the loose one last', () => {
    putInFolder('a')
    const stop = stopAfter('b')
    render(<OperationsSection />)
    expect(order()).toEqual(['ui2-bed-bed-1', 'ui2-setup-s1', `ui2-folder-${folder}`, 'ui2-op-a', 'ui2-op-b', stop])
  })
})

describe('WO-3296 Operations browser parity with the design tree', () => {
  const addStop = (afterOpId: string | null = 'b') => {
    let id = ''
    act(() => {
      id = state().addMachineAction('s1', 'operator_stop')
      useCamStore.setState({ project: { ...state().project, setups: state().project.setups.map(su => su.id !== 's1' ? su
        : { ...su, machineActions: (su.machineActions ?? []).map(m => m.id === id ? { ...m, afterOpId } : m) }) } })
    })
    return id
  }
  const actionIds = () => (state().project.setups[0].machineActions ?? []).map(m => m.id)

  it('selects a machine action row by click and by Enter, and a newly added action is selected', () => {
    const stop = addStop()
    render(<OperationsSection />)
    fireEvent.click(byId(`ui2-action-${stop}`))
    expect(state().project.activeOperationId).toBe(stop)
    act(() => state().setActiveOperation('a'))
    fireEvent.keyDown(byId(`ui2-action-${stop}`), { key: 'Enter' })
    expect(state().project.activeOperationId).toBe(stop)
    commandRun('toolpath.runMacro')
    const macro = actionIds().find(id => id !== stop)
    expect(macro).toBeDefined()
    expect(state().project.activeOperationId).toBe(macro)
    commandRun('toolpath.operatorStop')
    expect(state().project.activeOperationId).toBe(actionIds().find(id => id !== stop && id !== macro))
  })

  it('the row menu generates the operation, opens its editor, and moves it into and out of a folder', () => {
    const one = vi.fn(async () => {})
    const edit = vi.fn()
    useCamStore.setState({ computeOperationToolpath: one, openEditOperation: edit })
    let folder = ''
    act(() => { folder = state().addOperationFolder('s1', 'F') })
    render(<OperationsSection />)
    const folderOf = (id: string) => state().project.setups[0].operations.find(o => o.id === id)?.folderId ?? null
    fireEvent.click(byId('ui2-op-menu-b'))
    fireEvent.click(byId('ui2-op-generate-b'))
    expect(one).toHaveBeenCalledWith('s1', 'b')
    fireEvent.click(byId('ui2-op-menu-b'))
    fireEvent.click(byId('ui2-op-edit-b'))
    expect(edit).toHaveBeenCalledWith('s1', 'b')
    fireEvent.click(byId('ui2-op-menu-b'))
    fireEvent.click(byId(`ui2-op-toFolder-${folder}-b`))
    expect(folderOf('b')).toBe(folder)
    fireEvent.click(byId('ui2-op-menu-b'))
    fireEvent.click(byId('ui2-op-outOfFolder-b'))
    expect(folderOf('b')).toBeNull()
  })

  it('a suppressed operation cannot be generated from the row menu', () => {
    const one = vi.fn(async () => {})
    useCamStore.setState({ computeOperationToolpath: one })
    act(() => state().updateOperation('s1', 'b', { enabled: false }))
    render(<OperationsSection />)
    fireEvent.click(byId('ui2-op-menu-b'))
    fireEvent.click(byId('ui2-op-generate-b'))
    expect(one).not.toHaveBeenCalled()
  })

  it('still shows the setup and its folders when the last operation is deleted', () => {
    let folder = ''
    act(() => {
      folder = state().addOperationFolder('s1', 'F')
      state().setOperationFolderId('s1', 'a', folder)
    })
    act(() => { state().removeOperation('s1', 'a'); state().removeOperation('s1', 'b') })
    expect(state().project.setups[0].operations).toHaveLength(0)
    render(<OperationsSection />)
    expect(screen.queryByTestId('ui2-operations-empty')).toBeNull()
    expect(byId('ui2-setup-s1')).toBeTruthy()
    expect(byId(`ui2-folder-${folder}`)).toBeTruthy()
    fireEvent.click(byId(`ui2-folder-menu-${folder}`))
    expect(byId(`ui2-folder-delete-${folder}`)).toBeTruthy()
  })

  const emptyTheSetup = () => act(() => { state().removeOperation('s1', 'a'); state().removeOperation('s1', 'b') })

  it('an empty setup keeps its New operation and New folder buttons, with the hint inside the setup', () => {
    emptyTheSetup()
    expect(state().project.setups[0].operations).toHaveLength(0)
    render(<OperationsSection />)
    expect(byId('ui2-setup-s1')).toBeTruthy()
    expect(byId('ui2-setup-newOperation-s1')).toBeTruthy()
    expect(byId('ui2-setup-newFolder-s1')).toBeTruthy()
    expect(byId('ui2-setup-empty-s1')).toBeTruthy()
    expect(screen.queryByTestId('ui2-operations-empty')).toBeNull()
  })

  it('New folder on an empty setup adds the folder and drops the hint', () => {
    emptyTheSetup()
    render(<OperationsSection />)
    fireEvent.click(byId('ui2-setup-newFolder-s1'))
    const folders = state().project.setups[0].operationFolders ?? []
    expect(folders).toHaveLength(1)
    expect(byId(`ui2-folder-${folders[0].id}`)).toBeTruthy()
    expect(screen.queryByTestId('ui2-setup-empty-s1')).toBeNull()
    expect(byId('ui2-setup-newOperation-s1')).toBeTruthy()
  })

  it('with two setups, the empty one keeps its controls and hint while the other shows its operations', () => {
    act(() => {
      const base = state().project.setups[0]
      useCamStore.setState({ project: { ...state().project, setups: [base, { ...base, id: 's2', name: 'Second', operations: [], operationFolders: [], machineActions: [] }] } })
    })
    render(<OperationsSection />)
    expect(byId('ui2-setup-newOperation-s2')).toBeTruthy()
    expect(byId('ui2-setup-newFolder-s2')).toBeTruthy()
    expect(byId('ui2-setup-empty-s2')).toBeTruthy()
    expect(screen.queryByTestId('ui2-setup-empty-s1')).toBeNull()
    expect(byId('ui2-op-a')).toBeTruthy()
    fireEvent.click(byId('ui2-setup-newOperation-s2'))
    expect(state().project.activeSetupId).toBe('s2')
    expect(state().activeModal).toBe('new-operation')
  })

  it('a computing operation cannot be generated again from the row menu', () => {
    const one = vi.fn(async () => {})
    useCamStore.setState({ computeOperationToolpath: one })
    act(() => state().updateOperation('s1', 'b', { status: 'computing' }))
    render(<OperationsSection />)
    fireEvent.click(byId('ui2-op-menu-b'))
    fireEvent.click(byId('ui2-op-generate-b'))
    expect(one).not.toHaveBeenCalled()
  })

  it('the setup row has a New operation button that opens the New Operation window on that setup', () => {
    act(() => { state().setActiveSetup(null as unknown as string) })
    render(<OperationsSection />)
    fireEvent.click(byId('ui2-setup-newOperation-s1'))
    expect(state().activeModal).toBe('new-operation')
    expect(state().project.activeSetupId).toBe('s1')
  })

  it('a machine action renames and moves up and down in the run order', () => {
    const first = addStop('a')
    const second = addStop('b')
    render(<OperationsSection />)
    fireEvent.click(byId(`ui2-action-menu-${first}`))
    fireEvent.click(byId(`ui2-action-rename-${first}`))
    fireEvent.change(within(byId(`ui2-action-name-${first}`)).getByRole('textbox'), { target: { value: 'Flip part' } })
    fireEvent.click(byId(`ui2-action-rename-ok-${first}`))
    expect(state().project.setups[0].machineActions?.find(m => m.id === first)?.name).toBe('Flip part')
    const order = () => within(byId('ui2-operations')).getAllByRole('treeitem').map(r => r.getAttribute('data-testid'))
    expect(order()).toEqual(['ui2-bed-bed-1', 'ui2-setup-s1', 'ui2-op-a', `ui2-action-${first}`, 'ui2-op-b', `ui2-action-${second}`])
    fireEvent.click(byId(`ui2-action-menu-${second}`))
    fireEvent.click(byId(`ui2-action-moveUp-${second}`))
    expect(order()).toEqual(['ui2-bed-bed-1', 'ui2-setup-s1', 'ui2-op-a', `ui2-action-${first}`, `ui2-action-${second}`, 'ui2-op-b'])
    fireEvent.click(byId(`ui2-action-menu-${second}`))
    fireEvent.click(byId(`ui2-action-moveDown-${second}`))
    expect(order()).toEqual(['ui2-bed-bed-1', 'ui2-setup-s1', 'ui2-op-a', `ui2-action-${first}`, 'ui2-op-b', `ui2-action-${second}`])
  })

  it('a folder row selects the folder, renames it, and a New folder button adds one', () => {
    let folder = ''
    act(() => { folder = state().addOperationFolder('s1', 'F') })
    render(<OperationsSection />)
    fireEvent.click(byId(`ui2-folder-${folder}`))
    expect(state().viewer.selectedFolderId).toBe(folder)
    expect(state().viewer.selectedFolderKind).toBe('operation')
    expect(state().viewer.selectedFolderSetupId).toBe('s1')
    fireEvent.click(byId(`ui2-folder-menu-${folder}`))
    fireEvent.click(byId(`ui2-folder-rename-${folder}`))
    fireEvent.change(within(byId(`ui2-folder-name-${folder}`)).getByRole('textbox'), { target: { value: 'Roughing' } })
    fireEvent.click(byId(`ui2-folder-rename-ok-${folder}`))
    expect(state().project.setups[0].operationFolders?.find(f => f.id === folder)?.name).toBe('Roughing')
    fireEvent.click(byId('ui2-setup-newFolder-s1'))
    expect(state().project.setups[0].operationFolders).toHaveLength(2)
  })
})

describe('WO-3296 Operations list and strip as the M1 picture', () => {
  it('a row reads type icon, name, tool and status dot; its hover actions are icon buttons with their names', () => {
    render(<OperationsSection />)
    const row = byId('ui2-op-a')
    expect(row.querySelector('.kit-icon[data-icon="contour"] svg'), 'the Contour icon is drawn').not.toBeNull()
    expect(row.querySelector('.kit-browserrow-name')?.textContent).toBe('Outline')
    expect(row.querySelector('.kit-browserrow-meta')?.textContent).toBe('T1 Ø6')
    expect(byId('ui2-op-suppress-a').getAttribute('aria-label')).toBe('Suppress')
    expect(byId('ui2-op-suppress-a').getAttribute('data-form')).toBe('icon')
    expect(byId('ui2-op-menu-a').getAttribute('data-form')).toBe('icon')
  })

  it('the setup row names the setup, counts its operations, and folds its list', () => {
    act(() => { state().updateOperation('s1', 'a', { estimatedCutTimeMs: 61_000 }) })
    render(<OperationsSection />)
    const setup = byId('ui2-setup-s1')
    expect(setup.querySelector('.kit-browserrow-name')?.textContent).toBe('Top')
    expect(setup.querySelector('.kit-browserrow-meta')?.textContent).toMatch(/^2 ops · /)
    fireEvent.click(setup.querySelector('.kit-browserrow-chevron')!)
    expect(screen.queryByTestId('ui2-op-a')).toBeNull()
    fireEvent.click(setup.querySelector('.kit-browserrow-chevron')!)
    expect(byId('ui2-op-a')).toBeTruthy()
  })

  it('the Browser card header is "Operations" on the Toolpath tab, and the shared search narrows the rows', () => {
    const header = toolpath.browserSections?.find(x => x.placement === 'header')
    expect(header?.order).toBe(0)
    expect(header?.titleKey).toBe('ui2-toolpath-post.wo3296:operations')
    render(<OperationsSection />)
    act(() => frame?.browserFrame.setQuery('pock'))
    expect(screen.queryByTestId('ui2-op-a')).toBeNull()
    expect(screen.queryByTestId('ui2-op-b')).not.toBeNull()
    act(() => frame?.browserFrame.setQuery(''))
    expect(screen.queryByTestId('ui2-op-a')).not.toBeNull()
  })

  it('the strip shows the active setup as operation chips, selects on a press, and counts what is generated', () => {
    expect(toolpath.stripItems?.map(i => i.id)).toEqual(['toolpath-opstrip'])
    const Strip = toolpath.stripItems![0].Component
    act(() => { state().setActiveSetup('s1'); state().updateOperation('s1', 'a', { status: 'ready' }); state().updateOperation('s1', 'b', { status: 'outdated' } as never) })
    render(<Strip />)
    expect(byId('ui2-opstrip').querySelector('.ui2-opstrip-setup')?.textContent).toBe('Top')
    fireEvent.click(byId('ui2-opstrip-b'))
    expect(state().project.activeOperationId).toBe('b')
    expect(byId('ui2-opstrip-b').getAttribute('aria-pressed')).toBe('true')
    expect(byId('ui2-opstrip-sum').textContent).toMatch(/^1 of 2 generated/)
  })
})

describe('WO-3296 Post as a Toolpath group', () => {
  function Harness() {
    return (
      <div>
        <div className="ui2-view" data-testid="harness-view" />
        <div data-testid="harness-card"><PostWorkspaceHost /></div>
      </div>
    )
  }

  // Owner 2026-11-10 F28: Post goes back to a kit window when it cannot fit the bar.
  it('claims the Post window without replacing the selected Properties card', () => {
    expect(post.windows).toEqual([expect.objectContaining({ replaces: 'post-process' })])
    expect(post.propertiesCards ?? []).toEqual([])
    expect(post.viewOverlays ?? []).toEqual([])
  })

  it('opens the intact Post content with the reference preview and footer inside the kit window', () => {
    render(<Harness />)
    expect(screen.queryByTestId('post-card')).toBeNull()
    commandRun('toolpath.post')
    const card = within(byId('harness-card')).getByTestId('post-card')
    expect(within(card).getByTestId('post-definition-select')).toBeTruthy()
    expect(within(card).getByTestId('post-export-filenames')).toBeTruthy()
    const gcode = card.querySelector<HTMLDetailsElement>('[data-testid="post-view"]')
    expect(gcode, 'the G-code is a section of the Post card').not.toBeNull()
    if (gcode === null) return
    expect(gcode.tagName).toBe('DETAILS')
    expect(gcode.open).toBe(true)
    expect(within(gcode).getByTestId('post-gcode-preview')).toBeTruthy()
    fireEvent.click(within(gcode).getByTestId('post-view-toggle'))
    expect(within(card).getByTestId('post-gcode-preview')).toBeTruthy()
    // the view itself gets no G-code
    expect(byId('harness-view').childElementCount).toBe(0)
    expect(document.querySelector('.ui2-post-view-slot')).toBeNull()
    expect(screen.getByTestId('post-window').getAttribute('data-kit')).toBe('Window')
    // Owner 2026-11-10: restore these existing actions to the reference bottom row.
    expect(within(card).getByTestId('post-send-to-control')).toBeTruthy()
    expect(within(card).getByTestId('post-download-setup-sheet')).toBeTruthy()
  })

  it('binds the Export group to the open view, and unbinds it when Post closes', () => {
    render(<Harness />)
    expect(postActions()).toBeNull()
    commandRun('toolpath.post')
    expect(postActions()).not.toBeNull()
    commandRun('toolpath.post')
    expect(state().activeModal).toBeNull()
    expect(postActions()).toBeNull()
  })

  it('an Export press with Post closed opens the Post view instead', () => {
    render(<Harness />)
    commandRun('post.export')
    expect(state().activeModal).toBe('post-process')
  })

})

describe('WO-3296 posted G-code is unchanged', () => {
  it('posts the example program to the bytes the shipped Post window posts', async () => {
    const project = seedProject()
    const setup = project.setups.find(s => s.id === 's1')!
    const posted = postProject(project, [setup], UCCNC_CONFIG, { mode: 'combined', pauseBetweenSetups: false, baseName: 'part', ext: 'nc' })
    expect(posted.ok).toBe(true)
    const { readFileSync } = await import('node:fs')
    // a Windows checkout writes the golden with CRLF; the post emits LF
    const golden = readFileSync(fixturePath('src/tests/fixtures/WO-3296/post-golden.nc'), 'utf8').replace(/\r\n/g, '\n')
    // Owner 2026-11-18: all other golden bytes remain fixed.
    expect(posted.combined?.gcode).toBe(golden.replace('T1\n', 'T1\nG43 H1\n'))
  })
})
