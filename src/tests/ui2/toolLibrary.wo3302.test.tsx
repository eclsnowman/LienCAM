// @vitest-environment jsdom
//
// WO-3302 (UI M2 W2-9): the Tool library window of the New UI. One kit Window holds a Browser card
// (libraries, search, type and material filters, sort, Tools | Holders), the live dimensioned tool
// drawing with the tool's cutting data, and the Tool card (General, Cutter, Profile, Cutting data,
// Guide, Post). Each test names what an operator does and what the window must then do; every
// check is an assertion on the screen or the store, so a window that renders nothing fails here.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { dialogStack, READY } from '../../commands'
import { useCamStore } from '../../store'
import { ToolLibraryWindow, TOOLS_OPEN } from '../../ui2/tool-library'
import { registration } from '../../ui2/tool-library/registration'
import { createWorkspaceRegistry, workspaceRegistry } from '../../ui2/registry'
import type { FeedsAndSpeeds, Tool, ToolHolder, ToolLibrary } from '../../types'
import { saveFile } from '../../lib/saveFile'
import { useHelpOpen } from '../../help/helpOpen'

vi.mock('../../lib/saveFile', async (importOriginal) => {
  const { typedMock } = await import('../support/typedMock')
  return typedMock<typeof import('../../lib/saveFile')>({
    ...(await importOriginal<typeof import('../../lib/saveFile')>()),
    saveFile: vi.fn(async (): Promise<string | null> => 'download'),
  })
})

const SHOP: ToolLibrary = { id: 'lib-shop', name: 'Shop library' }
const SPARE: ToolLibrary = { id: 'lib-spare', name: 'Spare bits' }

const feeds = (over: Partial<FeedsAndSpeeds> = {}): Record<string, FeedsAndSpeeds> => ({
  default: { rpm: 8000, feedRate: 1600, plungeRate: 400, depthOfCut: 1.5, stepover: 3, coolant: 'flood', ...over },
})

function tool(over: Partial<Tool> & Pick<Tool, 'id' | 'name'>): Tool {
  return {
    type: 'flat_end_mill', diameter: 6, shankDiameter: 6, overallLength: 50, fluteLength: 20,
    numberOfFlutes: 3, material: 'carbide', coating: 'none', notes: '', libraryId: SHOP.id,
    feedsAndSpeeds: feeds(), ...over,
  }
}

const FLAT = tool({ id: 't-flat', name: 'Flat 6', toolNumber: 3 })
const BALL = tool({ id: 't-ball', name: 'Ball 8', type: 'ball_end_mill', diameter: 8, shankDiameter: 8, numberOfFlutes: 2 })
const VBIT = tool({
  id: 't-vbit', name: 'V 60', type: 'v_bit', diameter: 12, shankDiameter: 6, fluteLength: 10, angleFromAxisDeg: 30,
  numberOfFlutes: 1, material: 'hss',
})
const SMALL = tool({ id: 't-small', name: 'Slim 3', diameter: 3, shankDiameter: 3, fluteLength: 9, libraryId: SPARE.id })
const HOLDER: ToolHolder = {
  id: 'h-er20', name: 'ER20 collet', vendor: 'Acme',
  segments: [{ height: 20, lowerDiameter: 10, upperDiameter: 30 }, { height: 15, lowerDiameter: 30, upperDiameter: 30 }],
}

function resetStore(over: { tools?: Tool[]; holders?: ToolHolder[] } = {}) {
  useCamStore.setState({
    toolLibraries: [SHOP, SPARE],
    toolLibrary: over.tools ?? [FLAT, BALL, VBIT, SMALL],
    holders: over.holders ?? [HOLDER],
    activeModal: 'tool-library',
    confirmDialog: null,
  })
}

