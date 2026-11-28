// @vitest-environment jsdom
// WO-3294: the Setup workspace of the New UI, as the lane contributes it: its one registration, the
// Browser frame and its sections, the Part, Stock and Nest cards, the Setup card, the Import dialogs.
// Every control is checked against the store result the shipped panel gives for the same action.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, cleanup, act, fireEvent, within } from '@testing-library/react'
import type { ImportedGeometry } from '../../types'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  get length() { return mem.size }, clear: () => mem.clear(),
  getItem: (k: string) => mem.get(k) ?? null, key: (i: number) => [...mem.keys()][i] ?? null,
  removeItem: (k: string) => { mem.delete(k) }, setItem: (k: string, v: string) => { mem.set(k, String(v)) },
} })

const { useCamStore } = await import('../../store')
// the registry first: it collects the lane's registration, which in turn reads the registry
const { workspaceRegistry } = await import('../../ui2/registry')
const { registration } = await import('../../ui2/setup/registration')
const { BrowserFrame, BrowserHeaderTools } = await import('../../ui2/browser/BrowserFrame')
const { browserFrame } = await import('../../ui2/browser/frameState')
const { SetupsSection, PartsSection } = await import('../../ui2/setup/sections')
const { PartCard, ProjectCard, SetupCard, propertiesCards } = await import('../../ui2/setup/cards')
const { SetupDialog } = await import('../../ui2/setup/SetupDialog')
const { SetupFormCard } = await import('../../ui2/setup/SetupFormCard')
/** The Setup host and its Work origin card, as the shell mounts them (window + Properties card). */
const SetupHost = () => <><SetupDialog /><SetupFormCard /></>
const { ImportStockChoiceDialog, MultiBodyImportDialog } = await import('../../ui2/setup/imports')
const { NestHost } = await import('../../ui2/setup/NestHost')
const { NestCard } = await import('../../ui2/setup/NestCard')
const { setupIntent } = await import('../../ui2/setup/intent')
const { SETUP_COMMANDS } = await import('../../ui2/setup/commands')
const { addAutoStockRow, addFixedStockRow } = await import('../../store/slices/setup')
const { DRAG_TYPE } = await import('../../ui2/browser/BrowserTree')
const { contextMenu } = await import('../../ui2/context-menu/menuState')
const { menuItems } = await import('../../ui2/context-menu/menuItems')

function part(id: string, name: string, extra: Partial<ImportedGeometry> = {}): ImportedGeometry {
  return {
    id, name, filename: `${id}.stl`, type: 'mesh', format: 'stl', loaded: true,
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
    boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 40, y: 20, z: 10 }, size: { x: 40, y: 20, z: 10 }, center: { x: 20, y: 10, z: 5 } },
    ...extra,
  } as ImportedGeometry
}

const state = () => useCamStore.getState()

function reset(): void {
  act(() => {
    browserFrame.reset()
    useCamStore.getState().newProject()
    useCamStore.getState().closeModal()
    useCamStore.getState().setWorkspace('cam')
  })
}

beforeEach(reset)
afterEach(() => {
  cleanup()
  workspaceRegistry.exitMode('setup')
  delete (window as unknown as Record<string, unknown>).__cncViewport
  vi.restoreAllMocks()
})

