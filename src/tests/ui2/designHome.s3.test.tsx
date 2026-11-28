// @vitest-environment jsdom
import { endPartOpening } from '../../ui2/model/partOpening'
//
// Design redo step 3 (Design home and the part switcher, approved plan picture 7):
// - With no part open, Design shows the Design home: Recent, then every part by bed with that bed's
//   setups side by side (a part in two setups shows in both), then the parts in no setup. Its header
//   (Find, Import, New part, Main Home) sits in the ribbon card's top row.
// - Each bed starts with New part and Import into that bed's setup (the active one when it is on the
//   bed). A part made there is linked into the setup once it holds something; an empty one never is.
// - The top New part asks which bed (or none).
// - The home steps aside while a part is open; the part bar then holds the row.
// - The part switcher groups every part by bed and setup, has a Find field and a way to the home.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { resolveMessage } from '../../notices'
import type { MessageKey } from '../../notices/types'
import { useCamStore } from '../../store'
import { partLinksOf } from '../../lib/project/beds'
import { DesignHome } from '../../ui2/model/DesignHome'
import { designHomeGroups, partOutline, switcherGroups, targetSetupOfBed } from '../../ui2/model/designHomeModel'
import { clearRecentParts, importPartIn, newPartIn, settleWaitingLinks, waitingSetupOf } from '../../ui2/model/designHomeActions'
import { partsLibrary } from '../../ui2/model/partsLibraryModel'
import { ModelTitle } from '../../ui2/model/ModelSwitcher'
import { closeOpenPart, openPartId } from '../../ui2/model/openPart'
import { closePart } from '../../ui2/model/partActions'
import { enterWorkspace } from '../../ui2/shell/workspaces'
import { TABROW_SLOT_ID } from '../../ui2/shell/RibbonBand'
import { IMPORT_ACCEPT } from '../../ui2/setup/importFile'

const h = (key: string, vars?: Record<string, string>) => resolveMessage(`ui2-design.s3:${key}` as MessageKey, vars)
const base = useCamStore.getState()
const pose = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }
const box = { min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 10, z: 10 }, size: { x: 10, y: 10, z: 10 }, center: { x: 5, y: 5, z: 5 } }
const geo = (id: string, name: string, format: string, over: Record<string, unknown> = {}) =>
  ({ id, name, filename: name, type: 'mesh', format, loaded: true, boundingBox: box, ...pose, ...over })
const square = (id: string, layerId: string, type = 'contour') => ({
  id, layerId, closed: true, type, area: 100, points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 5 }, { x: 0, y: 5 }],
})

/** Two beds. Bed 1 holds Setups A and B, Bed 2 holds Setup C. Bracket (a body) is in A and B, Plate
 *  (STEP) in A, Sign (DXF, one square) in C; Cover is in no setup. Setup B is active. */
function project() {
  const setup = (id: string, name: string, partLinks: unknown[]) => ({
    id, name, notes: '', operations: [], partLinks,
    stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: '' },
    wcs: { id: `wcs-${id}`, label: 'G54', fixtureOffset: 54, origin: { x: 0, y: 0, z: 0 },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 } },
  })
  const link = (id: string, partId: string, partKind: string) => ({ id, partId, partKind, pose, turn: 'none' })
  return {
    ...base.project,
    beds: [
      { id: 'bed-1', name: 'Bed 1', setupIds: ['s-a', 's-b'], tableItemIds: [] },
      { id: 'bed-2', name: 'Bed 2', setupIds: ['s-c'], tableItemIds: [] },
    ],
    modelItems: [{ id: 'm-bracket', name: 'Bracket', documentState: 'empty' }, { id: 'm-cover', name: 'Cover', documentState: 'empty' }],
    geometry: [
      geo('g-bracket', 'Bracket body', 'model', { modelItemId: 'm-bracket', modelBody: { bodyId: 'b1' } }),
      geo('g-cover', 'Cover body', 'model', { modelItemId: 'm-cover', modelBody: { bodyId: 'b2' } }),
      geo('g-plate', 'Plate.step', 'step'),
      geo('g-sign', 'Sign.dxf', 'dxf', { type: 'dxf', layers2d: [{ id: 'L0', name: '0', visible: true }], loops: [square('o1', 'L0')] }),
    ],
    setups: [
      setup('s-a', 'Setup A', [link('l1', 'm-bracket', 'model-item'), link('l2', 'g-plate', 'geometry')]),
      setup('s-b', 'Setup B', [link('l3', 'm-bracket', 'model-item')]),
      setup('s-c', 'Setup C', [link('l4', 'g-sign', 'geometry')]),
    ],
    activeSetupId: 's-b',
  } as never
}