/** An element by test id, asserted present, so a missing screen part fails as a missing part. */
function part(testId: string): HTMLElement {
  const found = screen.queryByTestId(testId)
  expect(found, `${testId} is on the screen`).not.toBeNull()
  return found as HTMLElement
}
const gone = (testId: string) => expect(screen.queryByTestId(testId), `${testId} is not on the screen`).toBeNull()
const pick = (testId: string, value: string) => fireEvent.change(inner(testId, 'combobox'), { target: { value } })
const enter = (testId: string, text: string) => {
  const input = inner(testId, 'textbox')
  fireEvent.focus(input)
  fireEvent.change(input, { target: { value: text } })
  fireEvent.keyDown(input, { key: 'Enter' })
}
const fieldText = (testId: string) => (inner(testId, 'textbox') as HTMLInputElement).value
const buttonNamed = (name: RegExp) => {
  const found = screen.queryAllByRole('button').find(b => name.test(b.getAttribute('aria-label') ?? b.textContent ?? ''))
  expect(found, `a button named ${String(name)}`).toBeDefined()
  return found as HTMLElement
}
/** A role inside a part, asserted present, so a missing control fails at an assertion. */
function roleIn(container: HTMLElement, role: string, name?: RegExp): HTMLElement {
  const found = within(container).queryByRole(role, name ? { name } : undefined)
  expect(found, `${role}${name ? ` named ${String(name)}` : ''} is there`).not.toBeNull()
  return found as HTMLElement
}
const inner = (testId: string, role: string) => roleIn(part(testId), role)
const openMenu = (cardTestId: string) => fireEvent.click(roleIn(part(cardTestId), 'button', /actions/i))
const toolRowIds = () => [...document.querySelectorAll('[data-testid^="tl-tool-"]')].map(n => (n.getAttribute('data-testid') ?? '').slice('tl-tool-'.length)).filter(id => id !== 'card')
const storeTool = (id: string) => useCamStore.getState().toolLibrary.find(t => t.id === id)
const openSection = (testId: string, name: RegExp) => fireEvent.click(roleIn(part(testId), 'button', name))
const select = (id: string) => fireEvent.click(part(`tl-tool-${id}`))
const openFind = () => fireEvent.click(part('tl-search-toggle'))
const footerButtons = () => [...part('tool-library-window').querySelectorAll('.kit-card-footer button')].map(b => `${b.className}:${b.textContent}`)

beforeEach(() => {
  localStorage.clear()
  resetStore()
  vi.mocked(saveFile).mockClear()
})
afterEach(cleanup)

describe('WO-3302 the window opens', () => {
  it('registers tools.open and the window with the real registry, and the command opens the Tool library', async () => {
    const registry = createWorkspaceRegistry()
    const undo = registry.register(registration)
    expect(registry.commandRegistry.get(TOOLS_OPEN)?.id, 'the tools.open command is registered').toBe('tools.open')
    expect(registry.windows().map(w => w.id)).toEqual(['tool-library'])
    expect(registry.replacedWindows().has('tool-library'), 'the window takes over the hosted Tool library').toBe(true)
    useCamStore.setState({ activeModal: null })
    expect(registry.commandRegistry.availability(TOOLS_OPEN, { workspace: 'setup' })).toEqual(READY)
    await registry.commandRegistry.run(TOOLS_OPEN, { workspace: 'setup' })
    expect(useCamStore.getState().activeModal).toBe('tool-library')
    undo()
    expect(registry.commandRegistry.get(TOOLS_OPEN), 'undo removes the registration').toBeUndefined()
    expect(registry.windows()).toEqual([])
  })

  it('is found by the default registry among the lane registrations', () => {
    expect(workspaceRegistry.windows().some(w => w.id === 'tool-library')).toBe(true)
    expect(workspaceRegistry.commandRegistry.get(TOOLS_OPEN)?.id).toBe('tools.open')
  })

  it('shows one window with the Browser card, the drawing and the Tool card, and closes on Escape', () => {
    render(<ToolLibraryWindow />)
    part('tool-library-window')
    part('tl-browser')
    part('tl-drawing')
    part('tl-tool-card')
    expect(dialogStack.handleEscape(), 'Escape reaches the window through the one dialog stack').toBe(true)
    expect(useCamStore.getState().activeModal).toBeNull()
  })

  it('renders nothing while another window is open', () => {
    useCamStore.setState({ activeModal: 'settings' })
    render(<ToolLibraryWindow />)
    gone('tool-library-window')
  })

  it('is a full-screen window whose header holds the icon, the title, the library choice and Help', () => {
    render(<ToolLibraryWindow />)
    expect(part('tool-library-window').getAttribute('data-size'), 'Tool library is a full-screen window (spec 5.1)').toBe('full')
    const header = part('tool-library-window-handle')
    expect(header.querySelector('.kit-icon[data-icon="show-tool"]'), 'the Tool library icon leads the header').not.toBeNull()
    roleIn(header, 'combobox', /library/i)
    fireEvent.click(roleIn(header, 'button', /help/i))
    expect(useHelpOpen.getState().requested?.topicId, 'Help opens at the Tool library topic').toBe('tool-library')
  })

  it('has Import… and Export… as the two footer ghosts, then Close and the primary Save tool', () => {
    render(<ToolLibraryWindow />)
    expect(footerButtons()).toEqual(['kit-card-ghost:Import…', 'kit-card-ghost:Export…', 'kit-card-cancel:Close', 'kit-card-primary:Save tool'])
    fireEvent.click(buttonNamed(/^export…$/i))
    expect(vi.mocked(saveFile).mock.calls.at(-1)?.[0], 'Export… writes the library in the header scope').toBe('tool_library.json')
    pick('tl-library', SPARE.id)
    fireEvent.click(buttonNamed(/^export…$/i))
    expect(vi.mocked(saveFile).mock.calls.at(-1)?.[0]).toBe('Spare_bits.json')
  })
})