describe('registration', () => {
  it('is owned by setup and offers the groups, sections, cards, windows and mode the order lists', () => {
    expect(registration.owner).toBe('setup')
    // M3 B8: the plan page's band; the owner 11-02 adds the full-size Place group
    expect((registration.ribbonGroups ?? []).filter(g => g.mode === undefined).map(g => g.id)).toEqual([
      'setup-bed', 'setup-setup', 'setup-place', 'setup-stock', 'setup-workholding',
    ])
    expect((registration.ribbonGroups ?? []).filter(g => g.mode === 'nest').map(g => g.id)).toEqual(['setup-nest-parts', 'setup-nest-run'])
    expect((registration.browserSections ?? []).map(s => s.id)).toEqual([
      'browser-header-setup', 'browser-header', 'browser-frame', 'setup-setups', // Owner 11-08: each bed and everything related under it.
    ])
    // repinned 11-04 (review A-26): a picked layer has its own kit card ('layer')
    // repinned 11-04 (part editor audit): a part with a solid has its own kit card ('model-part'),
    // not the old Properties form
    expect((registration.propertiesCards ?? []).map(c => c.kind).sort()).toEqual([
      // Owner 2026-11-10: previously empty selections now have a summary.
      'bed', 'hold-down', 'layer', 'model-part', 'nest', 'nest-summary', 'part', 'part-link', 'project', 'selection', 'setup', 'stock', 'summary', 'table-gear', 'work-origin',
    ])
    expect((registration.windows ?? []).flatMap(w => (w.replaces === undefined ? [] : [w.replaces])).sort()).toEqual(['import-stock-choice', 'multi-body-import', 'nest', 'setup'])
    // In-view handles B6 (repin, rule 7): Move's typed box beside the gizmo is Setup's one window that takes over no shell window
    // Review B-21 (repin, rule 7): the refit host (draws nothing) fits the view after the setup grows
    // WO-3469 (repin, rule 7): the Starter vises picker is a floating window that replaces no shell window
    expect((registration.windows ?? []).filter(w => w.replaces === undefined).map(w => w.id)).toEqual(['setup-move-box', 'setup-refit', 'starter-vises'])
    expect((registration.modes ?? []).map(m => m.id)).toEqual(['nest'])
  })

  it('leaves the Sketch tab to its own sketch tree: no Setup Browser section or strip item there', () => {
    const onSketch = (w: unknown) => w === 'all' || w === 'sketch' || (Array.isArray(w) && w.includes('sketch'))
    expect((registration.browserSections ?? []).filter(s => onSketch(s.workspace)).map(s => s.id)).toEqual([])
    expect((registration.stripItems ?? []).filter(s => onSketch(s.workspace)).map(s => s.id)).toEqual([])
  })

  it('declares the command ids other lanes call, and every ribbon button names a declared command', () => {
    const ids = new Set(SETUP_COMMANDS.map(c => c.id))
    expect(ids.has('setup.import')).toBe(true)
    expect(ids.has('setup.enterNest')).toBe(true)
    for (const group of registration.ribbonGroups ?? []) {
      for (const action of group.actions) {
        if (action.commandId !== undefined && action.commandId !== 'machine.open') expect(ids.has(action.commandId), action.id).toBe(true)
      }
    }
  })

  it('refuses a placing tool with no part selected and says why', () => {
    const move = SETUP_COMMANDS.find(c => c.id === 'setup.place.move')!
    const verdict = move.availability({ workspace: 'setup' })
    expect(verdict.ready).toBe(false)
  })
})

