// @vitest-environment jsdom
// Owner 2026-11-08: nest ancestry, one tree home, and a visible return route to Edit nest.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { ImportedGeometry, NestRecord, Setup } from '../../types'
import type { PartLink } from '../../types/beds'
import { useCamStore } from '../../store'
import { workspaceRegistry } from '../../ui2/registry'
import { SetupsSection } from '../../ui2/setup/sections'
import { RegistryPropertiesCard } from '../../ui2/shell/cards'
import { browserFrame } from '../../ui2/browser/frameState'
import { NestHost } from '../../ui2/setup/NestHost'
import { objectPick } from '../../ui2/setup/objectPick'

const zero = { x: 0, y: 0, z: 0 }
const state = () => useCamStore.getState()
const part = (id: string, extra: Partial<ImportedGeometry> = {}): ImportedGeometry => ({
  id, name: 'Part 1', filename: 'plate.stl', format: 'stl', type: 'mesh', loaded: true,
  position: zero, rotation: zero,
  boundingBox: { min: zero, max: { x: 40, y: 25, z: 8 }, size: { x: 40, y: 25, z: 8 }, center: { x: 20, y: 12.5, z: 4 } },
  ...extra,
} as ImportedGeometry)

function fixture(legacy = false) {
  const nest: NestRecord = {
    id: 'n1', name: 'Nest 1', boundStockId: 'sheet', sheet: { width: 160, height: 100 }, thickness: 8,
    style: 'ninety', seed: 1, spacing: { partGap: 3, sheetMargin: 5, windowGap: 2 },
    sources: [{ geometryId: 'seed', quantity: 6 }],
    placements: Array.from({ length: 6 }, (_, i) => ({ partId: 'seed', instanceId: `i${i}`, x: 5 + (i % 3) * 43, y: 5 + Math.floor(i / 3) * 28, rotationDeg: 0, depth: 0 })),
    unplaced: [], utilization: 0.375, status: 'ready',
  }
  const links: PartLink[] = nest.placements.map((p, i) => ({
    id: `copy-${i}`, partId: 'part', partKind: 'geometry', turn: 'none',
    pose: { position: { x: p.x, y: p.y, z: 0 }, rotation: zero },
    ...(legacy ? {} : { nestPlacement: { nestId: nest.id, instanceId: p.instanceId } }),
  }))
  const loose: PartLink = { id: 'loose', partId: 'loose', partKind: 'geometry', turn: 'none', pose: { position: zero, rotation: zero } }
  const setup: Setup = {
    id: 's1', name: 'Setup 1', operations: [], notes: '', stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: '' },
    wcs: { id: 'w1', xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 }, origin: { x: 0, y: 0, z: 8 }, stockId: 'sheet', label: 'G54', fixtureOffset: 54,
      originBinding: { kind: 'stock_corner', stockId: 'sheet', cornerRow: 2, cornerCol: 0, cornerFace: 'top' } },
    partLinks: [...links, loose],
  }
  act(() => {
    useCamStore.setState(s => ({ project: { ...s.project, activeBedId: undefined, beds: undefined,
      geometry: [part('part'), part('seed', { ownerNestId: 'n1', loops: [{ id: 'outline', layerId: 'layer', closed: true, type: 'contour', area: 1000, points: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 25 }, { x: 0, y: 25 }] }] }), part('loose', { name: 'Loose part', filename: 'loose.stl' })],
      geometryFolders: [], nests: [nest], setups: [setup], activeSetupId: setup.id, workholding: undefined,
      sceneStock: { ...s.project.sceneStock, autoStocks: [], fixedStocks: [{ id: 'sheet', name: 'Nest 1 stock', width: 160, height: 100, depth: 8, position: zero, visible: true, locked: true }] },
    } }))
  })
  return { nest, setup }
}

beforeEach(() => {
  act(() => { state().newProject(); state().closeModal(); state().setWorkspace('cam'); objectPick.pickBed(null); browserFrame.reset() })
})
afterEach(() => { cleanup(); workspaceRegistry.exitMode('setup'); vi.restoreAllMocks() })