const library = () => partsLibrary(useCamStore.getState().project)
const home = () => render(<><div id={TABROW_SLOT_ID} /><DesignHome /></>)
const cardNames = (el: HTMLElement) => [...el.querySelectorAll('.ui2-dhome-card .ui2-dhome-name')].map(n => n.textContent)

beforeEach(() => {
  closeOpenPart()
  endPartOpening()
  clearRecentParts()
  useCamStore.setState({
    workspace: 'cam', activeModal: null, activeSketch: null, sketchBlockEditId: null, activeModelItemId: null,
    project: project(), viewer: { ...base.viewer, mode: 'sketch', selectedGeometryId: null },
  })
})
afterEach(() => { cleanup(); closeOpenPart(); useCamStore.setState(base, true) })

describe('Design home: the model', () => {
  it('groups every part by bed, setups side by side, a part in two setups in both; then the parts in no setup', () => {
    const g = designHomeGroups(useCamStore.getState().project, library())
    expect(g.beds.map(b => [b.name, b.setups.map(s => [s.letter, s.parts.map(p => p.name)])])).toEqual([
      ['Bed 1', [['A', ['Bracket', 'Plate.step']], ['B', ['Bracket']]]],
      ['Bed 2', [['C', ['Sign.dxf']]]],
    ])
    expect(g.loose.map(p => p.name)).toEqual(['Cover'])
  })

  it('a bed\'s New part and Import land in its active setup when the active one is on it, else its first', () => {
    const p = useCamStore.getState().project
    expect(targetSetupOfBed(p, 'bed-1')).toBe('s-b')
    expect(targetSetupOfBed(p, 'bed-2')).toBe('s-c')
    expect(targetSetupOfBed({ ...p, activeSetupId: 's-c' }, 'bed-1')).toBe('s-a')
  })

  it('Find keeps the matching parts in every place they show; beds stay', () => {
    const g = designHomeGroups(useCamStore.getState().project, library(), 'brack')
    expect(g.beds.map(b => b.setups.map(s => s.parts.map(p => p.name)))).toEqual([[['Bracket'], ['Bracket']], [[]]])
    expect(g.loose).toEqual([])
  })

  it('the switcher lists each part once, under the first setup using it, then the loose ones', () => {
    const g = switcherGroups(useCamStore.getState().project, library())
    expect(g.map(x => [x.bed, x.setup, x.parts.map(p => p.name)])).toEqual([
      ['Bed 1', 'Setup A', ['Bracket', 'Plate.step']],
      ['Bed 2', 'Setup C', ['Sign.dxf']],
      [null, null, ['Cover']],
    ])
  })

  it('a part with loops gets its outline as its card picture, fitted into the card; one with no loops none', () => {
    const parts = library()
    const sign = partOutline(useCamStore.getState().project.geometry, parts.find(p => p.id === 'g-sign')!)
    expect(sign?.lines).toHaveLength(1)
    const xs = sign!.lines[0].points.split(' ').map(pt => Number(pt.split(',')[0]))
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(0)
    expect(Math.max(...xs)).toBeLessThanOrEqual(100)
    expect(partOutline(useCamStore.getState().project.geometry, parts.find(p => p.id === 'm-cover')!)).toBeNull()
  })
})