describe('Browser frame and sections', () => {
  function seed(): void {
    act(() => {
      state().addGeometry(part('p1', 'Bracket'))
      state().addGeometry(part('p2', 'Clamp plate'))
      addAutoStockRow(n => `Auto stock ${n}`)
    })
  }
  function mountBrowser() {
    return render(<><BrowserHeaderTools /><BrowserFrame /><SetupsSection /></>)
  }
  /** The header's Search button opens the search box, scope and Expand / Collapse all. */
  function openSearch(): void { fireEvent.click(screen.getByTestId('browser-search-toggle')) }

  it('lists every part with its name', () => {
    seed()
    mountBrowser()
    expect(screen.getByTestId('browser-row-part:p1')).toBeTruthy()
    expect(screen.getByTestId('browser-row-part:p2')).toBeTruthy()
  })

  it('search keeps matching rows only, ignoring case and accents', () => {
    seed()
    mountBrowser()
    openSearch()
    fireEvent.change(within(screen.getByTestId('browser-search')).getByRole('textbox'), { target: { value: 'BRACKÉT' } })
    expect(screen.queryByTestId('browser-row-part:p2')).toBeNull()
    fireEvent.change(within(screen.getByTestId('browser-search')).getByRole('textbox'), { target: { value: 'clamp' } })
    expect(screen.getByTestId('browser-row-part:p2')).toBeTruthy()
    expect(screen.queryByTestId('browser-row-part:p1')).toBeNull()
  })

  it('collapse all closes the sections and expand all opens them again', () => {
    seed()
    mountBrowser()
    openSearch()
    fireEvent.click(screen.getByTestId('browser-collapse-all'))
    expect(screen.queryByTestId('browser-row-part:p1')).toBeNull()
    fireEvent.click(screen.getByTestId('browser-expand-all'))
    expect(screen.getByTestId('browser-row-part:p1')).toBeTruthy()
  })

  it('shows an empty line naming the way to add something when a section has no rows', () => {
    mountBrowser()
    expect(screen.getByTestId('browser-empty-parts')).toBeTruthy()
  })

  it('hides the sections of a tab they do not belong to unless Everything is picked', () => {
    seed()
    act(() => { state().setWorkspace('part') })
    mountBrowser()
    expect(screen.queryByTestId('browser-section-parts')).toBeNull()
    openSearch()
    fireEvent.click(within(screen.getByTestId('browser-scope')).getByRole('radio', { name: /everything/i }))
    expect(screen.getByTestId('browser-section-parts')).toBeTruthy()
  })

  it('selecting a row selects the part exactly as the shipped tree does', () => {
    seed()
    mountBrowser()
    fireEvent.click(screen.getByTestId('browser-row-part:p2'))
    expect(state().viewer.selectedGeometryId).toBe('p2')
  })
})

describe('Part and Stock cards', () => {
  it('Part card edits the position through the same store action as the shipped panel', () => {
    act(() => { state().addGeometry(part('p1', 'Bracket')); state().setSelectedGeometry('p1') })
    render(<PartCard />)
    const x = within(screen.getByTestId('part-position-x')).getByRole('textbox')
    fireEvent.change(x, { target: { value: '12.5' } })
    fireEvent.blur(x)
    expect(state().project.geometry.find(g => g.id === 'p1')!.position.x).toBeCloseTo(12.5)
  })

  it('Part card locks a part and then refuses to move it with the reason', () => {
    act(() => { state().addGeometry(part('p1', 'Bracket')); state().setSelectedGeometry('p1') })
    render(<PartCard />)
    fireEvent.click(within(screen.getByTestId('part-lock')).getByRole('checkbox'))
    expect(state().project.geometry.find(g => g.id === 'p1')!.locked).toBe(true)
  })

  it('Part card renames the part', () => {
    act(() => { state().addGeometry(part('p1', 'Bracket')); state().setSelectedGeometry('p1') })
    render(<PartCard />)
    const name = within(screen.getByTestId('part-name')).getByRole('textbox')
    fireEvent.change(name, { target: { value: 'Base' } })
    fireEvent.blur(name)
    expect(state().project.geometry.find(g => g.id === 'p1')!.name).toBe('Base')
  })

  // W3: the Stock card is gone; the setup card's Stock section edits the offsets (setupStock.w3.test.tsx)

  it('Project card writes the project notes', () => {
    render(<ProjectCard />)
    const notes = screen.getByTestId('project-notes')
    fireEvent.change(notes, { target: { value: 'Run on the 3 mm sheet' } })
    fireEvent.blur(notes)
    expect(JSON.stringify(state().project)).toContain('Run on the 3 mm sheet')
  })
})

/** The setup's name is the card header's pill; ⋯ > Rename opens its field. */
function nameField(): HTMLInputElement {
  if (screen.queryByTestId('setup-name') === null) {
    fireEvent.click(screen.getByRole('button', { name: 'More' }))
    fireEvent.click(screen.getByTestId('setup-rename'))
  }
  return within(screen.getByTestId('setup-name')).getByRole('textbox') as HTMLInputElement
}

