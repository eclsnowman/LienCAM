// @vitest-environment jsdom
//
// W2 (workflow plan steps 6 and 7, decision 5, approved 10-31): finding parts in Design.
// - Design redo step 2 (one part on screen): the panel lists no other part; the part bar's switch
//   lists every part (2D and 3D) with its badge; a pick opens it. With no part open the bar says so.
// - In the part bar over the ribbon, for the part being edited: "Used in A, B" (a warning when shared), Make a copy
//   to edit, "Add to Setup B" once the part has something in it and the active setup lacks it, and
//   "Back to Setup B" when Design was entered from Setup.
// - Right-click > Make a copy to edit on any part: a new part, the original untouched, opened in
//   Design.
// Everything is reached through the lanes' registrations and the shell's Browser card.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { typedMock } from '../support/typedMock'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { resolveMessage } from '../../notices'
import type { MessageKey } from '../../notices/types'
import { useCamStore } from '../../store'
import { partLinksOf } from '../../lib/project/beds'
import { createWorkspaceRegistry, WorkspaceRegistryProvider, type MenuTarget, type WorkspaceRegistry } from '../../ui2/registry'
import { shellRegistration } from '../../ui2/registry/builtin'
import { RegistryBrowserCard } from '../../ui2/shell/cards'
import { registration as modelRegistration } from '../../ui2/model/registration'
import { registration as sketchRegistration } from '../../ui2/sketch/registration'
import { design } from '../../ui2/context-menu/editPart'
import { PartPicker } from '../../ui2/model/ModelSwitcher'
import { PartCard } from '../../ui2/model/PartCard'
import { closeOpenPart, useOpenPartId } from '../../ui2/model/openPart'

// the file caches are IndexedDB in the app; this test copies a STEP whose file is not cached
vi.mock('../../lib/stepCache', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/stepCache')>()
  return typedMock<typeof import('../../lib/stepCache')>({ ...actual, loadCachedStep: vi.fn(async () => null) })
})

const d = (key: string, vars?: Record<string, string>) => resolveMessage(`ui2-design.m3b6:${key}` as MessageKey, vars)
// B-05 slice 4: configurations are on for everyone; the part bar's Used in chip and Make a copy
// became "Used in N places ▾" (its places, then Save as new part), the approved configurations bar
const c = (key: string, vars?: Record<string, string | number>) => resolveMessage(`ui2-design.configs:${key}` as MessageKey, vars as Record<string, string>)
const base = useCamStore.getState()
const pose = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }
const box = { min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 10, z: 10 }, size: { x: 10, y: 10, z: 10 }, center: { x: 5, y: 5, z: 5 } }
const geo = (id: string, name: string, format: string, over: Record<string, unknown> = {}) =>
  ({ id, name, filename: name, type: 'mesh', format, loaded: true, boundingBox: box, ...pose, ...over })

/** Bracket (made in Design, a body) is in Setups A and B; Cover (made in Design, a body) is in no
 *  setup; Plate.step is in Setup A; Sign.dxf (2D) is in no setup. Setup B is active. */
function project() {
  const setup = (id: string, name: string, partLinks: unknown[]) => ({
    id, name, notes: '', operations: [], partLinks,
    stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: '' },
    wcs: { id: `wcs-${id}`, label: 'G54', fixtureOffset: 54, origin: { x: 0, y: 0, z: 0 },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 } },
  })
  return {
    ...base.project,
    modelItems: [{ id: 'm-bracket', name: 'Bracket', documentState: 'empty' }, { id: 'm-cover', name: 'Cover', documentState: 'empty' }],
    modelItemPlacements: [{ modelItemId: 'm-bracket', position: { x: 5, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }],
    geometry: [
      geo('g-bracket', 'Bracket body', 'model', { modelItemId: 'm-bracket', modelBody: { bodyId: 'b1' } }),
      geo('g-cover', 'Cover body', 'model', { modelItemId: 'm-cover', modelBody: { bodyId: 'b2' } }),
      geo('g-plate', 'Plate.step', 'step'),
      geo('g-sign', 'Sign.dxf', 'dxf', { type: 'dxf', layers2d: [{ id: '0', name: '0', visible: true, loops: [] }] }),
    ],
    setups: [
      setup('s-a', 'Setup A', [
        { id: 'l1', partId: 'm-bracket', partKind: 'model-item', pose, turn: 'none' },
        { id: 'l2', partId: 'g-plate', partKind: 'geometry', pose, turn: 'none' },
      ]),
      setup('s-b', 'Setup B', [{ id: 'l3', partId: 'm-bracket', partKind: 'model-item', pose, turn: 'none' }]),
    ],
    activeSetupId: 's-b',
  } as never
}