describe('Design home: the screen', () => {
  // Owner 2026-11-09 6:56 AM CT: "I liked the old new part icon, the new plain outline one is bad."
  it('keeps the original coloured part drawings in the header and every bed start tile', () => {
    home()
    for (const [testId, id] of [
      ['design-home-new-part', 'new-sketch'], ['design-home-import', 'import-part'],
      ...['bed-1', 'bed-2'].flatMap(bed => [[`design-home-new-${bed}`, 'new-sketch'], [`design-home-import-${bed}`, 'import-part']]),
    ]) {
      const drawing = screen.getByTestId(testId).querySelector('.kit-icon')!
      expect(drawing.getAttribute('data-icon'), testId).toBe(id)
      expect(drawing.querySelectorAll('polygon').length, testId).toBeGreaterThan(0)
      expect(drawing.innerHTML, testId).toContain('var(--ic-acc')
      expect(drawing.innerHTML, testId).toContain('var(--ic-top)')
    }
  })

  it('shows with no part open: header in the ribbon\'s top row, beds, setups and cards', () => {
    home()
    const header = screen.getByTestId('design-home-header')
    expect(header.parentElement?.id).toBe(TABROW_SLOT_ID)
    // Rule 7 repin (11-03, the proximity rule): Main Home is now the breadcrumb's first step, at the
    // LEFT of the title ("Main Home > Design home"), so it reads first; the same three buttons remain.
    expect(within(header).getAllByRole('button').map(b => b.textContent)).toEqual([h('mainHome'), h('import'), h('newPart')])
    expect(cardNames(screen.getByTestId('design-home-setup-s-a'))).toEqual(['Bracket', 'Plate.step'])
    expect(cardNames(screen.getByTestId('design-home-setup-s-b'))).toEqual(['Bracket'])
    expect(cardNames(screen.getByTestId('design-home-setup-s-c'))).toEqual(['Sign.dxf'])
    expect(cardNames(screen.getByTestId('design-home-loose'))).toEqual(['Cover'])
    // the 2D part draws its outline, the 3D one its icon
    expect(screen.getByTestId('design-home-part-s-c-g-sign').querySelector('svg polygon')).not.toBeNull()
    expect(screen.getByTestId('design-home-part-loose-m-cover').querySelector('[data-icon="extrude"]')).not.toBeNull()
  })

  it('every button is a kit Button (it always tips its hint or label) and every card has a hover tip', () => {
    home()
    const buttons = [...document.querySelectorAll('[data-testid="design-home-header"] button, [data-testid="design-home"] button')]
    expect(buttons.length).toBeGreaterThan(5)
    for (const b of buttons) expect(b.getAttribute('data-kit'), b.outerHTML.slice(0, 80)).toBe('Button')
    const cards = [...document.querySelectorAll('.ui2-dhome-card')]
    expect(cards.length).toBe(5)
    for (const c of cards) expect(c.getAttribute('data-tooltip')).toMatch(/\S/)
  })

  it('Find filters the cards', () => {
    home()
    fireEvent.change(within(screen.getByTestId('design-home-find')).getByRole('textbox'), { target: { value: 'sign' } })
    expect(cardNames(screen.getByTestId('design-home'))).toEqual(['Sign.dxf'])
  })

  it('a card opens its part', () => {
    const openModelItem = vi.fn(async (id: string) => { useCamStore.setState({ workspace: 'part', activeModelItemId: id }) })
    useCamStore.setState({ openModelItem } as never)
    home()
    act(() => { fireEvent.click(screen.getByTestId('design-home-part-loose-m-cover')) })
    expect(openModelItem).toHaveBeenCalledWith('m-cover')
  })

  // option C (11-05, rule 7 repin): there is no part bar; the part's own tree and card show instead
  it('steps aside while a part is open', () => {
    useCamStore.setState({ workspace: 'part', activeModelItemId: 'm-cover' })
    home()
    expect(screen.queryByTestId('design-home')).toBeNull()
    expect(openPartId()).toBe('m-cover')
  })

  it('remembers the parts opened, newest first, in Recent', () => {
    act(() => { useCamStore.setState({ workspace: 'part', activeModelItemId: 'm-cover' }) })
    act(() => { useCamStore.setState({ workspace: 'part', activeModelItemId: 'm-bracket' }) })
    act(() => { closeOpenPart(); useCamStore.setState({ workspace: 'cam', activeModelItemId: null }) })
    home()
    expect(cardNames(screen.getByTestId('design-home-recent'))).toEqual(['Bracket', 'Cover'])
  })

  it('the top New part asks which bed, or none', () => {
    home()
    fireEvent.click(screen.getByTestId('design-home-new-part'))
    const menu = screen.getByTestId('design-home-new-part-menu')
    expect(within(menu).getAllByRole('menuitem').map(i => i.textContent)).toEqual([
      expect.stringContaining('Bed 1'), expect.stringContaining('Bed 2'), h('inNoSetup'),
    ])
  })
})