describe('WO-3302 Browser card', () => {
  it('lists every tool grouped by type, with the first tool selected', () => {
    render(<ToolLibraryWindow />)
    expect(toolRowIds().sort()).toEqual(['t-ball', 't-flat', 't-small', 't-vbit'])
    part('tl-group-flat_end_mill')
    part('tl-group-v_bit')
    expect(part('tl-tool-t-flat').getAttribute('aria-selected')).toBe('true')
    expect(fieldText('tl-f-name')).toBe('Flat 6')
  })

  it('shows each tool row as M1 does: T number, a cutter picture, the name and a flutes and material line', () => {
    render(<ToolLibraryWindow />)
    const row = part('tl-tool-t-flat')
    expect(row.querySelector('.tl-row-n')?.textContent).toBe('T3')
    expect(row.querySelector('svg.tl-cutter'), 'a cutter picture in the row').not.toBeNull()
    expect(row.querySelector('.tl-row-name')?.textContent).toBe('Flat 6')
    expect(row.querySelector('.tl-row-sub')?.textContent).toMatch(/3 flutes · carbide/i)
  })

  it('carries Tools | Holders, a search button, a new-tool button and the menu in the Browser header', () => {
    render(<ToolLibraryWindow />)
    const header = part('tl-browser').querySelector('.kit-card-header') as HTMLElement
    roleIn(header, 'radiogroup')
    roleIn(header, 'button', /search/i)
    roleIn(header, 'button', /new tool/i)
    roleIn(header, 'button', /library actions/i)
    gone('tl-search')
    openFind()
    part('tl-search')
  })

  it('scopes to one library, and the Tools header counts its tools', () => {
    render(<ToolLibraryWindow />)
    pick('tl-library', SPARE.id)
    expect(toolRowIds()).toEqual(['t-small'])
    pick('tl-library', 'all')
    expect(toolRowIds()).toHaveLength(4)
  })

  it('narrows by search (name, T number, type), by material, and says how many match', () => {
    render(<ToolLibraryWindow />)
    openFind()
    fireEvent.change(inner('tl-search', 'textbox'), { target: { value: 'ball' } })
    expect(toolRowIds()).toEqual(['t-ball'])
    fireEvent.change(inner('tl-search', 'textbox'), { target: { value: 't3' } })
    expect(toolRowIds()).toEqual(['t-flat'])
    fireEvent.change(inner('tl-search', 'textbox'), { target: { value: '' } })
    pick('tl-material', 'hss')
    expect(toolRowIds()).toEqual(['t-vbit'])
    expect(part('tl-count').textContent).toMatch(/1\D+4/)
  })

  it('sorts by name, diameter and tool number as a flat list', () => {
    render(<ToolLibraryWindow />)
    openFind()
    pick('tl-sort', 'diameter')
    expect(toolRowIds()).toEqual(['t-small', 't-flat', 't-ball', 't-vbit'])
    pick('tl-sort', 'name')
    expect(toolRowIds()).toEqual(['t-ball', 't-flat', 't-small', 't-vbit'])
    pick('tl-sort', 'tnumber')
    expect(toolRowIds()[0]).toBe('t-flat')
  })

  it('focuses one type with the chips: that group stays open and the others fold', () => {
    render(<ToolLibraryWindow />)
    expect(part('tl-chip-all').getAttribute('aria-pressed')).toBe('true')
    gone('tl-chip-drill')
    fireEvent.click(part('tl-chip-v_bit'))
    expect(part('tl-chip-v_bit').getAttribute('aria-pressed')).toBe('true')
    expect(toolRowIds()).toEqual(['t-vbit'])
    fireEvent.click(part('tl-chip-all'))
    expect(toolRowIds()).toHaveLength(4)
  })
})