function designRegistry(): WorkspaceRegistry {
  const registry = createWorkspaceRegistry()
  registry.register(shellRegistration)
  registry.register(modelRegistration)
  registry.register(sketchRegistration)
  return registry
}

/** Option C (the owner 11-05, rule 7 repin): the part bar is gone. Its switch is the Browser title
 *  (PartPicker) and the rest (Used in, Back to Setup, Add to setup, Make a copy) the part's card. */
function PickerAndCard() {
  const id = useOpenPartId()
  return <><PartPicker />{id !== null && <PartCard partId={id} />}</>
}
function renderPartBar() {
  return render(<PickerAndCard />)
}

function renderDesignBrowser(registry = designRegistry()) {
  return render(
    <WorkspaceRegistryProvider registry={registry}>
      <RegistryBrowserCard workspace="model" testId="browser" />
    </WorkspaceRegistryProvider>,
  )
}

const openModelItem = vi.fn(async (id: string) => { useCamStore.setState({ workspace: 'part', activeModelItemId: id }) })
const flushModelItemDocument = vi.fn(async () => true)
const wrap = vi.fn(async () => undefined)
const editing = (id: string | null) => useCamStore.setState({ workspace: 'part', activeModelItemId: id })

beforeEach(() => {
  openModelItem.mockClear(); flushModelItemDocument.mockClear(); wrap.mockClear()
  useCamStore.setState({
    project: project(), activeSketch: null, openModelItem, flushModelItemDocument, wrapImportedGeometryAsModelItem: wrap,
  } as never)
  editing('m-bracket')
})
afterEach(() => { cleanup(); useCamStore.setState(base, true) })

describe('W2 Parts in Design (Design redo step 2: one part on screen)', () => {
  it('the panel holds no list of every part: only the open part\'s own rows', () => {
    const sections = modelRegistration.browserSections ?? []
    expect(sections.find(s => s.id === 'design-parts'), 'no Parts section').toBeUndefined()
    renderDesignBrowser()
    expect(screen.queryByTestId('design-section-parts')).toBeNull()
    expect(screen.queryByText('Cover')).toBeNull()
    expect(screen.getByTestId('model-switcher-title').textContent).toBe('Bracket')
  })

  it('the Browser title\'s switch lists every part, 2D and 3D, with its badge, by bed and setup (Design redo step 3); the open part is lit', () => {
    renderPartBar()
    fireEvent.click(screen.getByTestId('model-switcher-title'))
    const menu = screen.getByTestId('model-switcher-switch-menu')
    const rows = within(menu).getAllByTestId(/^model-switcher-switch-open-/)
    // Setup A's parts first (each part once, under the first setup using it), then the parts in no setup
    expect(rows.map(r => r.textContent?.replace(/\s+/g, ' '))).toEqual([
      expect.stringContaining('Bracket'),
      expect.stringContaining('Plate.step'),
      expect.stringContaining('Cover'),
      expect.stringContaining('Sign.dxf'),
    ])
    expect([...menu.querySelectorAll('.ui2-switcher-group')].map(g => g.textContent)).toEqual([
      expect.stringContaining('›'), resolveMessage('ui2-design.s3:notInSetup' as MessageKey),
    ])
    expect(rows[0].textContent).toContain(d('badge3d'))
    expect(rows[3].textContent).toContain(d('badge2d'))
    expect(rows[0].getAttribute('data-current')).toBe('true')
    expect(rows[1].getAttribute('data-current')).toBe('false')
  })

  it('a pick on another part opens it; Import is in the same menu', () => {
    renderPartBar()
    fireEvent.click(screen.getByTestId('model-switcher-title'))
    fireEvent.click(screen.getByTestId('model-switcher-switch-open-m-cover'))
    expect(openModelItem).toHaveBeenCalledWith('m-cover')
    fireEvent.click(screen.getByTestId('model-switcher-title'))
    expect(screen.getByTestId('model-switcher-switch-import').textContent).toBe(d('importPart'))
  })

  it('with no part open, the bar and the header say so', () => {
    useCamStore.setState({ workspace: 'cam', activeModelItemId: null, viewer: { ...base.viewer, mode: 'sketch' } })
    // the part stays open until another part or the Design home takes its place
    act(() => { closeOpenPart() })
    renderPartBar()
    expect(screen.getByTestId('model-switcher-title').textContent).toBe(d('noPartOpen'))
    expect(screen.queryByTestId('design-part-card'), 'no part card').toBeNull()
  })
})