describe('Design home: New part and Import on a bed', () => {
  it('New part on Bed 2 makes the part, and links it into Setup C once it holds something', () => {
    home()
    act(() => { fireEvent.click(screen.getByTestId('design-home-new-bed-2')) })
    const s = useCamStore.getState()
    const id = s.activeModelItemId!
    expect(s.workspace).toBe('part')
    expect(waitingSetupOf(id)).toBe('s-c')
    // empty: not linked
    settleWaitingLinks()
    const setupC = () => useCamStore.getState().project.setups.find(x => x.id === 's-c')!
    expect(partLinksOf(useCamStore.getState().project, setupC()).map(l => l.partId)).toEqual(['g-sign'])
    // the part keeps a sketch row: now it is linked
    act(() => {
      useCamStore.setState(st => ({ project: { ...st.project, geometry: [...st.project.geometry, geo('g-new', 'Sketch', 'sketch', { partItemId: id }) as never] } }))
    })
    expect(partLinksOf(useCamStore.getState().project, setupC()).map(l => l.partId)).toEqual(['g-sign', id])
    expect(waitingSetupOf(id)).toBeNull()
  })

  it('a part made on a bed and then discarded (removed) is never linked', () => {
    const id = newPartIn('s-a')
    act(() => { useCamStore.getState().removeModelItem(id) })
    settleWaitingLinks()
    expect(waitingSetupOf(id)).toBeNull()
  })

  it('Import on Bed 2 makes Setup C active, then opens the part file picker', () => {
    const picked: string[] = []
    const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (this: HTMLInputElement) { picked.push(this.accept) })
    importPartIn('s-c')
    expect(useCamStore.getState().project.activeSetupId).toBe('s-c')
    expect(picked).toEqual([IMPORT_ACCEPT.part])
    click.mockRestore()
  })

  // Rule 7 repin (11-02): the owner picked V3, a New part / Import part cell leading every bed. On a bed
  // with no setup the cell still shows; the part it makes starts in no setup (as the top New part's
  // "In no setup" does). The bed still says it has no setups.
  it('a bed with no setups says so, and its New part starts the part in no setup', () => {
    useCamStore.setState(st => ({ project: { ...st.project, beds: [...(st.project.beds ?? []), { id: 'bed-3', name: 'Bed 3', setupIds: [], tableItemIds: [] }] } }))
    home()
    const bed = screen.getByTestId('design-home-bed-bed-3')
    expect(bed.textContent).toContain(h('noSetups'))
    expect(screen.queryByTestId('design-home-new-bed-3'), 'every bed leads with New part').not.toBeNull()
    act(() => { fireEvent.click(screen.getByTestId('design-home-new-bed-3')) })
    expect(waitingSetupOf(useCamStore.getState().activeModelItemId!)).toBeNull()
  })
})