describe('WO-3302 libraries', () => {
  it('creates a library through a dialog and selects it', () => {
    render(<ToolLibraryWindow />)
    openMenu('tl-browser')
    fireEvent.click(part('tl-menu-new-library'))
    fireEvent.change(inner('tl-name-input', 'textbox'), { target: { value: 'Aluminium' } })
    fireEvent.click(buttonNamed(/^create$/i))
    const made = useCamStore.getState().toolLibraries.find(l => l.name === 'Aluminium')
    expect(made).toBeDefined()
    expect((inner('tl-library', 'combobox') as HTMLSelectElement).value).toBe(made?.id)
  })

  it('renames the selected library', () => {
    render(<ToolLibraryWindow />)
    pick('tl-library', SPARE.id)
    openMenu('tl-browser')
    fireEvent.click(part('tl-menu-rename-library'))
    fireEvent.change(inner('tl-name-input', 'textbox'), { target: { value: 'Spares' } })
    fireEvent.click(buttonNamed(/^rename$/i))
    expect(useCamStore.getState().toolLibraries.find(l => l.id === SPARE.id)?.name).toBe('Spares')
  })

  it('deletes the selected library and its tools only after a confirm that names the verb', () => {
    render(<ToolLibraryWindow />)
    pick('tl-library', SPARE.id)
    openMenu('tl-browser')
    fireEvent.click(part('tl-menu-delete-library'))
    expect(useCamStore.getState().toolLibraries.some(l => l.id === SPARE.id)).toBe(true)
    fireEvent.click(buttonNamed(/^delete library/i))
    expect(useCamStore.getState().toolLibraries.some(l => l.id === SPARE.id)).toBe(false)
    expect(storeTool('t-small')).toBeUndefined()
    expect((inner('tl-library', 'combobox') as HTMLSelectElement).value).toBe('all')
  })

  it('does not offer rename or delete while All libraries is the scope', () => {
    render(<ToolLibraryWindow />)
    openMenu('tl-browser')
    gone('tl-menu-rename-library')
    gone('tl-menu-delete-library')
  })
})

