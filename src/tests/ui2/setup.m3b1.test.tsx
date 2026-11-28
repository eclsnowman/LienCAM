// Owner 2026-11-08: "Each bed gets its own collapsible area in the tree." Parts are nested, not a registered peer section.
// @vitest-environment jsdom
// M3 B1: the Setup tab's Project tree (plan page pictures plan-bed and plan-clamps). Read through the
// lane's one registration, the way the shell reads it:
//   1 Beds at the top, each named with its machine; "On the table" holds the bed's gear.
//   2 A setup holds Work origin, Stock, its part links, the bed's gear with this setup's jaw opening,
//     Hold-downs (with how far along the edge) and Operations.
//   3 A part several setups link carries A/B chips; the filled chip is the active setup.
//   4 Every setup shows under its bed: the active setup opens, the others fold (no Active setup /
//     Whole bed toggle). The project is the document tab, whose right-click is the project's menu.
//   5 The eye on every row hides that object (a bed's gear in one setup only) and shows it again.
//   6 The strip names the active bed and lists that bed's setups.
//   7 Simulate (Toolpath's Play mode) does not carry the Setup tree.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, cleanup, act, fireEvent, within } from '@testing-library/react'
import type { ImportedGeometry, Project, Setup, WorkholdingInstance } from '../../types'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  get length() { return mem.size }, clear: () => mem.clear(),
  getItem: (k: string) => mem.get(k) ?? null, key: (i: number) => [...mem.keys()][i] ?? null,
  removeItem: (k: string) => { mem.delete(k) }, setItem: (k: string, v: string) => { mem.set(k, String(v)) },
} })

// Owner 2026-11-08 ~4:40 PM CT: "Each bed gets its own collapsible area in the tree."
// Repin round 1: all bed workspaces live in the Project tree, with no bed tabs.
const { useCamStore } = await import('../../store')
const { PartsSection } = await import('../../ui2/setup/sections')
const { focusBed } = await import('../../ui2/beds/bedMachineSync')
await import('../../ui2/registry')
const { registration } = await import('../../ui2/setup/registration')
const { browserFrame } = await import('../../ui2/browser/frameState')
const { contextMenu } = await import('../../ui2/context-menu/menuState')
const { PanelSlot } = await import('../../ui2/shell/cards')
const { frameMetrics } = await import('../../ui2/shell/layout')
const { panelPrefs } = await import('../../ui2/shell/prefs')
const { ProjectName } = await import('../../ui2/home/ProjectName')
const { ContextMenu } = await import('../../components/kit')
const { useClampUi } = await import('../../components/workholding/ClampEditor')
const { addAutoStockRow, addFixedStockRow, setPartStock } = await import('../../store/slices/setup')
const { OperationsSection } = await import('../../ui2/toolpath/OperationsSection')
const { workspaceRegistry } = await import('../../ui2/registry')
const { menuItems } = await import('../../ui2/context-menu/menuItems')
const { renaming } = await import('../../ui2/setup/rename')
const { JobCard } = await import('../../ui2/jobs/JobCard')


const state = () => useCamStore.getState()
const section = (id: string) => (registration.browserSections ?? []).find(s => s.id === id)
const pose = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }

function geo(id: string, extra: Partial<ImportedGeometry> = {}): ImportedGeometry {
  return {
    id, name: id, filename: `${id}.stl`, type: 'mesh', format: 'stl', loaded: true, ...pose,
    boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 40, y: 20, z: 10 }, size: { x: 40, y: 20, z: 10 }, center: { x: 20, y: 10, z: 5 } },
    ...extra,
  } as ImportedGeometry
}
const inst = (id: string, definitionId: string, extra: Partial<WorkholdingInstance> = {}): WorkholdingInstance => ({
  id, definitionId, definitionRevision: 1, setupScope: { kind: 'all' }, worldPose: pose, jointValuesMm: { jaw: 40 }, ...extra,
})

/** Bed 1 (vise on its table, locked) runs Setup A and Setup B (B has the part turned over about X, its
 *  own jaw opening and a toe clamp 25 % along the stock edge); Bed 2 runs Setup C. */
function jobProject(): void {
  const [a, b, c] = ['sa', 'sb', 'sc']
  const setup = (id: string, name: string, label: string) => ({ id, name, wcs: { label }, stock: {}, operations: [], notes: '' }) as unknown as Setup
  const link = (id: string, turn: 'none' | 'x') => ({ id, partId: 'bracket', partKind: 'geometry' as const, pose, turn })
  act(() => {
    useCamStore.setState(s => ({
      project: {
        ...s.project,
        machine: { ...s.project.machine, name: 'LienCNC V2' },
        geometry: [geo('bracket', { name: 'Bracket' }), geo('vise-fixed', { workholding: true }), geo('vise-jaw', { workholding: true })],
        beds: [
          { id: 'b1', name: 'Bed 1', setupIds: [a, b], tableItemIds: ['v1'] },
          { id: 'b2', name: 'Bed 2', setupIds: [c], tableItemIds: [] },
        ],
        setups: [
          { ...setup(a, 'Setup A', 'G54'), partLinks: [link('la', 'none')] },
          { ...setup(b, 'Setup B', 'G55'), partLinks: [link('lb', 'x')], gear: [{ equipmentId: 'v1', jointValuesMm: { jaw: 84 } }] },
          { ...setup(c, 'Setup C', 'G54'), partLinks: [] },
        ],
        activeSetupId: a,
        workholding: {
          definitions: [
            { id: 'vise', revision: 1, name: 'Vise 1', kind: 'vise', components: [
              { id: 'fixed', name: 'Fixed', geometryId: 'vise-fixed', localPose: pose },
              { id: 'jaw', name: 'Jaw', geometryId: 'vise-jaw', localPose: pose, joint: { kind: 'linear', axis: { x: 1, y: 0, z: 0 }, minMm: 0, maxMm: 150 } },
            ] },
            { id: 'toe', revision: 1, name: 'Toe clamp', kind: 'clamp', components: [] },
          ],
          instances: [
            inst('v1', 'vise', { tableMate: { target: { kind: 'grid-hole', hole: 'C3' }, locked: true } }),
            inst('t1', 'toe', { setupScope: { kind: 'setups', setupIds: [b] }, placement: { kind: 'boundary', target: { kind: 'stock', id: 's', loopId: 'l' }, fraction: 0.25, normalOffsetMm: 6, yawOffsetDeg: 0, lastResolvedWorldPose: pose } }),
          ],
        },
      } as Project,
    }))
  })
}