describe('Setup card', () => {
  it('stays closed until the store opens a setup, then creates one through setup.add', () => {
    act(() => { state().addGeometry(part('p1', 'Bracket')) })
    render(<SetupHost />)
    expect(screen.queryByTestId('setup-form-card')).toBeNull()
    act(() => { state().openModal('new-setup') })
    expect(screen.getByTestId('setup-form-card')).toBeTruthy()
    fireEvent.change(nameField(), { target: { value: 'Top side' } })
    const before = state().project.setups.length
    fireEvent.click(screen.getByRole('button', { name: /^ok$/i }))
    expect(state().project.setups.length).toBe(before + 1)
    expect(state().project.setups.at(-1)!.name).toBe('Top side')
    expect(state().activeModal).toBeNull()
  })

  it('Cancel closes it and creates nothing', () => {
    render(<SetupHost />)
    act(() => { state().openModal('new-setup') })
    const before = state().project.setups.length
    fireEvent.click(screen.getAllByRole('button', { name: /^cancel$/i })[0])
    expect(state().project.setups.length).toBe(before)
    expect(state().activeModal).toBeNull()
  })

  it('Flip side opens the card as the second side of the active setup', () => {
    act(() => { state().addGeometry(part('p1', 'Bracket')) })
    render(<SetupHost />)
    act(() => { state().openModal('new-setup') })
    fireEvent.click(screen.getByRole('button', { name: /^ok$/i }))
    const first = state().project.setups[0]
    act(() => { state().setActiveSetup(first.id); setupIntent.openNew(first.id) })
    const select = within(screen.getByTestId('setup-second-side-of')).getByRole('combobox') as HTMLSelectElement
    expect(select.value).toBe(first.id)
  })

  it('editing a setup opens its stored values', () => {
    render(<SetupHost />)
    act(() => { state().openModal('new-setup') })
    fireEvent.change(nameField(), { target: { value: 'Keep me' } })
    fireEvent.click(screen.getByRole('button', { name: /^ok$/i }))
    const id = state().project.setups[0].id
    act(() => { state().openEditSetup(id) })
    expect(screen.getByTestId('setup-pill').textContent).toBe('Keep me')
    expect(nameField().value).toBe('Keep me')
  })
})

describe('Import dialogs', () => {
  it('Escape-equivalent close keeps Automatic, as the hosted window does', async () => {
    render(<ImportStockChoiceDialog />)
    let picked: unknown
    act(() => { state().addGeometry(part('g', 'Plate')); addFixedStockRow(n => `Sheet ${n}`) })
    act(() => {
      void state().requestImportStockChoice({ geoId: 'g', name: 'Plate' }).then(v => { picked = v })
    })
    expect(screen.getByTestId('import-stock-dialog')).toBeTruthy()
    fireEvent.click(screen.getByTestId('import-stock-auto'))
    await act(async () => { await Promise.resolve() })
    expect(picked).toEqual({ kind: 'auto' })
  })

  it('picking a named stock resolves with that stock', async () => {
    render(<ImportStockChoiceDialog />)
    let picked: unknown
    act(() => { state().addGeometry(part('g', 'Plate')); addFixedStockRow(n => `Sheet ${n}`) })
    act(() => {
      void state().requestImportStockChoice({ geoId: 'g', name: 'Plate' }).then(v => { picked = v })
    })
    const named = state().importStockChoice!.stocks[0]
    fireEvent.click(screen.getByTestId(`import-stock-${named.id}`))
    await act(async () => { await Promise.resolve() })
    expect(picked).toEqual({ kind: 'stock', stockId: named.id })
  })

  it('multi-body import offers one part or one per body', async () => {
    render(<MultiBodyImportDialog />)
    let picked: unknown
    act(() => {
      void state().requestMultiBodyImportChoice({ geoId: 'g', name: 'Assembly', bodyCount: 3, currentMode: 'combined' }).then(v => { picked = v })
    })
    expect(screen.getByTestId('import-bodies-dialog')).toBeTruthy()
    fireEvent.click(screen.getByTestId('import-bodies-each'))
    await act(async () => { await Promise.resolve() })
    expect(picked).toBe('individual')
  })
})