describe('Design home: the V3 start cell (the owner picked V3, 11-02)', () => {
  it('each bed leads with one part-sized cell, New part above Import part, and its header has no buttons', () => {
    home()
    for (const bedId of ['bed-1', 'bed-2']) {
      expect(screen.queryByTestId(`design-home-start-${bedId}`), `${bedId} leads with a start cell`).not.toBeNull()
      const bed = screen.getByTestId(`design-home-bed-${bedId}`)
      const cell = screen.getByTestId(`design-home-start-${bedId}`)
      expect(cell.parentElement?.firstElementChild, 'the cell leads the bed').toBe(cell)
      expect([...cell.querySelectorAll('button')].map(b => b.getAttribute('data-testid')))
        .toEqual([`design-home-new-${bedId}`, `design-home-import-${bedId}`])
      expect(cell.textContent).toContain(h('newPart'))
      expect(cell.textContent).toContain(h('importPart'))
      expect(bed.querySelectorAll('.ui2-dhome-bedhead button').length, 'no small header buttons').toBe(0)
    }
    expect(screen.getByTestId('design-home-new-part')).toBeTruthy()
    expect(screen.getByTestId('design-home-import')).toBeTruthy()
  })

  // rule 7 repin, the owner 11-02: drop the duplicate centred pair. The empty home used to repeat New
  // part / Import part as a large centred pair over the beds; each bed's leading cell is the one place.
  it('an empty home has no centred pair: each bed\'s own cell offers New part and Import part', () => {
    useCamStore.setState(st => ({ project: { ...st.project, modelItems: [], geometry: [],
      setups: st.project.setups.map(x => ({ ...x, partLinks: [] })) } }))
    home()
    expect(screen.getByTestId('design-home-empty')).toBeTruthy()
    expect(screen.queryByTestId('design-home-start-empty'), 'no centred pair').toBeNull()
    const cells = screen.getAllByTestId(/^design-home-start-/)
    expect(cells.length).toBeGreaterThan(0)
    for (const cell of cells) expect([...cell.querySelectorAll('button')].map(b => b.textContent)).toEqual([h('newPart'), h('importPart')])
  })
})

describe('the part switcher (the Browser title\'s switch)', () => {
  beforeEach(() => { useCamStore.setState({ workspace: 'part', activeModelItemId: 'm-bracket' }) })

  it('groups the parts under bed › setup headings, then Not in a setup yet; Find narrows them', () => {
    render(<ModelTitle tree />)
    fireEvent.click(screen.getByTestId('model-switcher-title'))
    const menu = screen.getByTestId('model-switcher-switch-menu')
    expect([...menu.querySelectorAll('.ui2-switcher-group')].map(g => g.textContent)).toEqual(['Bed 1 › Setup A', 'Bed 2 › Setup C', h('notInSetup')])
    fireEvent.change(within(screen.getByTestId('model-switcher-find')).getByRole('textbox'), { target: { value: 'cov' } })
    expect(within(menu).getAllByTestId(/^model-switcher-switch-open-/).map(r => r.getAttribute('data-testid'))).toEqual(['model-switcher-switch-open-m-cover'])
  })

  it('ends with Design home while a part is open', () => {
    render(<ModelTitle tree />)
    fireEvent.click(screen.getByTestId('model-switcher-title'))
    expect(screen.getByTestId('model-switcher-switch-home').textContent).toBe(h('designHome'))
  })
})