const ids = () => state().project.setups.map(s => s.id)
const row = (key: string) => screen.getByTestId(`browser-row-${key}`)

beforeEach(() => {
  act(() => {
    browserFrame.reset()
    state().newProject()
    state().setWorkspace('cam')
  })
})
afterEach(() => { cleanup() })

describe('Project tree: beds and their tables', () => {
  it('puts beds at the top, named with their machine, with the bed gear under On the table', () => {
    jobProject()
    const Setups = section('setup-setups')!.Component
    render(<Setups />)
    expect(row('bed:b1').textContent).toContain('Bed 1 · LienCNC V2')
    // Beds and Project tree: a bed row counts its setups, and its tip says what a bed is
    expect(row('bed:b1').textContent).toContain('2 setups')
    expect(row('bed:b2').textContent).toContain('Bed 2')
    expect(screen.getByTestId('browser-node-bed:b1').querySelector('[data-tooltip]')!.getAttribute('data-tooltip')).toBe('Bed 1 · LienCNC V2') // repin: a tooltip is one line, the row's full name (spec 6.9)
    // the beds are the top rows: no project row above them
    expect(screen.queryByTestId('browser-row-project')).toBeNull()
    expect(row('on-the-table:b1').textContent).toContain('On the table')
    expect(row('table-item:b1:v1').textContent).toContain('Vise 1')
    expect(row('table-item:b1:v1').textContent).toContain('hole C3')
    // setups sit under their bed: Setup C is a row of Bed 2, not Bed 1
    const [a, , c] = ids()
    const bed1 = screen.getByTestId('browser-node-bed:b1')
    expect(bed1.querySelector(`[data-testid="browser-row-setup:${a}"]`)).not.toBeNull()
    expect(bed1.querySelector(`[data-testid="browser-row-setup:${c}"]`)).toBeNull()
  })

  it('one click on a bed row switches workspace while both sections stay in the tree', () => {
    jobProject()
    const c = ids()[2]
    const Setups = section('setup-setups')!.Component
    render(<Setups />)
    fireEvent.click(row('bed:b2'))
    expect(state().project.activeSetupId).toBe(c)
    expect(row('bed:b1').textContent).toContain('Bed 1')
    expect(row('bed:b2').textContent).toContain('1 setup')
  })
})