describe('W2 the part being edited: Used in, Make a copy, Add to setup', () => {
  // option C (rule 7 repin): the bar's "Used in 2 places ▾" is the card's Used in section action; the
  // section lists the setups, each a way there
  it('a part two setups use says "Used in 2 places" as a warning; its menu names them and offers Save as new part', () => {
    renderPartBar()
    const used = screen.getByTestId('design-part-used-in')
    const chip = within(used).getByTestId('design-places-chip')
    expect(chip.textContent).toBe(`${c('usedInN', { n: 2 })} ▾`)
    expect(chip.closest('.ui2-design-places')?.getAttribute('data-shared')).toBe('true')
    expect(within(used).getByTestId('design-go-setup-s-a').textContent).toContain('Setup A')
    expect(within(used).getByTestId('design-go-setup-s-b').textContent).toContain('Setup B')
    act(() => { fireEvent.click(chip) })
    expect(document.body.textContent).toContain(c('saveAsNew'))
    // it is already in the active setup: nothing to offer
    expect(screen.queryByTestId('design-add-to-setup')).toBeNull()
  })

  it('a part with a body that the active setup lacks offers "Add to Setup B"; the press links it there', () => {
    editing('m-cover')
    renderPartBar()
    expect(screen.queryByTestId('design-places-chip'), 'in no setup yet').toBeNull()
    const offer = screen.getByTestId('design-add-to-setup')
    expect(offer.textContent).toContain(d('addToSetup', { name: 'Setup B' }))
    // C-22: a part no setup holds says so beside its name, with Add to Setup right after it
    const loose = screen.getByTestId('design-not-in-setup')
    expect(loose.textContent).toBe(d('notInSetup'))
    expect(loose.nextElementSibling?.contains(offer)).toBe(true)
    act(() => { fireEvent.click(offer) })
    const s = useCamStore.getState().project
    const b = s.setups.find(x => x.id === 's-b')
    expect(b && partLinksOf(s, b).some(l => l.partId === 'm-cover' && l.partKind === 'model-item')).toBe(true)
    expect(screen.queryByTestId('design-add-to-setup'), 'offered once').toBeNull()
    expect(screen.queryByTestId('design-not-in-setup'), 'in a setup now').toBeNull()
    expect(screen.getByTestId('design-places-chip').textContent).toBe(`${c('usedInOne')} ▾`)
    expect(screen.getByTestId('design-go-setup-s-b').textContent).toContain('Setup B')
  })

  it('a new part with nothing in it yet is not offered to a setup', () => {
    useCamStore.setState(st => ({ project: { ...st.project, modelItems: [...(st.project.modelItems ?? []), { id: 'm-new', name: 'Part 3', documentState: 'empty' }] } }))
    editing('m-new')
    renderPartBar()
    expect(screen.queryByTestId('design-add-to-setup')).toBeNull()
  })
})

describe('W2 Back to Setup', () => {
  it('Edit in Design from Setup shows "Back to Setup B"; the press goes back to Setup and the button goes', async () => {
    useCamStore.setState({ workspace: 'cam', viewer: { ...useCamStore.getState().viewer, mode: 'setup' } })
    await act(async () => { design.editPart({ partId: 'm-cover', partKind: 'model-item' }) })
    expect(openModelItem).toHaveBeenCalledWith('m-cover')
    renderPartBar()
    const back = screen.getByTestId('design-back-to-setup')
    expect(back.textContent).toContain(d('backToSetup', { name: 'Setup B' }))
    // a kit Button: its hover line says where it goes (keyboard focus opens it at once)
    fireEvent.focus(back)
    expect(document.body.textContent).toContain(d('tipBackToSetup', { name: 'Setup B' }))
    fireEvent.blur(back)
    act(() => { fireEvent.click(back) })
    const s = useCamStore.getState()
    expect(s.workspace).toBe('cam')
    expect(s.viewer.mode).toBe('setup')
    act(() => { editing('m-cover') })
    expect(screen.queryByTestId('design-back-to-setup'), 'the trip is over').toBeNull()
  })

  it('switching to a 2D part inside Design keeps the way back; leaving Design by a tab ends it', async () => {
    useCamStore.setState({ workspace: 'cam', viewer: { ...useCamStore.getState().viewer, mode: 'setup' } })
    await act(async () => { design.editPart({ partId: 'm-cover', partKind: 'model-item' }) })
    // the 2D part opens in the sketch editor, through the CAM workspace
    await act(async () => { design.editPart({ partId: 'g-sign', partKind: 'geometry' }); await new Promise(r => setTimeout(r, 5)) })
    renderPartBar()
    expect(screen.getByTestId('design-back-to-setup').textContent).toContain(d('backToSetup', { name: 'Setup B' }))
    await act(async () => { useCamStore.setState({ workspace: 'cam', viewer: { ...useCamStore.getState().viewer, mode: 'toolpath' } }); await new Promise(r => setTimeout(r, 5)) })
    await act(async () => { editing('m-cover') })
    expect(screen.queryByTestId('design-back-to-setup')).toBeNull()
  })

  it('a part opened from inside Design has no Back to Setup', () => {
    renderPartBar()
    expect(screen.queryByTestId('design-back-to-setup')).toBeNull()
  })
})