describe('Design home: leaving Design by a tab resumes the open part (architect decision, audit of #271)', () => {
  const sketchOn = (geoId: string, layerId: string) => useCamStore.setState({
    workspace: 'cam', activeSketch: { layerId, ownerGeometryId: geoId, entities: [] } as never,
    viewer: { ...useCamStore.getState().viewer, mode: 'sketch' },
  })
  const signName = () => useCamStore.getState().project.geometry.find(g => g.id === 'g-sign')?.name
  const editSign = () => useCamStore.setState({
    project: { ...useCamStore.getState().project, geometry: useCamStore.getState().project.geometry.map(g => g.id === 'g-sign' ? { ...g, name: 'Sign edited' } : g) },
  })
  const designRow = () => render(<><div id={TABROW_SLOT_ID} /><DesignHome /></>)

  it('a 2D part: open it, edit, leave by the Setup tab, come back: the same part is open, the edit is intact', async () => {
    act(() => { sketchOn('g-sign', 'L0') })
    act(() => { editSign(); useCamStore.setState({ activeSketch: null }) })
    expect(openPartId()).toBe('g-sign')
    act(() => { enterWorkspace('setup') })
    await act(async () => { await new Promise(r => setTimeout(r, 0)) })
    expect(useCamStore.getState().viewer.mode).toBe('setup')
    expect(openPartId(), 'leaving by a tab keeps the part open').toBe('g-sign')
    act(() => { enterWorkspace('model') })
    expect(useCamStore.getState().viewer.mode).toBe('sketch')
    expect(openPartId()).toBe('g-sign')
    designRow()
    expect(screen.queryByTestId('design-home')).toBeNull()
    expect(signName()).toBe('Sign edited')
  })

  it('a part made in Design: leaving its model view by a tab and coming back reopens its model view', () => {
    const setWorkspace = vi.fn((w: string) => { useCamStore.setState({ workspace: w as never }) })
    const openModelItem = vi.fn(async (id: string) => { useCamStore.setState({ workspace: 'part', activeModelItemId: id }) })
    act(() => { useCamStore.setState({ workspace: 'part', activeModelItemId: 'm-bracket', setWorkspace, openModelItem } as never) })
    expect(openPartId()).toBe('m-bracket')
    act(() => { enterWorkspace('setup') })
    expect(useCamStore.getState().workspace).toBe('cam')
    expect(openPartId()).toBe('m-bracket')
    act(() => { enterWorkspace('model') })
    expect(useCamStore.getState().workspace).toBe('part')
    expect(useCamStore.getState().activeModelItemId).toBe('m-bracket')
    expect(openPartId()).toBe('m-bracket')
    // the model view was left for another part's sketch: coming back opens the open part's model
    act(() => { useCamStore.setState({ workspace: 'cam', activeModelItemId: null, viewer: { ...useCamStore.getState().viewer, mode: 'setup' } }) })
    act(() => { enterWorkspace('model') })
    expect(openModelItem).toHaveBeenCalledWith('m-bracket')
    expect(openPartId()).toBe('m-bracket')
  })

  // option C (rule 7 repin): Done is gone; the switch's Design home closes the part (closePart)
  it('Design home, then leave by a tab and come back: the Design home shows', async () => {
    act(() => { sketchOn('g-sign', 'L0') })
    act(() => { useCamStore.setState({ activeSketch: null }) })
    await act(async () => { await closePart() })
    expect(openPartId()).toBeNull()
    // The fake model opener has no kernel rebuild to settle its progress signal.
    act(() => { endPartOpening() })
    act(() => { enterWorkspace('setup') })
    act(() => { enterWorkspace('model') })
    expect(useCamStore.getState().viewer.mode).toBe('sketch')
    designRow()
    expect(screen.getByTestId('design-home')).toBeTruthy()
    expect(openPartId(), 'no part open').toBeNull()
  })
})

describe('Design home: a part\'s 2D / 3D badge (audit of #271, open from #262)', () => {
  it('a model saved before model items owned their rows (bodies on modelbody: rows) reads 3D', () => {
    const p = useCamStore.getState().project
    const legacy = {
      ...p,
      modelItems: [{ id: 'legacy', name: 'Project Model', documentState: 'saved' }],
      geometry: [geo('modelbody:F1', 'Extrude 1', 'model', { modelBody: { bodyId: 'F1' } })],
      setups: [],
    } as never
    expect(partsLibrary(legacy).find(x => x.id === 'legacy')?.definition).toBe('3d')
  })
})
