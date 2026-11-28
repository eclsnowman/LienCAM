// @vitest-environment jsdom
// M3 B8: the Setup ribbon, the Properties cards for the plan page's objects and the bottom strip
// (plan-bed.png, plan-clamps.png). Read through the lane's one registration, the way the shell reads it:
//   1 The band holds Bed, Setup, Place, Stock and Workholding with the plan's buttons in the plan's order
//     (the owner 11-02: Place is its own full-size group and Import part a band button), and
//     every Setup command is still in the band or one caption ▾ away.
//   2 The strip names the bed (its label opens the bed's card) and, after a rule, the workholding chip:
//     the active setup's hold-downs, else the bed's On the table gear.
//   3 Table gear: Mounted to (mate, turn, lock), Jaws in each setup, Used by, Source; edits write the
//     gear, Cancel puts them back.
//   4 A hold-down: Placed on (edge, along, reach over), Follows, Keep-out.
//   5 A bed and a part link: name and machine; which way up, copies and the setups that use it.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, act, fireEvent, within } from '@testing-library/react'
import type { ImportedGeometry, Project, Setup, WorkholdingInstance } from '../../types'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  get length() { return mem.size }, clear: () => mem.clear(),
  getItem: (k: string) => mem.get(k) ?? null, key: (i: number) => [...mem.keys()][i] ?? null,
  removeItem: (k: string) => { mem.delete(k) }, setItem: (k: string, v: string) => { mem.set(k, String(v)) },
} })

const { useCamStore } = await import('../../store')
await import('../../ui2/registry')
const { registration } = await import('../../ui2/setup/registration')
const { resolveMessage } = await import('../../notices')
const { useClampUi } = await import('../../components/workholding/ClampEditor')

const state = () => useCamStore.getState()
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

/** plan-bed.png and plan-clamps.png as data: Bed 1 (Vise 1 on its table, mated to hole C3 and locked)
 *  runs Setup A and Setup B (its own jaw opening, the part turned over about X); Bed 2 runs Setup C
 *  with a toe clamp 25 % along the stock edge. */
function jobProject(): void {
  const setup = (id: string, name: string) => ({ id, name, wcs: { label: 'G54' }, stock: {}, operations: [], notes: '' }) as unknown as Setup
  const link = (id: string, turn: 'none' | 'x') => ({ id, partId: 'bracket', partKind: 'geometry' as const, pose, turn })
  act(() => {
    useCamStore.setState(s => ({
      project: {
        ...s.project,
        machine: { ...s.project.machine, name: 'LienCNC V2' },
        geometry: [geo('bracket', { name: 'Bracket' }), geo('vise-fixed', { workholding: true }), geo('vise-jaw', { workholding: true })],
        beds: [
          { id: 'b1', name: 'Bed 1', setupIds: ['sa', 'sb'], tableItemIds: ['v1'] },
          { id: 'b2', name: 'Bed 2', setupIds: ['sc'], tableItemIds: [] },
        ],
        setups: [
          { ...setup('sa', 'Setup A · Top'), partLinks: [link('la', 'none')] },
          { ...setup('sb', 'Setup B · Bottom'), partLinks: [link('lb', 'x')], gear: [{ equipmentId: 'v1', jointValuesMm: { jaw: 84 } }] },
          { ...setup('sc', 'Setup C · Sheet 1'), partLinks: [] },
        ],
        activeSetupId: 'sa',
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
            inst('t1', 'toe', { setupScope: { kind: 'setups', setupIds: ['sc'] }, placement: { kind: 'boundary', target: { kind: 'stock', id: 's', loopId: 'outline' }, fraction: 0.25, normalOffsetMm: 6, yawOffsetDeg: 0, lastResolvedWorldPose: pose } }),
          ],
        },
      } as Project,
    }))
  })
}

/** The Properties card the shell would show now, by its registration kind. */
const shownCard = () => (registration.propertiesCards ?? []).filter(c => c.workspace === 'setup').sort((a, b) => a.order - b.order).find(c => c.matches(state()))
const cardOfKind = (kind: string) => (registration.propertiesCards ?? []).find(c => c.kind === kind)
const instance = (id: string) => state().project.workholding!.instances.find(i => i.id === id)!
const Strip = () => { const S = registration.stripItems!.find(s => s.id === 'setup-chips')!.Component; return <S /> }

beforeEach(() => {
  act(() => {
    state().newProject()
    state().setWorkspace('cam')
    useClampUi.getState().selectClamp(null)
  })
})
afterEach(() => { cleanup() })