describe('W2 right-click > Make a copy to edit', () => {
  const copyEntry = (target: MenuTarget, workspace: 'setup' | 'model' = 'setup') =>
    designRegistry().objectMenu(target, workspace).find(c => c.id === 'design.copyToEdit')

  it('is offered on a part and on a setup\'s link to it, in Setup and in Design', () => {
    expect(copyEntry({ kind: 'part', partId: 'm-bracket', partKind: 'model-item' }), 'a part made in Design').toBeDefined()
    expect(copyEntry({ kind: 'part', partId: 'g-plate', partKind: 'geometry' }), 'an imported solid').toBeDefined()
    expect(copyEntry({ kind: 'part-link', setupId: 's-a', linkId: 'l1' } as MenuTarget), 'a link row').toBeDefined()
    expect(copyEntry({ kind: 'part', partId: 'm-bracket', partKind: 'model-item' }, 'model'), 'in Design').toBeDefined()
    expect(resolveMessage(copyEntry({ kind: 'part', partId: 'm-bracket', partKind: 'model-item' })?.labelKey as MessageKey)).toBe(d('copyToEdit'))
  })

  it('a part made in Design: a new part "Bracket (copy)" in no setup, opened in Design; the original and its links stay', async () => {
    const entry = copyEntry({ kind: 'part-link', setupId: 's-b', linkId: 'l3' } as MenuTarget)
    await act(async () => { await entry?.run({ workspace: 'setup', target: { kind: 'part-link', setupId: 's-b', linkId: 'l3' } as MenuTarget }) })
    const p = useCamStore.getState().project
    const copy = (p.modelItems ?? []).find(m => m.name === d('copyName', { name: 'Bracket' }))
    expect(copy, 'the copy is a part of its own').toBeDefined()
    expect(flushModelItemDocument).toHaveBeenCalledWith('m-bracket')
    expect(openModelItem).toHaveBeenLastCalledWith(copy?.id)
    expect((p.modelItems ?? []).some(m => m.id === 'm-bracket' && m.name === 'Bracket'), 'the original stays').toBe(true)
    expect(p.setups.every(s => partLinksOf(p, s).every(l => l.partId !== copy?.id)), 'the copy is in no setup yet').toBe(true)
    expect(partLinksOf(p, p.setups[1]).map(l => l.partId), 'Setup B still uses the original').toEqual(['m-bracket'])
    expect((p.modelItemPlacements ?? []).find(x => x.modelItemId === copy?.id)?.position, 'placed where the original is').toEqual({ x: 5, y: 0, z: 0 })
  })

  it('an imported solid: a copy row, opened in Design through Edit as model', async () => {
    const entry = copyEntry({ kind: 'part', partId: 'g-plate', partKind: 'geometry' })
    await act(async () => { await entry?.run({ workspace: 'setup', target: { kind: 'part', partId: 'g-plate', partKind: 'geometry' } }) })
    const rows = useCamStore.getState().project.geometry
    const copy = rows.find(g => g.name === 'Plate.step (copy)')
    expect(copy, 'the copy row').toBeDefined()
    expect(rows.some(g => g.id === 'g-plate'), 'the original stays').toBe(true)
    expect(wrap).toHaveBeenCalledWith(copy?.id)
  })
})