// Owner 2026-11-08 ~4:40 PM CT: "Each bed gets its own collapsible area in the tree."
describe('independent bed sections (round 2)', () => {
  function independentBeds() {
    jobProject()
    act(() => {
      focusBed('b2')
      state().addGeometry(geo('second-part', { name: 'Second bed part' }))
      focusBed('b1')
    })
  }

  it('reads inactive documents and nests each parts list after its own setups', () => {
    independentBeds()
    const Setups = section('setup-setups')!.Component
    render(<Setups />)
    const first = screen.getByTestId('browser-node-bed:b1')
    const second = screen.getByTestId('browser-node-bed:b2')
    expect(within(first).getByTestId('browser-row-part:bracket')).toBeTruthy()
    expect(within(first).queryByTestId('browser-row-part:second-part')).toBeNull()
    expect(within(second).getByTestId('browser-row-part:second-part')).toBeTruthy()
    expect(within(second).queryByTestId('browser-row-part:bracket')).toBeNull()
    expect(within(first).getByTestId('browser-section-parts:b1')).toBeTruthy()
    expect(within(second).getByTestId('browser-section-parts:b2')).toBeTruthy()
    expect(within(second).getByTestId('browser-row-setup:sc').compareDocumentPosition(within(second).getByTestId('browser-section-parts:b2')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(document.querySelector('.ui2-bed-switcher')).toBeNull()
  })

  it('collapses each bed independently, remembers the session, and never switches on a chevron', () => {
    independentBeds()
    const Setups = section('setup-setups')!.Component
    const view = render(<Setups />)
    const toggle = (id: string) => fireEvent.click(row(`bed:${id}`).querySelector('.kit-browserrow-chevron')!)
    toggle('b2')
    expect(state().project.activeBedId).toBe('b1')
    expect(screen.queryByTestId('browser-row-part:second-part')).toBeNull()
    expect(row('part:bracket')).toBeTruthy()
    toggle('b1')
    expect(screen.queryByTestId('browser-row-part:bracket')).toBeNull()
    toggle('b2')
    expect(row('part:second-part')).toBeTruthy()
    expect(state().project.activeBedId).toBe('b1')
    view.unmount()
    render(<Setups />)
    expect(screen.queryByTestId('browser-row-part:bracket')).toBeNull()
    fireEvent.click(row('part:second-part'))
    expect(state().project.activeBedId).toBe('b2')
    expect(state().viewer.selectedGeometryId).toBe('second-part')
    expect(screen.queryByTestId('browser-row-part:bracket')).toBeNull()
    toggle('b1')
    expect(row('part:bracket')).toBeTruthy()
  })

  it('opens the owning nested Parts section for New folder and its rename editor', () => {
    independentBeds()
    const Setups = section('setup-setups')!.Component
    render(<Setups />)
    const second = screen.getByTestId('browser-node-bed:b2')
    const parts = within(second).getByTestId('browser-section-parts:b2')
    fireEvent.click(parts.querySelector('.kit-section-header')!)
    expect(state().project.activeBedId).toBe('b1')
    expect(within(second).queryByTestId('browser-row-part:second-part')).toBeNull()
    fireEvent.click(within(second).getByTestId('parts-new-folder'))
    expect(state().project.activeBedId).toBe('b2')
    expect(within(second).getByTestId('browser-row-part:second-part')).toBeTruthy()
    expect(within(second).getByTestId('browser-rename')).toBeTruthy()
    act(() => { renaming.stop() })
  })

  it('focuses the owning workspace before a part menu action and an inactive setup selection', () => {
    independentBeds()
    const Setups = section('setup-setups')!.Component
    render(<Setups />)
    fireEvent.contextMenu(row('part:second-part'), { clientX: 10, clientY: 20 })
    expect(state().project.activeBedId).toBe('b2')
    expect(contextMenu.get()?.target).toEqual({ kind: 'part', partId: 'second-part', partKind: 'geometry' })
    fireEvent.click(row('setup:sb'))
    expect(state().project.activeBedId).toBe('b1')
    expect(state().project.activeSetupId).toBe('sb')
    act(() => { contextMenu.close() })
  })
})

describe('Project tree: a setup', () => {
  it('holds Work origin, Stock, its part link, the bed gear at its own opening, Hold-downs and Operations, in that order', () => {
    jobProject()
    const [, b] = ids()
    act(() => { state().setActiveSetup(b) })
    const Setups = section('setup-setups')!.Component
    render(<Setups />)
    const node = screen.getByTestId(`browser-node-setup:${b}`)
    const keys = [...node.querySelectorAll(':scope > .ui2-browser-node')].map(n => n.getAttribute('data-testid')?.replace('browser-node-', '').split(':')[0])
    // Rule 7 repin (W2e WO-3387, spec 6.7 no dead rows): the Operations count row did nothing in Setup
    expect(keys).toEqual(['setup-origin', 'setup-stock', 'part-link', 'setup-holding', 'hold-downs'])
    expect(row(`part-link:${b}:lb`).textContent).toContain('Bracket')
    expect(row(`part-link:${b}:lb`).textContent).toContain('turned over X')
    expect(row(`setup-holding:${b}:v1`).textContent).toContain('open 84 mm')
    expect(row(`hold-downs:${b}`).textContent).toContain('Hold-downs')
    expect(row(`hold-down:${b}:t1`).textContent).toContain('Toe clamp')
    expect(row(`hold-downs:${b}`).textContent).toContain('1 on stock edge')
    expect(row(`hold-down:${b}:t1`).textContent).toContain('25 %')
    expect(screen.queryByTestId(`browser-row-operations:${b}`)).toBeNull()
  })

  it('shows the jaw opening each setup keeps: Setup A at the vise\'s own 40 mm', () => {
    jobProject()
    const [a] = ids()
    const Setups = section('setup-setups')!.Component
    render(<Setups />)
    expect(row(`setup-holding:${a}:v1`).textContent).toContain('open 40 mm')
    expect(screen.queryByTestId(`browser-row-hold-downs:${a}`)).toBeNull()
  })
})

describe('A/B chips', () => {
  it('a part two setups link carries their letters; the active setup\'s chip is filled', () => {
    jobProject()
    const [a, b] = ids()
    const Setups = section('setup-setups')!.Component
    render(<Setups />)
    const chipA = screen.getByTestId(`browser-chip-part:bracket-${a}`)
    const chipB = screen.getByTestId(`browser-chip-part:bracket-${b}`)
    expect([chipA.textContent, chipB.textContent]).toEqual(['A', 'B'])
    expect(chipA.getAttribute('data-filled')).toBe('true')
    expect(chipB.getAttribute('data-filled')).toBeNull()
    expect(screen.getByTestId(`browser-chip-part-link:${a}:la-${a}`).getAttribute('data-filled')).toBe('true')
  })
})

describe('the active setup opens, the others fold (no Active setup / Whole bed toggle)', () => {
  it('lists every setup on its bed; the active one is open, and a setup opened by hand folds when another becomes active', () => {
    jobProject()
    const [a, b] = ids()
    const Setups = section('setup-setups')!.Component
    render(<Setups />)
    expect(screen.queryByRole('radio', { name: 'Active setup' })).toBeNull()
    expect(screen.getByTestId(`browser-row-setup:${b}`)).toBeTruthy()
    expect(screen.queryByTestId(`browser-row-setup-origin:${a}`)).not.toBeNull()
    expect(screen.queryByTestId(`browser-row-setup-origin:${b}`)).toBeNull()
    expect(row(`setup:${b}`).closest('[data-tooltip]')!.getAttribute('data-tooltip')).toBe('Setup B') // repin: one line (spec 6.9)
    act(() => { browserFrame.toggle(`b1/setup:${b}`, false) })
    expect(screen.queryByTestId(`browser-row-setup-origin:${b}`)).not.toBeNull()
    act(() => { state().setActiveSetup(b) })
    expect(screen.queryByTestId(`browser-row-setup-origin:${a}`)).toBeNull()
    expect(screen.queryByTestId(`browser-row-setup-origin:${b}`)).not.toBeNull()
  })
})

describe('the eye', () => {
  it('every row has one; it hides the object for the view and shows it again', () => {
    jobProject()
    const [a, b] = ids()
    act(() => { state().setActiveSetup(b) })
    const Setups = section('setup-setups')!.Component
    render(<Setups />)
    for (const key of ['bed:b1', 'table-item:b1:v1', `setup:${b}`, `setup-origin:${b}`, `setup-stock:${b}`, `part-link:${b}:lb`, `setup-holding:${b}:v1`, `hold-down:${b}:t1`]) {
      expect(screen.getByTestId(`browser-action-visible-${key}`)).toBeTruthy()
    }
    fireEvent.click(screen.getByTestId('browser-action-visible-bed:b1'))
    expect(state().project.beds!.find(x => x.id === 'b1')!.hidden).toBe(true)
    fireEvent.click(screen.getByTestId(`browser-action-visible-hold-down:${b}:t1`))
    expect(state().project.hiddenObjects).toEqual([`hold-down:${b}:t1`])
    expect(row(`hold-down:${b}:t1`).getAttribute('data-muted')).toBe('true')
    // the bed's gear is hidden in one setup only
    fireEvent.click(screen.getByTestId(`browser-action-visible-setup-holding:${b}:v1`))
    expect(state().project.hiddenObjects).toContain(`table-item:b1:v1:${b}`)
    expect(state().project.hiddenObjects).not.toContain(`table-item:b1:v1:${a}`)
    fireEvent.click(screen.getByTestId(`browser-action-visible-hold-down:${b}:t1`))
    expect(state().project.hiddenObjects).toEqual([`table-item:b1:v1:${b}`])
  })

  it('a hidden object reads muted with an eye to show it again', () => {
    jobProject()
    act(() => {
      useCamStore.setState(s => ({ project: { ...s.project, beds: s.project.beds!.map(x => x.id === 'b2' ? { ...x, hidden: true } : x) } }))
    })
    const Setups = section('setup-setups')!.Component
    render(<Setups />)
    act(() => { focusBed('b2') })
    expect(row('bed:b2').getAttribute('data-muted')).toBe('true')
    expect(screen.getByTestId('browser-action-visible-bed:b2').getAttribute('aria-label')).toBe('Show Bed 2 · LienCNC V2')
  })
})

describe('strip and tabs', () => {
  it('the strip names the active bed and lists its setups only', () => {
    jobProject()
    const [a, b, c] = ids()
    const Strip = (registration.stripItems ?? []).find(i => i.id === 'setup-chips')!.Component
    render(<Strip />)
    expect(screen.getByTestId('setup-strip-bed').textContent).toBe('Bed 1')
    expect(screen.getByTestId(`setup-chip-${a}`)).toBeTruthy()
    expect(screen.getByTestId(`setup-chip-${b}`)).toBeTruthy()
    expect(screen.queryByTestId(`setup-chip-${c}`)).toBeNull()
  })

  it('Simulate does not carry the Setup tree (it shows the Operations tree in Play)', () => {
    const onSimulate = (w: unknown) => w === 'all' || w === 'simulate' || (Array.isArray(w) && w.includes('simulate'))
    expect((registration.browserSections ?? []).filter(s => onSimulate(s.workspace)).map(s => s.id)).toEqual([])
    expect((registration.stripItems ?? []).filter(s => onSimulate(s.workspace)).map(s => s.id)).toEqual([])
  })

  it('the card is titled Project on the Setup tab', async () => {
    const { resolveMessage } = await import('../../notices')
    const header = (registration.browserSections ?? []).find(s => s.id === 'browser-header-setup')
    expect(resolveMessage(header!.titleKey)).toBe('Project')
  })
})

describe('hold-down names', () => {
  it('numbers hold-downs of the same kind in a setup (Toe clamp 1, Toe clamp 2), as the plan picture does', () => {
    jobProject()
    const [, b] = ids()
    act(() => {
      useCamStore.setState(s => ({ project: { ...s.project, workholding: { ...s.project.workholding!, instances: [
        ...s.project.workholding!.instances, inst('t2', 'toe', { setupScope: { kind: 'setups', setupIds: [b] } }),
      ] } } }))
      state().setActiveSetup(b)
    })
    const Setups = section('setup-setups')!.Component
    render(<Setups />)
    expect(row(`hold-down:${b}:t1`).textContent).toContain('Toe clamp 1')
    expect(row(`hold-down:${b}:t2`).textContent).toContain('Toe clamp 2')
    // one of them is placed freely, so the group no longer says "on stock edge"
    expect(row(`hold-downs:${b}`).textContent).not.toContain('on stock edge')
  })

  it('selecting a hold-down row selects that clamp, so its card opens, and marks the row', () => {
    jobProject()
    const [, b] = ids()
    act(() => { state().setActiveSetup(b); useClampUi.getState().selectClamp(null) })
    const Setups = section('setup-setups')!.Component
    render(<Setups />)
    fireEvent.click(row(`hold-down:${b}:t1`))
    expect(useClampUi.getState().selectedClampId).toBe('t1')
    expect(row(`hold-down:${b}:t1`).getAttribute('aria-selected')).toBe('true')
  })
})

describe('tree glyphs', () => {
  it('a bed row draws the bed glyph and On the table draws the on-the-table glyph', () => {
    jobProject()
    const Setups = section('setup-setups')!.Component
    render(<Setups />)
    const glyph = (key: string) => row(key).querySelector('[data-icon]')?.getAttribute('data-icon')
    expect(glyph('bed:b1')).toBe('bed')
    expect(glyph('on-the-table:b1')).toBe('on-the-table')
  })
})

describe('the project root, right-click and the folded rail', () => {
  it('the project is the document tab, not a tree row: its menu has Rename, New bed, Project info and Close, and Project info opens the Project card', () => {
    jobProject()
    const Setups = section('setup-setups')!.Component
    render(<Setups />)
    expect(screen.queryByTestId('browser-row-project')).toBeNull()
    expect((registration.browserSections ?? []).some(s => s.id === 'setup-project')).toBe(false)
    expect(items({ kind: 'project' }).map(i => i.id)).toEqual(expect.arrayContaining(['project.rename', 'bed.add', 'project.info', 'project.close']))
    const card = (registration.propertiesCards ?? []).find(c => c.kind === 'project')!
    expect(card.matches(state())).toBe(false)
    run({ kind: 'project' }, 'project.info')
    expect(card.matches(state())).toBe(true)
  })

  it('right-click on a row opens the menu for that object', () => {
    jobProject()
    const [, b] = ids()
    act(() => { state().setActiveSetup(b) })
    const Setups = section('setup-setups')!.Component
    render(<Setups />)
    fireEvent.contextMenu(row(`hold-down:${b}:t1`), { clientX: 40, clientY: 50 })
    expect(contextMenu.get()).toMatchObject({ target: { kind: 'hold-down', setupId: b, instanceId: 't1' }, at: { x: 40, y: 50 } })
    act(() => { focusBed('b2') })
    fireEvent.contextMenu(row('bed:b2'), { clientX: 10, clientY: 20 })
    expect(contextMenu.get()?.target).toEqual({ kind: 'bed', bedId: 'b2' })
    act(() => { contextMenu.close() })
  })

  it('a folded Browser shows one rail icon per visible row, the selected one marked, and a press selects', () => {
    jobProject()
    const [a, , c] = ids()
    act(() => { panelPrefs.set('setup', 'browser', { folded: true }) })
    const Setups = section('setup-setups')!.Component
    render(<PanelSlot side="browser" workspace="setup" metrics={frameMetrics(1440, 900)} logicalWidth={1440} testId="slot">{() => <Setups />}</PanelSlot>)
    for (const key of ['bed:b1', 'on-the-table:b1', `setup:${a}`, `part-link:${a}:la`]) {
      expect(screen.getByTestId(`slot-rail-item-b1/${key}`)).toBeTruthy()
    }
    expect(screen.getByTestId(`slot-rail-item-b1/setup:${a}`).getAttribute('aria-current')).toBe('true')
    expect(screen.getByTestId('slot-rail-item-b2/bed:b2')).toBeTruthy()
    act(() => { focusBed('b2') })
    fireEvent.click(screen.getByTestId('slot-rail-item-b2/bed:b2'))
    expect(state().project.activeSetupId).toBe(c)
    act(() => { panelPrefs.set('setup', 'browser', { folded: false }) })
  })
})

describe('Import part in Parts (first-time-user review, finding 3)', () => {
  it('an empty Parts section offers Import part, in the empty text and on its caption line, and both open the part file picker', () => {
    const Parts = PartsSection
    render(<Parts />)
    expect(screen.getByTestId('browser-empty-parts').textContent).toBe('No parts yet.')
    const picked: string[] = []
    const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (this: HTMLInputElement) { picked.push(`${this.type} ${this.accept}`) })
    try {
      fireEvent.click(screen.getByTestId('parts-import-empty'))
      fireEvent.click(screen.getByTestId('parts-import'))
    } finally { click.mockRestore() }
    // the picker the ribbon's Part import opens: parts, STEP / STL and DXF / SVG
    expect(picked).toEqual(['file .stl,.obj,.dxf,.svg,.step,.stp,.igs,.iges,.json', 'file .stl,.obj,.dxf,.svg,.step,.stp,.igs,.iges,.json'])
    expect(screen.getByTestId('parts-import').getAttribute('aria-label') ?? screen.getByTestId('parts-import').textContent).toContain('Import part')
  })

  it('the caption line keeps Import part when the section has parts', () => {
    jobProject()
    const Parts = PartsSection
    render(<Parts />)
    expect(screen.queryByTestId('parts-import-empty')).toBeNull()
    expect(screen.getByTestId('parts-import')).toBeTruthy()
  })

  // WO-3375 repin: the import's progress moved from this section to the one progress card every
  // long job shows (one progress surface per job, now with Cancel); the same words, read there.
  it('an import in progress shows the file, the step of four in words, a bar and the time so far on the progress card', () => {
    vi.useFakeTimers()
    try {
      const Parts = PartsSection
      render(<><Parts /><JobCard /></>)
      act(() => { useCamStore.setState({ brepImportStatus: { fileName: 'Tray.step', phase: 'load' } }) })
      act(() => { vi.advanceTimersByTime(1_000) })
      expect(screen.getByTestId('ui2-job-label').textContent).toBe('Importing Tray.step')
      expect(screen.getByTestId('ui2-job-detail').textContent).toBe('Step 1 of 4: opening the file')
      // the progress takes the button's place while the part imports
      expect(screen.queryByTestId('parts-import-empty')).toBeNull()
      act(() => { useCamStore.setState({ brepImportStatus: { fileName: 'Tray.step', phase: 'heal' } }) })
      expect(screen.getByTestId('ui2-job-detail').textContent).toBe('Step 3 of 4: repairing the surfaces')
      expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('50')
      act(() => { vi.advanceTimersByTime(11_000) })
      expect(screen.getByTestId('ui2-job-elapsed').textContent).toBe('0:12')
      act(() => { useCamStore.setState({ brepImportStatus: null }) })
      expect(screen.queryByTestId('ui2-job-card')).toBeNull()
    } finally { vi.useRealTimers() }
  })
})

/** Three parts in two auto stocks, as the classic tree reads them: Plate and Bracket in Auto Stock 1
 *  (the active setup's), Knob in Auto Stock 2. */
function stockJob(): { s1: string; s2: string; setupId: string } {
  let s1 = '', s2 = ''
  act(() => {
    for (const id of ['plate', 'bracket', 'knob']) state().addGeometry(geo(id, { name: id[0].toUpperCase() + id.slice(1) }))
    s1 = addAutoStockRow(n => `Auto Stock ${n}`)
    s2 = addAutoStockRow(n => `Auto Stock ${n}`)
    setPartStock('plate', s1); setPartStock('bracket', s1); setPartStock('knob', s2)
    const setup = { id: 'setup-1', name: 'Setup 1', wcs: { label: 'G54', stockId: s1 }, stock: {}, operations: [], notes: '' } as unknown as Setup
    useCamStore.setState(st => ({ project: { ...st.project, setups: [setup], activeSetupId: 'setup-1' } }))
  })
  return { s1, s2, setupId: 'setup-1' }
}

const chevron = (row: HTMLElement) => row.querySelector<HTMLElement>('button.kit-browserrow-chevron')!
const nameOf = (stockId: string) => state().project.sceneStock.autoStocks!.find(a => a.id === stockId)!.name

describe('which parts are in which stock (round 5)', () => {
  // Rule 7 repin (W2e WO-3387, spec 6.7 a thing is one row): every part here is in the setup, so each
  // shows once, as its own row; the ones in the setup's stock say so on that row.
  it("a setup's parts say which of them are in its stock, and only those", () => {
    const { setupId } = stockJob()
    const Setups = section('setup-setups')!.Component
    render(<Setups />)
    const rowOf = (name: string) => [...document.querySelectorAll<HTMLElement>(`[data-testid^="browser-row-part-link:${setupId}:"]`)].find(r => r.textContent?.includes(name))
    expect(rowOf('Plate')?.textContent).toContain('in this stock')
    expect(rowOf('Bracket')?.textContent).toContain('in this stock')
    expect(rowOf('Knob')?.textContent ?? '').not.toContain('in this stock')
    expect(document.querySelectorAll(`[data-testid^="browser-row-stock-member:${setupId}:"]`)).toHaveLength(0)
  })

  // W3: the project-level Stocks group is gone; a setup's card edits its stock (setupStock.w3.test.tsx)

  it('selecting a stock lights the parts it holds in the view; selecting none clears them', () => {
    const { s2 } = stockJob()
    const lit: string[][] = []
    ;(window as unknown as Record<string, unknown>).__cncViewport = { setPartPickSelection: (ids: readonly string[]) => lit.push([...ids]), setSelectedPart: () => {} }
    try {
      act(() => { state().setSelectedStock(s2) })
      expect(lit.at(-1)).toEqual(['knob'])
      act(() => { state().setSelectedStock(null) })
      expect(lit).toEqual([['knob'], []])
    } finally { delete (window as unknown as Record<string, unknown>).__cncViewport }
  })

  // W3: Move to stock is gone with the project-level stocks; the setup card puts a part in or out

  it('the kit menu opens a submenu beside its entry and ArrowLeft closes only the submenu', () => {
    // W3: repinned from Move to stock (gone) onto Move to folder, the same kit submenu
    stockJob()
    const items = menuItems(workspaceRegistry, { workspace: 'setup', target: { kind: 'part', partId: 'knob', partKind: 'geometry' } })
    const onClose = vi.fn()
    render(<ContextMenu title="Knob" items={items} at={{ x: 10, y: 10 }} onClose={onClose} />)
    fireEvent.click(screen.getByTestId('kit-ctxmenu-item-part.moveToFolder'))
    const sub = screen.getByTestId('kit-ctxmenu-item-part.moveToFolder-submenu')
    expect(within(sub).getByTestId('kit-ctxmenu-item-part.moveToFolder.new')).toBeTruthy()
    fireEvent.keyDown(within(sub).getByTestId('kit-ctxmenu-item-part.moveToFolder.new'), { key: 'ArrowLeft' })
    expect(screen.queryByTestId('kit-ctxmenu-item-part.moveToFolder-submenu')).toBeNull()
    expect(screen.getByTestId('kit-ctxmenu-item-part.moveToFolder')).toBeTruthy()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('in Toolpath each setup has a "Stock · n parts" row that opens to its parts', () => {
    const { s1, setupId } = stockJob()
    render(<OperationsSection />)
    // open the bed, then the setup
    for (const id of ['ui2-bed-', 'ui2-setup-setup-1']) {
      const r = [...document.querySelectorAll<HTMLElement>('[data-testid]')].find(e => e.dataset.testid!.startsWith(id))!
      if (r.querySelector('.kit-browserrow-chevron')?.getAttribute('data-expanded') !== 'true') fireEvent.click(chevron(r))
    }
    const row = screen.getByTestId(`ui2-setup-stock-${setupId}`)
    expect(row.textContent).toContain(`${nameOf(s1)} · 2 parts`)
    fireEvent.click(chevron(row))
    expect(screen.getByTestId(`ui2-setup-stock-part-${setupId}-plate`).textContent).toContain('Plate')
    expect(screen.queryByTestId(`ui2-setup-stock-part-${setupId}-knob`)).toBeNull()
  })
})

// ---- round 5, second part: part folders, the classic row menus, 2D layers and loops, models

const items = (target: Parameters<typeof menuItems>[1]['target']) => menuItems(workspaceRegistry, { workspace: 'setup', target })
const labels = (target: Parameters<typeof menuItems>[1]['target']) => items(target).map(i => i.label)
const run = (target: Parameters<typeof menuItems>[1]['target'], id: string) => { act(() => { items(target).find(i => i.id === id)!.run() }) }
const folders = () => state().project.geometryFolders ?? []
const Parts = () => { const P = PartsSection; return <P /> }
const caption = () => screen.getByTestId('browser-section-parts').querySelector<HTMLElement>('.kit-section-header')!
const dropData = (id: string) => ({ types: [DRAG_TYPE_ROW], getData: (k: string) => (k === DRAG_TYPE_ROW ? id : ''), setData: () => {}, dropEffect: 'move' })
const DRAG_TYPE_ROW = 'application/x-browser-row'

/** A DXF part with two layers; Layer 1 holds one contour. */
function sketchPart(): void {
  act(() => {
    state().addGeometry(geo('plate', {
      name: 'Plate', filename: 'plate.dxf', type: 'curves_2d', format: 'dxf',
      layers2d: [{ id: 'L1', name: 'Layer 1', color: '#ffffff', visible: true }, { id: 'L2', name: 'Layer 2', color: '#00ff00', visible: true }],
      loops: [{ id: 'lp1', type: 'contour', closed: true, points: [], layerId: 'L1', area: 100 }],
    } as Partial<ImportedGeometry>))
  })
}

describe('part folders (round 5)', () => {
  afterEach(() => { act(() => { renaming.stop() }) })

  it('the Parts caption has a New folder button; a new folder opens straight into rename', () => {
    render(<Parts />)
    const button = screen.getByTestId('parts-new-folder')
    expect(button.getAttribute('aria-label')).toBe('New folder')
    fireEvent.click(button)
    expect(folders()).toHaveLength(1)
    const id = folders()[0].id
    expect(renaming.get()).toBe(`folder:${id}`)
    expect(screen.getByTestId(`browser-node-folder:${id}`).querySelector('[data-testid="browser-rename"]')).not.toBeNull()
  })

  it('a right-click on the Parts caption offers New folder', () => {
    render(<Parts />)
    fireEvent.contextMenu(caption(), { clientX: 30, clientY: 40 })
    expect(contextMenu.get()?.target).toEqual({ kind: 'parts-section' })
    expect(labels({ kind: 'parts-section' })).toEqual(['New folder'])
    act(() => { contextMenu.close() })
  })

  it('a folder offers New subfolder, Rename and Remove; a subfolder is drawn inside its folder', () => {
    let a = ''
    act(() => { a = state().addGeometryFolder('Plates') })
    expect(labels({ kind: 'part-folder', folderId: a })).toEqual(['New subfolder', 'Rename', 'Remove'])
    render(<Parts />)
    run({ kind: 'part-folder', folderId: a }, 'folder.newSubfolder')
    const child = folders().find(f => f.parentId === a)!
    expect(child).toBeDefined()
    expect(screen.getByTestId(`browser-node-folder:${a}`).querySelector(`[data-testid="browser-node-folder:${child.id}"]`)).not.toBeNull()
    expect(renaming.get()).toBe(`folder:${child.id}`)
  })

  it('a part offers Move to folder ▸ with the folders and New folder…; each files it', () => {
    let a = ''
    act(() => { state().addGeometry(geo('knob', { name: 'Knob' })); a = state().addGeometryFolder('2D') })
    const move = items({ kind: 'part', partId: 'knob', partKind: 'geometry' }).find(i => i.id === 'part.moveToFolder')!
    expect(move.label).toBe('Move to folder')
    expect(move.submenu!.map(e => e.label)).toEqual(['2D', 'New folder…'])
    act(() => { move.submenu![0].run() })
    expect(state().project.geometry.find(g => g.id === 'knob')!.folderId).toBe(a)
    // once filed it can come out again, or go into a new folder that opens in rename
    const again = items({ kind: 'part', partId: 'knob', partKind: 'geometry' }).find(i => i.id === 'part.moveToFolder')!
    expect(again.submenu!.map(e => e.label)).toEqual(['Out of any folder', 'New folder…'])
    act(() => { again.submenu!.find(e => e.label === 'New folder…')!.run() })
    const made = folders().find(f => f.id !== a)!
    expect(state().project.geometry.find(g => g.id === 'knob')!.folderId).toBe(made.id)
    expect(renaming.get()).toBe(`folder:${made.id}`)
  })

  it('dropping a part on the Parts caption takes it out of its folder', () => {
    let a = ''
    act(() => { a = state().addGeometryFolder('2D'); state().addGeometry(geo('knob', { name: 'Knob', folderId: a })) })
    render(<Parts />)
    fireEvent.drop(caption(), { dataTransfer: dropData('knob') })
    expect(state().project.geometry.find(g => g.id === 'knob')!.folderId).toBeNull()
  })

  it("the classic row menu's Rename, Mark as workholding and Edit in sketch are on a part's right-click; Rename on a setup's", () => {
    sketchPart()
    const part = { kind: 'part', partId: 'plate', partKind: 'geometry' } as const
    expect(labels(part)).toEqual(expect.arrayContaining(['Edit part', 'Rename', 'Mark as workholding']))
    // one part editor: no second, sketch-only way in
    expect(labels(part)).not.toContain('Edit in Sketch')
    run(part, 'part.rename')
    expect(renaming.get()).toBe('part:plate')
    run(part, 'part.markWorkholding')
    expect(state().project.geometry.find(g => g.id === 'plate')!.workholding).toBe(true)
    const { setupId } = stockJob()
    run({ kind: 'setup', setupId }, 'setupRow.rename')
    expect(renaming.get()).toBe(`setup:${setupId}`)
  })
})

describe('2D layers and loops (round 5)', () => {
  const layer = (layerId: string) => ({ kind: 'part-layer', geometryId: 'plate', layerId }) as const

  it("a layer's right-click has what the classic layer row had", () => {
    sketchPart()
    expect(labels(layer('L1'))).toEqual(['Edit part', 'Convert to model...', 'Rename layer', 'Change colour…', 'Lock layer', 'Add new layer', 'Delete layer'])
    run(layer('L1'), 'layer.lock')
    expect(labels(layer('L1'))).toEqual(['Rename layer', 'Change colour…', 'Unlock layer', 'Add new layer', 'Delete layer'])
  })

  it('a layer row has its lock beside the eye, and its more button opens the same menu', () => {
    sketchPart()
    render(<Parts />)
    fireEvent.click(screen.getByTestId('browser-action-lock-layer:plate:L1'))
    expect(state().project.geometry.find(g => g.id === 'plate')!.layers2d!.find(l => l.id === 'L1')!.locked).toBe(true)
    fireEvent.click(screen.getByTestId('browser-menu-layer:plate:L1'))
    expect(contextMenu.get()?.target).toEqual(layer('L1'))
    act(() => { contextMenu.close() })
  })

  it('New layer, Change colour and Delete layer change the part', () => {
    sketchPart()
    run({ kind: 'part', partId: 'plate', partKind: 'geometry' }, 'part.newLayer')
    expect(state().project.geometry.find(g => g.id === 'plate')!.layers2d).toHaveLength(3)
    run(layer('L2'), 'layer.colour')
    const input = document.querySelector<HTMLInputElement>('[data-testid="layer-colour-input"]')!
    fireEvent.change(input, { target: { value: '#ff0000' } })
    act(() => { input.dispatchEvent(new Event('change')) })
    expect(state().project.geometry.find(g => g.id === 'plate')!.layers2d!.find(l => l.id === 'L2')!.color).toBe('#ff0000')
    run(layer('L2'), 'layer.delete')
    expect(state().project.geometry.find(g => g.id === 'plate')!.layers2d!.some(l => l.id === 'L2')).toBe(false)
  })

  it("a layer opens to its loops; a loop's Move to layer ▸ moves it", () => {
    sketchPart()
    render(<Parts />)
    fireEvent.click(chevron(screen.getByTestId('browser-row-layer:plate:L1')))
    expect(screen.getByTestId('browser-row-loop:plate:lp1').textContent).toContain('Contour')
    const move = items({ kind: 'part-loop', geometryId: 'plate', loopId: 'lp1' }).find(i => i.id === 'loop.moveToLayer')!
    expect(move.submenu!.map(e => e.label)).toEqual(['Layer 2'])
    act(() => { move.submenu![0].run() })
    expect(state().project.geometry.find(g => g.id === 'plate')!.loops!.find(l => l.id === 'lp1')!.layerId).toBe('L2')
  })
})

describe('models and the fixed stock gizmo (round 5)', () => {
  afterEach(() => { act(() => { renaming.stop() }) })
  const model = { kind: 'part', partId: 'm1', partKind: 'model-item' } as const
  const withModel = () => act(() => { useCamStore.setState(s => ({ project: { ...s.project, modelItems: [{ id: 'm1', name: 'Bracket model' } as never] } })) })

  it('an empty model has a row; Rename model edits its name in place', () => {
    withModel()
    render(<Parts />)
    expect(screen.getByTestId('browser-row-model-item:m1').textContent).toContain('Bracket model')
    expect(labels(model)).toEqual(expect.arrayContaining(['Edit part', 'Rename model...', 'Delete model']))
    run(model, 'part.renameModel')
    const field = screen.getByTestId('browser-node-model-item:m1').querySelector<HTMLInputElement>('input')!
    fireEvent.change(field, { target: { value: 'Clamp body' } })
    fireEvent.submit(field.closest('form')!)
    expect(state().project.modelItems!.find(m => m.id === 'm1')!.name).toBe('Clamp body')
  })

  it('Delete model asks, then removes it', async () => {
    withModel()
    run(model, 'part.deleteModel')
    await act(async () => { state().resolveConfirm(true); await Promise.resolve() })
    expect(state().project.modelItems ?? []).toHaveLength(0)
  })

  it('a combined multi-body STEP part offers Choose body split', () => {
    const reopen = vi.fn()
    act(() => { state().addGeometry(geo('body', { format: 'step', solidCount: 2 } as Partial<ImportedGeometry>)); useCamStore.setState({ reopenMultiBodyImportChoice: reopen } as never) })
    run({ kind: 'part', partId: 'body', partKind: 'geometry' }, 'part.chooseBodySplit')
    expect(reopen).toHaveBeenCalledWith('body')
  })

  it("a fixed stock's move button (now in its setup card) puts the view's handle on it, and a second press takes it off", () => {
    // W3: repinned from the project Stocks row (gone) to the setup card's Stock section
    const enter = vi.fn(), exit = vi.fn()
    ;(window as unknown as Record<string, unknown>).__cncViewport = { enterStockGizmoMode: enter, exitStockGizmoMode: exit, rebuildStock: () => {}, setSelectedPart: () => {} }
    try {
      let id = ''
      act(() => {
        id = addFixedStockRow(n => `Block ${n}`)
        const setup = { id: 'setup-1', name: 'Setup 1', wcs: { label: 'G54', stockId: id }, stock: {}, operations: [], notes: '' } as unknown as Setup
        useCamStore.setState(st => ({ project: { ...st.project, setups: [setup], activeSetupId: 'setup-1' } }))
      })
      const Card = (registration.propertiesCards ?? []).find(c => c.id === 'setup-setup')!.Component
      render(<Card />)
      const button = screen.getByTestId('setup-stock-move')
      expect(button.textContent).toContain('Move stock')
      fireEvent.click(button)
      expect(enter).toHaveBeenCalledWith(id, expect.anything(), expect.any(Function), expect.any(Function))
      expect(screen.getByTestId('setup-stock-move').getAttribute('aria-pressed')).toBe('true')
      fireEvent.click(screen.getByTestId('setup-stock-move'))
      expect(exit).toHaveBeenCalled()
    } finally { delete (window as unknown as Record<string, unknown>).__cncViewport }
  })
})

describe('tree rows say what they are (round 6)', () => {
  it('a layer counts its loops in words, and a folder its parts', () => {
    sketchPart()
    let empty = '', full = ''
    act(() => { empty = state().addGeometryFolder('Spare'); full = state().addGeometryFolder('2D'); state().setGeometryFolderId('plate', full) })
    render(<Parts />)
    expect(screen.getByTestId('browser-row-layer:plate:L1').textContent).toContain('1 loop')
    expect(screen.getByTestId('browser-row-layer:plate:L2').textContent).toContain('0 loops')
    expect(screen.getByTestId(`browser-row-folder:${empty}`).textContent).toContain('empty')
    expect(screen.getByTestId(`browser-row-folder:${full}`).textContent).toContain('1 part')
  })

  it("the outlines an operation's pick made sit under one closed Picked outlines row", () => {
    sketchPart()
    act(() => {
      useCamStore.setState(s => ({ project: { ...s.project, geometry: s.project.geometry.map(g => g.id !== 'plate' ? g : {
        ...g, layers2d: [...(g.layers2d ?? []), { id: 'F2', name: 'Face 2 loops', color: '#888888', visible: true, derived: true }],
      }) } }))
    })
    render(<Parts />)
    const group = screen.getByTestId('browser-row-picked:plate')
    expect(group.textContent).toContain('Picked outlines')
    expect(group.textContent).toContain('1 layer')
    expect(screen.queryByTestId('browser-row-layer:plate:F2')).toBeNull()
    fireEvent.click(chevron(group))
    expect(screen.getByTestId('browser-row-layer:plate:F2').textContent).toContain('Face 2 loops')
  })

  // Rule 7 repin (W2e WO-3387, spec 6.7 a thing is one row): a part linked to the setup and in its
  // stock shows once, as its link row, with "in this stock" as a detail; a stock member that is not
  // linked keeps its row under the stock.
  it('under a setup, a part in the stock shows once: its link row says it is in this stock', () => {
    const { setupId } = stockJob()
    act(() => {
      useCamStore.setState(st => ({ project: { ...st.project, setups: st.project.setups.map(x => x.id === setupId ? { ...x, partLinks: [{ id: 'lp', partId: 'plate', partKind: 'geometry' as const, pose, turn: 'none' }] } as unknown as Setup : x) } }))
    })
    const Setups = section('setup-setups')!.Component
    render(<Setups />)
    const linkRow = screen.getByTestId(`browser-row-part-link:${setupId}:lp`)
    expect(linkRow.textContent).toContain('Plate')
    expect(linkRow.textContent).toContain('in this stock')
    expect(screen.queryByTestId(`browser-row-stock-member:${setupId}:plate`), 'Plate shows once').toBeNull()
    expect(screen.getByTestId(`browser-row-stock-member:${setupId}:bracket`).textContent).toContain('in this stock')
  })

  it("Rename on the project tab's right-click names the project in place on the tab", () => {
    render(<ProjectName />)
    fireEvent.contextMenu(screen.getByTestId('ui2-doc-name-text'), { clientX: 30, clientY: 10 })
    expect(contextMenu.get()?.target).toEqual({ kind: 'project' })
    act(() => { contextMenu.close() })
    expect(items({ kind: 'project' }).map(i => i.id)).toContain('project.rename')
    run({ kind: 'project' }, 'project.rename')
    const field = screen.getByTestId('ui2-doc-name-edit')
    const box = field.tagName === 'INPUT' ? field : within(field).getByRole('textbox')
    fireEvent.change(box, { target: { value: 'Fixture plate' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(useCamStore.getState().project.name).toBe('Fixture plate')
    expect(renaming.get()).toBeNull()
  })
})

// ---- round-4 walk: a part's right-click menu holds the Place tools, for 2D and 3D parts alike
describe("a part's right-click menu places it (a part is a part)", () => {
  const PLACE = ['Move', 'Rotate', 'Drop to floor', 'Lay on face', 'Settle']
  const part = (id: string) => ({ kind: 'part', partId: id, partKind: 'geometry' }) as const

  it('a 3D part and a 2D part get the same five Place entries; a workholding shape gets none', () => {
    act(() => {
      state().addGeometry(geo('solid'))
      state().addGeometry(geo('flat', { format: 'dxf', type: 'curves_2d' } as Partial<ImportedGeometry>))
      state().addGeometry(geo('jaw', { workholding: true } as Partial<ImportedGeometry>))
    })
    expect(labels(part('solid'))).toEqual(expect.arrayContaining(PLACE))
    expect(labels(part('flat'))).toEqual(expect.arrayContaining(PLACE))
    expect(labels(part('jaw')).filter(l => PLACE.includes(l))).toEqual([])
  })

  it('Move selects the part and turns on the move handle, as the ribbon button does', async () => {
    const { placement } = await import('../../ui2/setup/placement')
    act(() => { state().addGeometry(geo('flat', { format: 'dxf', type: 'curves_2d' } as Partial<ImportedGeometry>)); state().setSelectedGeometry(null) })
    run(part('flat'), 'part.setup.place.move')
    expect(state().viewer.selectedGeometryId).toBe('flat')
    expect(placement.get().mode).toBe('translate')
  })
})