describe('Setup ribbon (plan-bed.png)', () => {
  const band = (registration.ribbonGroups ?? []).filter(g => g.workspace === 'setup' && g.mode === undefined).sort((a, b) => a.order - b.order)
  const words = (id: string, form: 'band' | 'menu') => band.find(g => g.id === id)?.actions
    .filter(a => (form === 'menu') === (a.form === 'menu')).map(a => resolveMessage(a.labelKey)) ?? []

  it('holds Bed, Setup, Place, Stock and Workholding, in that order', () => {
    expect(band.map(g => resolveMessage(g.captionKey))).toEqual(['Bed', 'Setup', 'Place', 'Stock', 'Workholding'])
  })

  it('draws the plan\'s buttons in each group, big ones first', () => {
    expect(words('setup-bed', 'band')).toEqual(['New bed', 'Machine kit', 'Table grid', 'Nest parts'])
    expect(words('setup-setup', 'band')).toEqual(['New setup', 'Work origin', 'Flip side'])
    expect(words('setup-place', 'band')).toEqual(['Move', 'Rotate', 'Drop to floor', 'Lay on face', 'Settle'])
    expect(band.find(g => g.id === 'setup-place')!.actions.every(a => a.form === 'big')).toBe(true)
    expect(words('setup-stock', 'band')).toEqual(['Stock', 'Link part', 'Import part'])
    expect(words('setup-workholding', 'band')).toEqual(['Vise', 'Clamps', 'Fixture', 'Seat stock', 'Place another', 'Mark as holding'])
    const forms = band.find(g => g.id === 'setup-workholding')!.actions.map(a => a.form)
    expect(forms).toEqual(['big', 'big', 'big', 'small', 'small', 'small', 'menu'])
  })

  it('keeps every Setup command in the band or one caption ▾ away (a tool is never dropped)', () => {
    const placed = new Set([...band, ...(registration.ribbonGroups ?? []).filter(g => g.mode === 'nest')].flatMap(g => g.actions.map(a => a.commandId)))
    for (const c of registration.commands ?? []) expect(placed.has(c.id), c.id).toBe(true)
    // W3: Auto stock / Fixed size left the menu; the setup card's Stock section holds both kinds
    expect(words('setup-stock', 'menu')).toEqual(['Stock from part', 'STEP / STL', 'DXF / SVG'])
  })

  it('Table grid flips the view\'s table grid; Link part links the selected part into the active setup', async () => {
    jobProject()
    const command = (id: string) => registration.commands?.find(c => c.id === id)
    expect(command('setup.tableGrid'), 'setup.tableGrid').toBeDefined()
    expect(command('setup.linkPart'), 'setup.linkPart').toBeDefined()
    const run = (id: string) => command(id)!.run({ workspace: 'setup' })
    const grid = state().viewer.showGrid
    await act(async () => { await run('setup.tableGrid') })
    expect(state().viewer.showGrid).toBe(!grid)
    act(() => { state().setActiveSetup('sc'); state().setSelectedGeometry('bracket') })
    const link = command('setup.linkPart')!
    expect(link.availability({ workspace: 'setup' }).ready).toBe(true)
    await act(async () => { await run('setup.linkPart') })
    expect(state().project.setups.find(s => s.id === 'sc')!.partLinks!.map(l => l.partId)).toEqual(['bracket'])
    expect(link.availability({ workspace: 'setup' }).ready).toBe(false)
  })
})

describe('Bottom strip (plan-bed.png, plan-clamps.png)', () => {
  it('names the bed, lists its setups, then the bed\'s On the table chip', () => {
    jobProject()
    render(<Strip />)
    const strip = screen.getByTestId('setup-strip')
    expect(screen.getByTestId('setup-strip-bed').textContent).toBe('Bed 1')
    expect(within(strip).getByTestId('setup-chip-sa').textContent).toContain('Setup A · Top')
    expect(screen.queryByTestId('setup-strip-on-table')?.textContent).toBe('On the table')
  })

  it('shows the active setup\'s hold-downs instead, and its press opens the first one\'s card', () => {
    jobProject()
    act(() => { state().setActiveSetup('sc') })
    render(<Strip />)
    expect(screen.getByTestId('setup-strip-bed').textContent).toBe('Bed 2')
    const chip = screen.queryByTestId('setup-strip-holddowns')
    expect(chip?.textContent).toBe('1 hold-down')
    act(() => { fireEvent.click(chip!) })
    expect(shownCard()?.kind).toBe('hold-down')
    // plan-clamps.png: Place another stays ready for the picked hold-down
    const another = registration.commands?.find(c => c.id === 'setup.workholding.placeAnother')
    expect(another?.availability({ workspace: 'setup' }).ready).toBe(true)
  })

  it('the bed label opens the bed\'s card; picking a setup closes it', () => {
    jobProject()
    render(<Strip />)
    act(() => { fireEvent.click(screen.getByTestId('setup-strip-bed')) })
    expect(shownCard()?.kind).toBe('bed')
    act(() => { fireEvent.click(screen.getByTestId('setup-chip-sb')) })
    expect(shownCard()?.kind).not.toBe('bed')
  })
})