function mount(host = false) {
  return render(<><SetupsSection /><RegistryPropertiesCard workspace="setup" testId="properties" />{host && <NestHost />}</>)
}
const nestRow = () => screen.getByTestId('browser-row-nest:n1')
const expand = () => fireEvent.click(within(nestRow()).getByRole('button', { name: /expand/i }))

describe('Setup nest ancestry', () => {
  it.each([false, true])('groups all six copies once, keeps loose parts, and exposes the actual seed (legacy=%s)', legacy => {
    fixture(legacy); mount()
    expect(nestRow().textContent).toContain('Nest 1 - 6 x Part 1')
    expect(nestRow().getAttribute('aria-expanded')).toBe('false')
    expect(nestRow().textContent).toContain('38 %')
    expect(screen.queryByTestId('browser-section-nests')).toBeNull()
    expect(screen.queryByTestId('browser-row-part-link:s1:copy-0')).toBeNull()
    expect(screen.getByTestId('browser-row-part-link:s1:loose')).toBeTruthy()
    expand()
    const group = screen.getByTestId('browser-node-nest:n1')
    expect(within(group).getAllByTestId(/^browser-row-(part-link|nest-part|nest-copy):/)).toHaveLength(6)
    expect(within(group).getByTestId('browser-row-nest-part:n1:seed').textContent).toContain('Seed')
    expect(within(group).getByTestId('browser-row-part-link:s1:copy-5').textContent).toContain('Copy 6')
  })

  it.each(['nest', 'copy', 'stock', 'seed'])('shows a named Nest section and opens the existing prefilled editor from %s', selection => {
    fixture(); mount(true)
    if (selection === 'nest') fireEvent.click(nestRow())
    if (selection === 'stock') fireEvent.click(screen.getByTestId('browser-row-setup-stock:s1'))
    if (selection === 'copy' || selection === 'seed') {
      expand()
      fireEvent.click(screen.getByTestId(selection === 'copy' ? 'browser-row-part-link:s1:copy-4' : 'browser-row-nest-part:n1:seed'))
    }
    expect(screen.getByTestId('nest-context').textContent).toContain('Nest 1')
    const edit = screen.getByRole('button', { name: /^Edit nest$/ })
    expect(edit.getAttribute('data-kit')).toBe('Button')
    expect(edit.getAttribute('data-form')).toBe('text')
    expect(edit.getAttribute('data-emphasis')).toBe('secondary')
    fireEvent.click(screen.getByTestId('nest-context-edit'))
    expect(state().nestEditTarget).toBe('n1')
    expect(state().activeModal).toBe('new-nest')
    expect(screen.getByTestId('nest-card')).toBeTruthy()
    expect(Number(screen.getByTestId('nest-sheet-width').querySelector('input')?.value)).toBe(160)
    expect(screen.getByTestId('nest-pick-parts-in-viewport')).toBeTruthy()
    expect(screen.getByTestId('nest-calculate')).toBeTruthy()
  })

  it('uses Seed and Copy 2 through 6 both before and during Edit nest', () => {
    fixture(); mount(true); expand()
    const instanceRows = () => within(screen.getByTestId('browser-node-nest:n1'))
      .getAllByTestId(/^browser-row-(part-link|nest-part|nest-copy):/).map(row => row.textContent)
    const before = instanceRows()
    expect(before).toHaveLength(6)
    expect(before[0]).toContain('Seed')
    before.slice(1).forEach((row, i) => { expect(row).toContain(`Copy ${i + 2}`) })
    fireEvent.doubleClick(nestRow())
    expect(instanceRows()).toEqual(before)
    expect(state().project.nests![0].placements).toHaveLength(6)
  })

  it('opens the editor by double-click, with the owning setup active', () => {
    fixture(); mount(true)
    fireEvent.doubleClick(nestRow())
    expect(state().nestEditTarget).toBe('n1')
    expect(state().project.activeSetupId).toBe('s1')
    expect(screen.getByTestId('nest-card')).toBeTruthy()
  })

  it('retains rename, visibility, recalculate, explode and remove on the nest row menu', () => {
    fixture(); mount()
    fireEvent.click(screen.getByTestId('browser-menu-nest:n1'))
    for (const id of ['rename', 'edit', 'visibility', 'recompute', 'explode', 'remove']) {
      expect(screen.getByTestId(`browser-menu-item-${id}`)).toBeTruthy()
    }
    fireEvent.click(screen.getByTestId('browser-menu-item-visibility'))
    expect(state().project.nests![0].visible).toBe(false)
  })

  it('keeps 2D and unbound nests reachable in the setup and does not change stored placements', () => {
    const { nest } = fixture()
    act(() => { useCamStore.setState(s => ({ project: { ...s.project, setups: s.project.setups.map(x => ({ ...x, partLinks: [] })), nests: [{ ...nest, boundStockId: undefined }] } })) })
    const original = structuredClone(state().project.nests![0].placements)
    mount(); expand()
    expect(screen.getAllByTestId(/^browser-row-(nest-copy|nest-part):/)).toHaveLength(6)
    fireEvent.click(screen.getAllByTestId(/^browser-row-nest-copy:/)[2])
    expect(screen.getByTestId('nest-context-edit')).toBeTruthy()
    expect(state().project.nests![0].placements).toEqual(original)
  })

  it('gives a shared sheet one stable home, even when another setup is active', () => {
    const { setup } = fixture()
    act(() => { useCamStore.setState(s => ({ project: { ...s.project, setups: [setup, { ...setup, id: 's2', name: 'Setup 2' }], activeSetupId: 's2' } })) })
    mount()
    // The first setup starts folded; opening it reveals the only nest row.
    fireEvent.click(within(screen.getByTestId('browser-row-setup:s1')).getByRole('button', { name: /expand/i }))
    expect(screen.getAllByTestId('browser-row-nest:n1')).toHaveLength(1)
    fireEvent.click(nestRow())
    expect(state().project.activeSetupId).toBe('s1')
    expect(screen.getByTestId('nest-context-edit')).toBeTruthy()
  })

  it('keeps a nest under its bed when the project has no setup', () => {
    fixture()
    act(() => { useCamStore.setState(s => ({ project: { ...s.project, setups: [], activeSetupId: null } })) })
    mount()
    fireEvent.click(nestRow())
    expect(screen.getByTestId('nest-context-edit')).toBeTruthy()
    expect(screen.queryByTestId('browser-section-nests')).toBeNull()
    expand()
    expect(screen.getAllByTestId(/^browser-row-(nest-copy|nest-part):/)).toHaveLength(6)
  })

  it.each([0, 1, 4])('shows exactly the placed count for partial and empty results (%s)', count => {
    fixture()
    act(() => { useCamStore.setState(s => ({ project: { ...s.project,
      nests: s.project.nests!.map(n => ({ ...n, placements: n.placements.slice(0, count) })),
      setups: s.project.setups.map(x => ({ ...x, partLinks: x.partLinks!.slice(0, count) })),
    } })) })
    mount()
    expect(nestRow().textContent).toContain(`Nest 1 - ${count} x Part 1`)
    if (count > 0) expand()
    expect(screen.queryAllByTestId(/^browser-row-(nest-copy|nest-part|part-link):/)).toHaveLength(count)
  })

  it('does not attribute an ordinary link on another sheet to a nest', () => {
    fixture(true)
    act(() => { useCamStore.setState(s => ({ project: { ...s.project, setups: s.project.setups.map(x => ({ ...x, wcs: { ...x.wcs, stockId: 'other', originBinding: undefined } })) } })) })
    mount(); expand()
    expect(screen.getByTestId('browser-row-part-link:s1:copy-0')).toBeTruthy()
    fireEvent.click(screen.getByTestId('browser-row-part-link:s1:copy-0'))
    expect(screen.queryByTestId('nest-context')).toBeNull()
  })
})