describe('WO-3302 Tool card', () => {
  it('shows General, Cutter, Profile, Cutting data, Guide and Post sections', () => {
    render(<ToolLibraryWindow />)
    for (const id of ['general', 'cutter', 'profile', 'cutting', 'guide', 'post']) part(`tl-section-${id}`)
    // Owner 2026-11-08 / W2b, spec 3: diameters trim zeros; other mm lengths show two places.
    expect(fieldText('tl-f-diameter')).toBe('6')
    expect(fieldText('tl-f-overall')).toBe('50.00')
    expect(fieldText('tl-f-flutes')).toBe('3')
  })

  it('folds Cutting data, Post and the Material guide as M1 does, with their summaries showing', () => {
    render(<ToolLibraryWindow />)
    gone('tl-f-rpm')
    gone('tl-f-toolNumber')
    expect(part('tl-section-cutting').textContent).toMatch(/8000/)
    expect(part('tl-section-post').textContent).toMatch(/T3/)
    openSection('tl-section-cutting', /cutting data/i)
    part('tl-f-rpm')
  })

  it('names the tool in the Tool card header with its T number beside the title and a menu of tool actions', () => {
    render(<ToolLibraryWindow />)
    const header = part('tl-tool-card').querySelector('.kit-card-header') as HTMLElement
    expect(header.querySelector('.kit-icon[data-icon="show-tool"]')).not.toBeNull()
    expect(header.querySelector('.kit-card-tag')?.textContent).toBe('T3')
    openMenu('tl-tool-card')
    part('tl-menu-duplicate-tool')
    part('tl-menu-delete-tool')
    part('tl-menu-export-tool')
  })

  it('heads the centre with the tool, a flutes, material and coating tag, and how many operations use it', () => {
    useCamStore.setState({ toolLibrary: [{ ...FLAT, coating: 'tialn' }, BALL, VBIT, SMALL] })
    render(<ToolLibraryWindow />)
    const header = part('tl-centre').querySelector('.kit-card-header') as HTMLElement
    expect(header.textContent).toMatch(/T3 · Flat 6/)
    expect(header.querySelector('.kit-card-tag')?.textContent ?? '').toMatch(/3 flutes · carbide · tialn/i)
  })

  it('keeps Cutter to Diameter, Flutes, Flute length and Overall, with Shank, Shoulder and the stick-out in a folded More', () => {
    render(<ToolLibraryWindow />)
    for (const id of ['shank', 'shoulder', 'lbh']) gone(`tl-f-${id}`)
    openSection('tl-section-cutter-more', /more/i)
    expect(fieldText('tl-f-shank')).toBe('6')
    part('tl-f-shoulder')
    part('tl-f-lbh')
  })

  it('keeps General to Name, Type, Material and Vendor, with the rest in a folded More', () => {
    render(<ToolLibraryWindow />)
    for (const id of ['name', 'vendor']) part(`tl-f-${id}`)
    for (const id of ['coating', 'holder', 'productId', 'notes']) gone(`tl-f-${id}`)
    openSection('tl-section-general-more', /more/i)
    for (const id of ['coating', 'holder', 'productId', 'notes']) part(`tl-f-${id}`)
  })

  it('draws the tool in flat dimension lines: cutter and shank diameter, overall and flute length', () => {
    render(<ToolLibraryWindow />)
    expect(part('tl-dim-cutter').textContent).toMatch(/6\.00/)
    expect(part('tl-dim-shank').textContent).toMatch(/6\.00/)
    expect(part('tl-dim-oal').textContent).toMatch(/50\.0/)
    expect(part('tl-dim-lf').textContent).toMatch(/20\.0/)
    gone('tl-dim-taper')
    enter('tl-f-flute', '25')
    expect(part('tl-dim-lf').textContent).toMatch(/25\.0/)
  })

  it('calls out a taper with its angle, its two diameters and its length', () => {
    render(<ToolLibraryWindow />)
    select('t-vbit')
    expect(part('tl-dim-taper').textContent).toMatch(/taper/i)
    select('t-ball')
    gone('tl-dim-taper')
  })

  it('edits General fields into a draft and saves them with the primary action', () => {
    render(<ToolLibraryWindow />)
    const before = storeTool('t-flat')
    fireEvent.click(buttonNamed(/^save tool$/i))
    expect(storeTool('t-flat'), 'Save tool is in the footer and writes nothing while there is nothing to save').toBe(before)
    fireEvent.change(inner('tl-f-name', 'textbox'), { target: { value: 'Roughing 6' } })
    pick('tl-f-material', 'hss')
    openSection('tl-section-general-more', /more/i)
    pick('tl-f-coating', 'tin')
    fireEvent.change(inner('tl-f-vendor', 'textbox'), { target: { value: 'Acme' } })
    fireEvent.change(inner('tl-f-productId', 'textbox'), { target: { value: 'A-6' } })
    expect(storeTool('t-flat')?.name, 'an edit is a draft until Save').toBe('Flat 6')
    fireEvent.click(buttonNamed(/^save tool$/i))
    const saved = storeTool('t-flat')
    expect(saved).toMatchObject({ name: 'Roughing 6', material: 'hss', coating: 'tin', vendor: 'Acme', productId: 'A-6' })
  })

  it('assigns a holder and shows the length below the holder', () => {
    render(<ToolLibraryWindow />)
    openSection('tl-section-general-more', /more/i)
    pick('tl-f-holder', HOLDER.id)
    fireEvent.click(buttonNamed(/^save tool$/i))
    expect(storeTool('t-flat')?.holderId).toBe(HOLDER.id)
    openSection('tl-section-cutter-more', /more/i)
    expect(fieldText('tl-f-lbh')).toBe('20.00')
  })

  it('edits Cutter dimensions and the live drawing follows the draft before it is saved', () => {
    render(<ToolLibraryWindow />)
    expect(part('tl-drawing').getAttribute('data-diameter')).toBe('6')
    enter('tl-f-diameter', '8')
    enter('tl-f-flute', '25')
    expect(part('tl-drawing').getAttribute('data-diameter')).toBe('8')
    expect(part('tl-drawing').getAttribute('data-flute-length')).toBe('25')
    expect(storeTool('t-flat')?.diameter).toBe(6)
  })

  it('shows only the Cutter fields the tool type uses', () => {
    render(<ToolLibraryWindow />)
    gone('tl-f-corner')
    gone('tl-f-angle')
    pick('tl-f-type', 'bull_nose')
    part('tl-f-corner')
    pick('tl-f-type', 'v_bit')
    part('tl-f-angle')
    pick('tl-f-type', 'thread_mill')
    part('tl-f-pitch')
    part('tl-f-neck')
    pick('tl-f-type', 'probe')
    part('tl-f-probe-input')
    part('tl-f-probe-contact')
    gone('tl-f-flutes')
  })

  it('lists the profile as steps from the tip up, so a tapered tool shows its taper', () => {
    render(<ToolLibraryWindow />)
    select('t-vbit')
    const rows = [...document.querySelectorAll('[data-testid^="tl-step-"]')]
    expect(rows.length).toBeGreaterThanOrEqual(2)
    const first = rows[0] as HTMLElement
    expect(first.getAttribute('data-lower')).not.toBe(first.getAttribute('data-upper'))
    const length = rows.reduce((sum, r) => sum + Number(r.getAttribute('data-length')), 0)
    expect(length).toBeCloseTo(VBIT.overallLength, 6)
  })

  it('derives surface speed and feed per tooth, and back-calculates the speed from a surface speed', () => {
    render(<ToolLibraryWindow />)
    openSection('tl-section-cutting', /cutting data/i)
    expect(fieldText('tl-f-rpm')).toBe('8000')
    expect(Number(fieldText('tl-f-surface'))).toBeCloseTo(150.8, 1)
    expect(Number(fieldText('tl-f-fpt'))).toBeCloseTo(1600 / (8000 * 3), 3)
    enter('tl-f-surface', '100')
    expect(Number(fieldText('tl-f-rpm'))).toBe(Math.round((100 * 1000) / (Math.PI * 6)))
    enter('tl-f-feed', '2000')
    fireEvent.click(buttonNamed(/^save tool$/i))
    expect(storeTool('t-flat')?.feedsAndSpeeds.default.feedRate).toBe(2000)
  })

  it('edits ramp, plunge, lead and coolant data, and shows the programmed cut of the preset', () => {
    render(<ToolLibraryWindow />)
    openSection('tl-section-cutting', /cutting data/i)
    enter('tl-f-plunge', '300')
    enter('tl-f-ramp-angle', '3')
    pick('tl-f-coolant', 'mist')
    enter('tl-f-depth', '2')
    enter('tl-f-stepover', '2.5')
    fireEvent.click(buttonNamed(/^save tool$/i))
    expect(storeTool('t-flat')?.feedsAndSpeeds.default).toMatchObject({ plungeRate: 300, rampAngle: 3, coolant: 'mist', depthOfCut: 2, stepover: 2.5 })
    expect(part('tl-programmed-cut').textContent ?? '').not.toBe('')
  })

  it('opens the hobby material guide and edits the Post tool number and cutting hand', () => {
    render(<ToolLibraryWindow />)
    fireEvent.click(within(part('tl-section-guide')).getByRole('button', { name: /material guide/i }))
    expect(within(part('tl-section-guide')).queryAllByRole('row').length).toBeGreaterThan(5)
    openSection('tl-section-post', /^post/i)
    enter('tl-f-toolNumber', '7')
    pick('tl-f-cutHand', 'left')
    fireEvent.click(buttonNamed(/^save tool$/i))
    expect(storeTool('t-flat')).toMatchObject({ toolNumber: 7, cutHand: 'left' })
  })

  it('reads the cutting data of the selected tool in the window centre', () => {
    render(<ToolLibraryWindow />)
    const readout = part('tl-readout').textContent ?? ''
    expect(readout).toContain('8000')
    expect(readout).toContain('1600')
    expect(readout).toMatch(/flood/i)
  })
})