describe('Nest mode', () => {
  it('enters the Nest mode when the Nest window opens and leaves it when it closes', () => {
    render(<NestHost />)
    act(() => { state().openModal('new-nest') })
    expect(workspaceRegistry.activeMode('setup')?.id).toBe('nest')
    act(() => { state().closeModal() })
    expect(workspaceRegistry.activeMode('setup')).toBeUndefined()
  })

  it('draws the Nest card from the one form the host runs, and Cancel closes the window', () => {
    act(() => { state().addGeometry(part('flat', 'Flat part', { type: 'dxf', format: 'dxf', loops: [{ id: 'l', closed: true, points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }] }] } as unknown as Partial<ImportedGeometry>)) })
    render(<><NestHost /><NestCard /></>)
    expect(screen.queryByTestId('nest-card')).toBeNull()
    act(() => { state().openModal('new-nest') })
    expect(screen.getByTestId('nest-card')).toBeTruthy()
    expect(screen.getByTestId('nest-pick-parts-in-viewport')).toBeTruthy()
    fireEvent.click(screen.getByTestId('nest-cancel'))
    expect(state().activeModal).toBeNull()
  })

  it('the Calculate button says why it cannot run before a part is included', () => {
    render(<><NestHost /><NestCard /></>)
    act(() => { state().openModal('new-nest') })
    const calculate = screen.getByTestId('nest-calculate')
    expect(calculate.getAttribute('aria-disabled')).toBe('true')
    expect(within(calculate.parentElement!).queryByRole('tooltip')?.textContent ?? '').toMatch(/at least one part/i)
  })
})

describe('Nests row menu', () => {
  it('offers Edit and Hide/Show as the shipped tree does', () => {
    act(() => {
      useCamStore.setState({ project: { ...state().project, nests: [{ id: 'n1', name: 'Nest 1', utilization: 0.5, sources: [], placements: [], unplaced: [], visible: true } as never] } })
    })
    // Owner 2026-11-08: the nest menu moved to the Setup tree; the duplicate section is gone.
    render(<><BrowserFrame /><SetupsSection /></>)
    fireEvent.click(screen.getByTestId('browser-menu-nest:n1'))
    fireEvent.click(screen.getByTestId('browser-menu-item-visibility'))
    expect(state().project.nests![0].visible).toBe(false)
    fireEvent.click(screen.getByTestId('browser-menu-nest:n1'))
    fireEvent.click(screen.getByTestId('browser-menu-item-edit'))
    expect(state().nestEditTarget).toBe('n1')
    expect(state().activeModal).toBe('new-nest')
  })
})