describe('Table gear card (plan-bed.png)', () => {
  function openVise() {
    jobProject()
    // the tree selects bed gear through its fixed body
    act(() => { state().setSelectedGeometry('vise-fixed') })
    const card = cardOfKind('table-gear')
    expect(card).toBeDefined()
    expect(shownCard()?.kind).toBe('table-gear')
    const C = card!.Component
    render(<C />)
  }

  it('shows the mate, turn and lock, the jaws in each setup, which setups use it and its source', () => {
    openVise()
    const card = screen.getByTestId('gear-card')
    expect(within(card).getByTestId('gear-card-tag').textContent).toBe('On the table')
    expect(within(card).getByTestId('gear-card-mate').textContent).toContain('hole C3')
    expect(within(card).getByTestId('gear-card-lock').querySelector('[aria-checked="true"]')?.textContent).toBe('Locked')
    expect(within(card).getByTestId('gear-card-turn').querySelector('[aria-checked="true"]')?.textContent).toBe('0°')
    expect((within(card).getByTestId('gear-card-jaw-sa').querySelector('input') as HTMLInputElement).value).toMatch(/^40/)
    expect((within(card).getByTestId('gear-card-jaw-sb').querySelector('input') as HTMLInputElement).value).toMatch(/^84/)
    expect(within(card).getByTestId('gear-card-used-sb').querySelector('input')?.checked).toBe(true)
    expect(within(card).getByTestId('gear-card-template').textContent).toBe('Vise 1')
    expect(card.textContent).toContain('Save to kit')
  })

  it('writes turn, lock and Used by to the gear; Cancel puts them back', () => {
    openVise()
    act(() => { fireEvent.click(screen.getByRole('radio', { name: '90°' })) })
    expect(instance('v1').worldPose.rotation.z).toBe(90)
    act(() => { fireEvent.click(screen.getByRole('radio', { name: 'Free' })) })
    expect(instance('v1').tableMate?.locked).toBe(false)
    act(() => { fireEvent.click(screen.getByTestId('gear-card-used-sb').querySelector('input')!) })
    expect(state().project.setups.find(s => s.id === 'sb')!.gear!.find(g => g.equipmentId === 'v1')?.off).toBe(true)
    act(() => { fireEvent.click(screen.getByText('Cancel')) })
    expect(instance('v1').worldPose.rotation.z).toBe(0)
    expect(instance('v1').tableMate?.locked).toBe(true)
    expect(state().project.setups.find(s => s.id === 'sb')!.gear!.find(g => g.equipmentId === 'v1')?.off).toBeFalsy()
  })

  it('Close on part (WO-2190) sets this setup\'s opening to the part\'s width plus the clearance, one undo step', async () => {
    openVise()
    const card = screen.getByTestId('gear-card')
    const jaw = () => state().project.setups.find(s => s.id === 'sa')!.gear?.find(g => g.equipmentId === 'v1')?.jointValuesMm?.jaw
    // only parts are offered: the vise's own bodies are workholding
    const picker = within(card).getByTestId('gear-card-close-part').querySelector('select')!
    expect([...picker.options].map(o => o.textContent)).toEqual(['Bracket'])
    const clearance = within(card).getByTestId('gear-card-close-clearance').querySelector('input')!
    act(() => { fireEvent.change(clearance, { target: { value: '2' } }) })
    act(() => { fireEvent.keyDown(clearance, { key: 'Enter' }) })
    expect(jaw()).toBeUndefined()
    await act(async () => {
      fireEvent.click(within(card).getByTestId('gear-card-close-on-part'))
      await new Promise(r => setTimeout(r, 0))
    })
    // Bracket is 40 across the jaw's X travel; + 2 clearance, in the active Setup A only
    expect(jaw()).toBeCloseTo(42, 6)
    expect(state().project.setups.find(s => s.id === 'sb')!.gear!.find(g => g.equipmentId === 'v1')?.jointValuesMm?.jaw).toBe(84)
    expect((within(card).getByTestId('gear-card-jaw-sa').querySelector('input') as HTMLInputElement).value).toMatch(/^42/)
    expect(state().consoleEvents.at(-1)?.message).toContain('Close on part: the vise "Vise 1" is set to 42')
    act(() => { state().undo() })
    expect(jaw()).toBeUndefined()
    expect((within(card).getByTestId('gear-card-jaw-sa').querySelector('input') as HTMLInputElement).value).toMatch(/^40/)
  })

  it('Close on part in one setup leaves the other setup\'s opening untouched', async () => {
    openVise()
    const gearIn = (id: string) => state().project.setups.find(s => s.id === id)!.gear?.find(g => g.equipmentId === 'v1')
    act(() => { state().setActiveSetup('sb') })
    const clearance = screen.getByTestId('gear-card-close-clearance').querySelector('input')!
    act(() => { fireEvent.change(clearance, { target: { value: '3' } }) })
    act(() => { fireEvent.keyDown(clearance, { key: 'Enter' }) })
    await act(async () => {
      fireEvent.click(screen.getByTestId('gear-card-close-on-part'))
      await new Promise(r => setTimeout(r, 0))
    })
    // Setup B (active) goes from 84 to the 40 mm Bracket + 3; Setup A keeps the vise's own 40, nothing written
    expect(gearIn('sb')?.jointValuesMm?.jaw).toBeCloseTo(43, 6)
    expect(gearIn('sa')).toBeUndefined()
    expect((screen.getByTestId('gear-card-jaw-sa').querySelector('input') as HTMLInputElement).value).toMatch(/^40/)
  })
})