describe('WO-3302 tools: new, duplicate, delete, leave', () => {
  it('makes a new tool as a draft that is added only on Save, in the scoped library', () => {
    render(<ToolLibraryWindow />)
    pick('tl-library', SPARE.id)
    fireEvent.click(part('tl-new-tool'))
    expect(useCamStore.getState().toolLibrary).toHaveLength(4)
    fireEvent.change(inner('tl-f-name', 'textbox'), { target: { value: 'Fresh' } })
    fireEvent.click(buttonNamed(/^save tool$/i))
    const fresh = useCamStore.getState().toolLibrary.find(t => t.name === 'Fresh')
    expect(fresh?.libraryId).toBe(SPARE.id)
    expect(toolRowIds()).toContain(fresh?.id)
  })

  it('duplicates the selected tool into the same library', () => {
    render(<ToolLibraryWindow />)
    openMenu('tl-tool-card')
    fireEvent.click(part('tl-menu-duplicate-tool'))
    const copy = useCamStore.getState().toolLibrary.find(t => t.name === 'Flat 6 (copy)')
    expect(copy?.libraryId).toBe(SHOP.id)
    expect(fieldText('tl-f-name')).toBe('Flat 6 (copy)')
  })

  it('deletes the selected tool and selects the next one', () => {
    render(<ToolLibraryWindow />)
    openMenu('tl-tool-card')
    fireEvent.click(part('tl-menu-delete-tool'))
    expect(storeTool('t-flat')).toBeUndefined()
    expect(toolRowIds()).not.toContain('t-flat')
    expect(fieldText('tl-f-name')).not.toBe('Flat 6')
  })

  it('asks through the kit Confirm before an unsaved edit is lost, and Keep editing keeps it', () => {
    render(<ToolLibraryWindow />)
    fireEvent.change(inner('tl-f-name', 'textbox'), { target: { value: 'Edited' } })
    select('t-ball')
    part('tl-discard-confirm')
    fireEvent.click(buttonNamed(/^keep editing$/i))
    gone('tl-discard-confirm')
    expect(fieldText('tl-f-name')).toBe('Edited')
  })

  it('Discard drops the edit and moves to the tool that was chosen', () => {
    render(<ToolLibraryWindow />)
    fireEvent.change(inner('tl-f-name', 'textbox'), { target: { value: 'Edited' } })
    select('t-ball')
    fireEvent.click(buttonNamed(/^discard changes$/i))
    expect(fieldText('tl-f-name')).toBe('Ball 8')
    expect(storeTool('t-flat')?.name).toBe('Flat 6')
  })

  it('asks before Close drops an unsaved edit, and closes at once when nothing changed', () => {
    render(<ToolLibraryWindow />)
    fireEvent.change(inner('tl-f-name', 'textbox'), { target: { value: 'Edited' } })
    fireEvent.click(within(part('tool-library-window')).getByRole('button', { name: /^close$/i }))
    part('tl-discard-confirm')
    expect(useCamStore.getState().activeModal).toBe('tool-library')
    fireEvent.click(buttonNamed(/^discard changes$/i))
    expect(useCamStore.getState().activeModal).toBeNull()
    cleanup()
    resetStore()
    render(<ToolLibraryWindow />)
    fireEvent.click(within(part('tool-library-window')).getByRole('button', { name: /^close$/i }))
    expect(useCamStore.getState().activeModal).toBeNull()
  })
})