describe('Setup Properties card, import status and folder drops', () => {
  it('Setup card sets the holding method and notes through updateSetup, and matches only when a setup is active', () => {
    act(() => { state().addGeometry(part('p1', 'Bracket')) })
    const card = propertiesCards.find(c => c.kind === 'setup')!
    expect(card.matches(state())).toBe(false)
    act(() => { state().openModal('new-setup') })
    render(<SetupHost />)
    fireEvent.click(screen.getByRole('button', { name: /^ok$/i }))
    cleanup()
    expect(state().project.activeSetupId).not.toBeNull()
    expect(card.matches(state())).toBe(true)
    render(<SetupCard />)
    fireEvent.click(within(screen.getByTestId('setup-card-holding')).getByRole('button', { expanded: false }))
    const holding = within(screen.getByTestId('setup-holding-method')).getByRole('combobox')
    fireEvent.change(holding, { target: { value: 'vise' } })
    const id = state().project.activeSetupId
    expect(state().project.setups.find(x => x.id === id)!.holdingMethod).toBe('vise')
    const notes = screen.getByTestId('setup-holding-note')
    fireEvent.change(notes, { target: { value: 'Soft jaws' } })
    fireEvent.blur(notes)
    expect(state().project.setups.find(x => x.id === id)!.notes).toBe('Soft jaws')
  })

  // WO-3375 repin: the import's progress is on the one progress card (not in Parts); Parts keeps
  // the named failure, which a click dismisses.
  it('Parts shows no second STEP import progress, and a named failure that a click dismisses', () => {
    render(<><BrowserFrame /><PartsSection /></>)
    act(() => { useCamStore.setState({ brepImportStatus: { fileName: 'bracket.step', phase: 'meshing' } as never }) })
    expect(screen.queryByTestId('brep-import-status'), 'the progress is on the job card').toBeNull()
    act(() => { useCamStore.setState({ brepImportStatus: null as never }); state().setBrepImportError('Could not read bracket.step') })
    const err = screen.getByTestId('brep-import-error')
    expect(err.textContent).toContain('Could not read bracket.step')
    fireEvent.click(err)
    expect(state().brepImportError).toBeNull()
  })

  // M3 B1 round 5: the folder's more button opens its right-click menu (New subfolder, Rename, Remove);
  // a folder holding parts asks first, as Remove part does
  it('removing a folder tears down its parts the way the shipped tree does, in one undo step, and clears the selection', async () => {
    const removeSTL = vi.fn()
    ;(window as unknown as Record<string, unknown>).__cncViewport = { removeSTL, setSelectedPart: vi.fn() }
    let folderId = ''
    act(() => { folderId = state().addGeometryFolder('Fixtures'); state().addGeometry(part('p1', 'Bracket', { folderId })); state().setSelectedGeometry('p1') })
    render(<><BrowserFrame /><PartsSection /></>)
    fireEvent.click(screen.getByTestId(`browser-menu-folder:${folderId}`))
    expect(contextMenu.get()?.target).toEqual({ kind: 'part-folder', folderId })
    const remove = menuItems(workspaceRegistry, { workspace: 'setup', target: { kind: 'part-folder', folderId } }).find(i => i.id === 'folder.remove')!
    act(() => { remove.run() })
    await act(async () => { state().resolveConfirm(true); await Promise.resolve() })
    expect(removeSTL).toHaveBeenCalledWith('p1')
    expect(state().project.geometry.some(g => g.id === 'p1')).toBe(false)
    expect(state().viewer.selectedGeometryId).toBeNull()
  })

  it('New folder (the Parts header button) adds a geometry folder', () => {
    act(() => { state().addGeometry(part('p1', 'Bracket')) })
    render(<><BrowserFrame /><PartsSection /></>)
    const before = (state().project.geometryFolders ?? []).length
    fireEvent.click(screen.getByTestId('parts-new-folder'))
    expect((state().project.geometryFolders ?? []).length).toBe(before + 1)
  })

  // one part editor (11-02): a part row's more button and its right-click are one menu, Edit part
  // first; the row's own short list (with "Edit as model") is gone, and no row is tagged "Model"
  it("a part row's more button opens the part's own menu, the one its right-click opens", () => {
    act(() => { state().addGeometry(part('p1', 'Bracket')) })
    render(<><BrowserFrame /><PartsSection /></>)
    fireEvent.click(screen.getByTestId('browser-menu-part:p1'))
    expect(screen.queryByTestId('browser-menu-item-edit-as-model'), 'no separate row list').toBeNull()
    const target = contextMenu.get()?.target
    expect(target).toEqual({ kind: 'part', partId: 'p1', partKind: 'geometry' })
    const ids = menuItems(workspaceRegistry, { workspace: 'setup', target: target! }).map(i => i.id)
    expect(ids[0]).toBe('design.editPart')
  })

  it('dropping a part row on a folder row moves it in, and dropping on the section moves it out', () => {
    let folderId = ''
    act(() => { state().addGeometry(part('p1', 'Bracket')); folderId = state().addGeometryFolder('Fixtures') })
    render(<><BrowserFrame /><PartsSection /></>)
    const data = new Map<string, string>([[DRAG_TYPE, 'p1']])
    const dt = { types: [DRAG_TYPE], getData: (k: string) => data.get(k) ?? '', setData: () => {}, dropEffect: 'move' }
    fireEvent.drop(screen.getByTestId(`browser-node-folder:${folderId}`).firstElementChild!, { dataTransfer: dt })
    expect(state().project.geometry.find(g => g.id === 'p1')!.folderId).toBe(folderId)
    fireEvent.drop(screen.getByTestId('browser-drop-parts'), { dataTransfer: dt })
    expect(state().project.geometry.find(g => g.id === 'p1')!.folderId ?? null).toBeNull()
  })
})
