// @vitest-environment jsdom
//
// M3 B7 round 3 (lead first look with the Bracket job sample): Play is reached from Toolpath only
// (no Toolpath | Simulate switch, the number key stays on Toolpath); the Operations tree groups
// setups under their bed (Project > Beds > Setups > Operations); a selected setup's Properties
// card in Toolpath is drawn with the kit, like the operation card.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { Operation, Setup } from '../../types'
import type { Bed } from '../../types/beds'
import { openSection } from '../support/oneOpenSection'

const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => memory.set(k, v),
  removeItem: (k: string) => memory.delete(k), clear: () => memory.clear(),
} })

const { useCamStore } = await import('../../store')
const { cycleTab } = await import('../../ui2/shell/workspaces')
const { OperationsSection } = await import('../../ui2/toolpath/OperationsSection')
const { registration: toolpathRegistration } = await import('../../ui2/toolpath/registration')

const op = (id: string) =>
  ({ id, name: id.toUpperCase(), type: 'pocket', enabled: true, status: 'pending', toolId: 'none', params: {} }) as unknown as Operation
const setup = (id: string, name: string, operations: Operation[]) => ({
  id, name, notes: '', operations, holdingMethod: undefined,
  stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: '' },
  wcs: { id: `wcs-${id}`, label: 'G54', fixtureOffset: 54, origin: { x: 0, y: 0, z: 20 },
    xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 }, originBinding: { kind: 'manual' } },
}) as unknown as Setup

/** The Bracket job's shape: Setup A and B on Bed 1, Setup C on Bed 2. */
function seedBracket(): void {
  const setups = [setup('a', 'Setup A · Top', [op('face'), op('pocket')]), setup('b', 'Setup B · Bottom', [op('flip')]), setup('c', 'Setup C · Sheet 1', [op('cut')])]
  const beds: Bed[] = [{ id: 'bed-1', name: 'Bed 1', setupIds: ['a', 'b'], tableItemIds: [] }, { id: 'bed-2', name: 'Bed 2', setupIds: ['c'], tableItemIds: [] }]
  const s = useCamStore.getState()
  useCamStore.setState({ project: { ...s.project, setups, beds, activeSetupId: 'a', activeOperationId: null, stocks: [], geometry: [] } })
  useCamStore.getState().setWorkspace('cam')
  useCamStore.getState().setViewerMode('toolpath')
}

afterEach(() => { cleanup() })

describe('M3 B7 Play is reached from Toolpath only', () => {
  it('the Toolpath number key pressed again stays on Toolpath (it no longer turns to Simulate)', () => {
    seedBracket()
    cycleTab('toolpath')
    expect(useCamStore.getState().viewer.mode, 'the Toolpath key keeps Toolpath').toBe('toolpath')
    // in Play the key does nothing either: Back to Toolpath is the way out
    useCamStore.getState().setViewerMode('simulation')
    cycleTab('toolpath')
    expect(useCamStore.getState().viewer.mode).toBe('simulation')
  })
})

describe('M3 B7 the Operations tree groups setups under their bed', () => {
  it('draws each bed with its setups under it, in run order, and the operations under each setup', () => {
    seedBracket()
    render(<OperationsSection />)
    const rows = [...screen.getByTestId('ui2-operations').querySelectorAll('[data-testid^="ui2-bed-"], [data-testid^="ui2-setup-"], [data-testid^="ui2-op-"]')]
      .map(r => r.getAttribute('data-testid'))
      .filter(id => id !== null && /^ui2-(bed|setup|op)-[a-z0-9-]+$/.test(id) && !/^ui2-(setup|op)-(newOperation|newFolder|suppress|menu|why|line)/.test(id))
      // #1308 wraps each operation row in a ui2-op-line-<id> holder for its one-line tooltip: not a row of its own
    expect(rows, 'Bed 1 > Setup A, B; Bed 2 > Setup C').toEqual([
      'ui2-bed-bed-1', 'ui2-setup-a', 'ui2-op-face', 'ui2-op-pocket', 'ui2-setup-b', 'ui2-op-flip',
      'ui2-bed-bed-2', 'ui2-setup-c', 'ui2-op-cut',
    ])
    expect(screen.getByTestId('ui2-bed-bed-1').textContent).toContain('Bed 1')
    // a setup sits one level under its bed, its operations one under it
    const level = (id: string) => screen.getByTestId(id).closest('[aria-level]')?.getAttribute('aria-level')
    expect([level('ui2-bed-bed-2'), level('ui2-setup-c'), level('ui2-op-cut')]).toEqual(['1', '2', '3'])
  })

  it('a project with no beds reads as one bed holding every setup', () => {
    seedBracket()
    useCamStore.setState({ project: { ...useCamStore.getState().project, beds: undefined } })
    render(<OperationsSection />)
    const beds = [...screen.getByTestId('ui2-operations').querySelectorAll('[data-testid^="ui2-bed-"]')].map(r => r.getAttribute('data-testid'))
    expect(beds).toEqual(['ui2-bed-bed-1'])
  })

  it('pressing a setup row selects the setup', () => {
    seedBracket()
    render(<OperationsSection />)
    const row = screen.getByTestId('ui2-setup-c')
    fireEvent.click(within(row).getByText('Setup C · Sheet 1'))
    expect(useCamStore.getState().project.activeSetupId).toBe('c')
  })
})

describe('M3 B7 the setup Properties card in Toolpath', () => {
  // M3 B8 (new-user audit 4): the Setup tab's Setup card, one card in both tabs
  it('is a kit card: kit select for Holding method, kit fields, Edit work origin in the footer', () => {
    seedBracket()
    const reg = toolpathRegistration.propertiesCards?.find(c => c.id === 'toolpath-setup')
    expect(reg?.workspace, 'a Toolpath card for a selected setup').toBe('toolpath')
    expect(reg!.matches(useCamStore.getState())).toBe(true)
    const Component = reg!.Component
    render(<Component />)
    const card = screen.getByTestId('setup-card')
    openSection('setup-card-holding')
    expect(card.querySelector('.kit-card')).not.toBeNull()
    // the kit Select draws a native select inside its own frame; the old form's bare one is gone
    expect(card.querySelector('[data-testid="setup-holding-method"] select')).not.toBeNull()
    expect(card.querySelector('.props-select, .props-btn, .props-group')).toBeNull()
    fireEvent.change(card.querySelector('[data-testid="setup-holding-method"] select')!, { target: { value: 'vise' } })
    expect(useCamStore.getState().project.setups[0].holdingMethod).toBe('vise')
    fireEvent.click(screen.getByText('Edit work origin'))
    expect(useCamStore.getState().activeModal).toBe('edit-setup')
  })

  it('steps aside for an operation', () => {
    seedBracket()
    useCamStore.setState({ project: { ...useCamStore.getState().project, activeOperationId: 'face' } })
    const reg = toolpathRegistration.propertiesCards?.find(c => c.id === 'toolpath-setup')
    expect(reg?.matches(useCamStore.getState()), 'the operation card shows instead').toBe(false)
  })
})