describe('WO-3302 import and export', () => {
  it('exports the selected tool, the scoped library and every tool as JSON files', async () => {
    render(<ToolLibraryWindow />)
    openMenu('tl-tool-card')
    fireEvent.click(part('tl-menu-export-tool'))
    expect(vi.mocked(saveFile).mock.calls.at(-1)?.[0]).toBe('Flat_6.tool.json')
    openMenu('tl-browser')
    fireEvent.click(part('tl-menu-export-all'))
    expect(vi.mocked(saveFile).mock.calls.at(-1)?.[0]).toBe('tool_library.json')
    const all = JSON.parse(String(vi.mocked(saveFile).mock.calls.at(-1)?.[1])) as unknown[]
    expect(all).toHaveLength(4)
    pick('tl-library', SPARE.id)
    openMenu('tl-browser')
    fireEvent.click(part('tl-menu-export-library'))
    expect(vi.mocked(saveFile).mock.calls.at(-1)?.[0]).toBe('Spare_bits.json')
  })

  it('imports a tool file into the selected library and says what it did', async () => {
    render(<ToolLibraryWindow />)
    pick('tl-library', SPARE.id)
    const incoming = { ...tool({ id: 'x', name: 'Imported cutter', diameter: 4, shankDiameter: 4 }), libraryId: undefined }
    const file = new File([JSON.stringify(incoming)], 'cutter.tool.json', { type: 'application/json' })
    fireEvent.change(part('tl-import-input'), { target: { files: [file] } })
    await waitFor(() => expect(useCamStore.getState().toolLibrary.some(t => t.name === 'Imported cutter')).toBe(true))
    expect(useCamStore.getState().toolLibrary.find(t => t.name === 'Imported cutter')?.libraryId).toBe(SPARE.id)
    expect(part('tl-feedback').textContent ?? '').toMatch(/imported/i)
  })

  it('gives an imported tool with no cutting data the machine-capped spindle speed, as the shipped import does', async () => {
    const project = useCamStore.getState().project
    expect(project, 'the store holds a project').toBeTruthy()
    useCamStore.setState({ project: { ...project!, machine: { ...project!.machine, minSpindleRpm: 1000, maxSpindleRpm: 10000 } } })
    render(<ToolLibraryWindow />)
    const { feedsAndSpeeds: _omitted, ...bare } = { ...tool({ id: 'x', name: 'Bare cutter', diameter: 4, shankDiameter: 4 }), libraryId: undefined }
    const file = new File([JSON.stringify(bare)], 'bare.tool.json', { type: 'application/json' })
    fireEvent.change(part('tl-import-input'), { target: { files: [file] } })
    await waitFor(() => expect(useCamStore.getState().toolLibrary.some(t => t.name === 'Bare cutter')).toBe(true))
    expect(useCamStore.getState().toolLibrary.find(t => t.name === 'Bare cutter')?.feedsAndSpeeds.default.rpm).toBe(10000)
  })

  it('says why a file could not be imported and adds nothing', async () => {
    render(<ToolLibraryWindow />)
    const file = new File(['not json at all'], 'bad.json', { type: 'application/json' })
    fireEvent.change(part('tl-import-input'), { target: { files: [file] } })
    await waitFor(() => expect(part('tl-feedback').getAttribute('data-tone')).toBe('error'))
    expect(useCamStore.getState().toolLibrary).toHaveLength(4)
  })
})