describe('Hold-down card (plan-clamps.png)', () => {
  it('shows the edge, how far along, how far it reaches over, Follow, and the keep-out', () => {
    jobProject()
    act(() => { state().setActiveSetup('sc'); useClampUi.getState().selectClamp('t1') })
    const card = cardOfKind('hold-down')
    expect(card).toBeDefined()
    expect(shownCard()?.kind).toBe('hold-down')
    const C = card!.Component
    render(<C />)
    const el = screen.getByTestId('holddown-card')
    expect(within(el).getByTestId('holddown-card-tag').textContent).toBe('Setup C')
    expect((within(el).getByTestId('holddown-card-along').querySelector('input') as HTMLInputElement).value).toMatch(/^25/)
    expect((within(el).getByTestId('holddown-card-reach').querySelector('input') as HTMLInputElement).value).toMatch(/^6/)
    expect(within(el).getByTestId('holddown-card-follow').querySelector('[aria-checked="true"]')?.textContent).toBe('Follow')
    act(() => { fireEvent.click(screen.getByRole('radio', { name: 'Stay' })) })
    const p = instance('t1').placement
    expect(p?.kind === 'boundary' && p.follow).toBe(false)
    expect(el.textContent).toContain('Toolpaths avoid it')
  })
})

describe('Bed and part link cards', () => {
  it('a bed card names the bed and its machine and lists its table and setups', () => {
    jobProject()
    render(<Strip />)
    act(() => { fireEvent.click(screen.getByTestId('setup-strip-bed')) })
    const card = cardOfKind('bed')
    expect(card).toBeDefined()
    const C = card!.Component
    render(<C />)
    const el = screen.getByTestId('bed-card')
    expect(within(el).getByTestId('bed-card-tag').textContent).toBe('LienCNC V2')
    expect(within(el).getByTestId('bed-card-table-v1').textContent).toContain('Vise 1')
    expect(within(el).getByTestId('bed-card-setup-sb').textContent).toContain('Setup B · Bottom')
  })

  it('a part link card turns the link over in this setup only and lists the setups that use it', () => {
    jobProject()
    act(() => { state().setSelectedGeometry('bracket') })
    const card = cardOfKind('part-link')
    expect(card).toBeDefined()
    expect(shownCard()?.kind).toBe('part-link')
    const C = card!.Component
    render(<C />)
    const el = screen.getByTestId('link-card')
    expect(within(el).getByTestId('link-card-tag').textContent).toBe('Setup A')
    expect(within(el).getByTestId('link-card-used-sb').querySelector('input')?.checked).toBe(true)
    expect(within(el).getByTestId('link-card-used-sc').querySelector('input')?.checked).toBe(false)
    act(() => { fireEvent.click(screen.getByRole('radio', { name: 'Over X' })) })
    expect(state().project.setups.find(s => s.id === 'sa')!.partLinks![0].turn).toBe('x')
    expect(state().project.setups.find(s => s.id === 'sb')!.partLinks![0].turn).toBe('x')
  })
})