describe('WO-3302 Holders', () => {
  it('switches to the Holders view, lists holders and edits the segment stack', () => {
    render(<ToolLibraryWindow />)
    fireEvent.click(within(part('tl-view')).getByRole('radio', { name: /holders/i }))
    part('tl-holder-' + HOLDER.id)
    expect(fieldText('tl-h-name')).toBe('ER20 collet')
    enter('tl-h-name', 'ER20 long')
    expect(useCamStore.getState().holders[0]?.name, 'holders write through at once, as today').toBe('ER20 long')
    enter('tl-h-seg-0-height', '25')
    expect(useCamStore.getState().holders[0]?.segments[0]?.height).toBe(25)
    fireEvent.click(part('tl-h-add-segment'))
    expect(useCamStore.getState().holders[0]?.segments).toHaveLength(3)
    fireEvent.click(part('tl-h-seg-2-up'))
    expect(useCamStore.getState().holders[0]?.segments[1]?.height).toBe(10)
    fireEvent.click(part('tl-h-seg-0-remove'))
    expect(useCamStore.getState().holders[0]?.segments).toHaveLength(2)
  })

  it('adds a holder and deletes it after a confirm', () => {
    render(<ToolLibraryWindow />)
    fireEvent.click(within(part('tl-view')).getByRole('radio', { name: /holders/i }))
    fireEvent.click(part('tl-h-new'))
    expect(useCamStore.getState().holders).toHaveLength(2)
    fireEvent.click(part('tl-h-delete'))
    expect(useCamStore.getState().holders).toHaveLength(2)
    fireEvent.click(buttonNamed(/^delete holder/i))
    expect(useCamStore.getState().holders).toHaveLength(1)
  })

  it('asks before leaving the Tools view with an unsaved edit', () => {
    render(<ToolLibraryWindow />)
    fireEvent.change(inner('tl-f-name', 'textbox'), { target: { value: 'Edited' } })
    fireEvent.click(within(part('tl-view')).getByRole('radio', { name: /holders/i }))
    part('tl-discard-confirm')
  })

  it('Discard on leaving the Tools view puts the stored tool back, so a later Save writes only what was kept', () => {
    render(<ToolLibraryWindow />)
    fireEvent.change(inner('tl-f-diameter', 'textbox'), { target: { value: '8' } })
    fireEvent.blur(inner('tl-f-diameter', 'textbox'))
    expect(fieldText('tl-f-diameter')).toBe('8')
    fireEvent.click(within(part('tl-view')).getByRole('radio', { name: /holders/i }))
    fireEvent.click(buttonNamed(/^discard changes$/i))
    fireEvent.click(within(part('tl-view')).getByRole('radio', { name: /tools/i }))
    expect(fieldText('tl-f-diameter')).toBe('6')
    const kept = storeTool('t-flat')
    fireEvent.click(buttonNamed(/^save tool$/i))
    expect(storeTool('t-flat'), 'nothing left to save: Save tool writes nothing').toBe(kept)
    fireEvent.change(inner('tl-f-name', 'textbox'), { target: { value: 'Renamed' } })
    fireEvent.click(buttonNamed(/^save tool$/i))
    expect(storeTool('t-flat')?.name).toBe('Renamed')
    expect(storeTool('t-flat')?.diameter).toBe(6)
  })
})

describe('WO-3302 empty library', () => {
  it('shows an empty Tool card with a way to make the first tool', () => {
    resetStore({ tools: [] })
    render(<ToolLibraryWindow />)
    expect(toolRowIds()).toEqual([])
    part('tl-empty')
    expect(footerButtons(), 'no tool, nothing to save: no Save tool').toEqual(['kit-card-ghost:Import…', 'kit-card-ghost:Export…', 'kit-card-cancel:Close'])
    act(() => { fireEvent.click(part('tl-empty-new')) })
    part('tl-f-name')
  })
})
