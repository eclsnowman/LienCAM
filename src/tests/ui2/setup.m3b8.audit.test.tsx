// @vitest-environment jsdom
// M3 B8, new-user audit round 1 (items 4 and 11):
//   4a The Setup tab shows the Setup card for the active setup even when the Toolpath tab left an
//      operation active (it showed that operation in the old Properties form).
//   4b A setup whose holding method was never chosen reads it from its own workholding: the vise it uses
//      reads Vise, not None; a chosen method still wins.
//   4c The Setup and Toolpath tabs show one Setup card (the same component, same fields).
//   11 With no setup in the project, Work origin (and the other setup commands) say the next step,
//      New setup; with setups but none picked, they name the Project tree, the panel's own name.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, act } from '@testing-library/react'
import type { Project, Setup, WorkholdingInstance } from '../../types'
import { openSection } from '../support/oneOpenSection'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  get length() { return mem.size }, clear: () => mem.clear(),
  getItem: (k: string) => mem.get(k) ?? null, key: (i: number) => [...mem.keys()][i] ?? null,
  removeItem: (k: string) => { mem.delete(k) }, setItem: (k: string, v: string) => { mem.set(k, String(v)) },
} })

const { useCamStore } = await import('../../store')
await import('../../ui2/registry')
const { registration: setupReg } = await import('../../ui2/setup/registration')
const { registration: toolpathReg } = await import('../../ui2/toolpath/registration')
const { SETUP_COMMANDS } = await import('../../ui2/setup/commands')
const { resolveMessage } = await import('../../notices')
const { useClampUi } = await import('../../components/workholding/ClampEditor')

const state = () => useCamStore.getState()
const pose = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }
const shownCard = (workspace: 'setup' | 'toolpath') => {
  const reg = workspace === 'setup' ? setupReg : toolpathReg
  return (reg.propertiesCards ?? []).filter(c => c.workspace === workspace).sort((a, b) => a.order - b.order).find(c => c.matches(state()))
}
const reason = (id: string) => {
  const a = SETUP_COMMANDS.find(c => c.id === id)!.availability({} as never)
  return a.ready ? null : resolveMessage(a.reason)
}

/** Setup 1 holds the part in Vise 1 (the audit's project), its holding method never chosen; it has a
 *  Pocket the Toolpath tab left active. */
function viseProject(extra: Partial<Setup> = {}): void {
  const vise: WorkholdingInstance = { id: 'v1', definitionId: 'vise', definitionRevision: 1, setupScope: { kind: 'all' }, worldPose: pose, jointValuesMm: { jaw: 40 } }
  const geo = (id: string, more: object = {}) => ({
    id, name: id, filename: `${id}.stl`, type: 'mesh', format: 'stl', loaded: true, ...pose,
    boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 80, y: 60, z: 20 }, size: { x: 80, y: 60, z: 20 }, center: { x: 40, y: 30, z: 10 } }, ...more,
  })
  const setup = {
    id: 's1', name: 'Setup 1', wcs: { label: 'G54', origin: { x: 0, y: 0, z: 0 } }, stock: {}, notes: '',
    operations: [{ id: 'op1', name: 'Pocket 2', type: 'pocket_2d' }], gear: [{ equipmentId: 'v1', jointValuesMm: { jaw: 60 } }], ...extra,
  } as unknown as Setup
  act(() => {
    useCamStore.setState(s => ({
      project: {
        ...s.project,
        geometry: [geo('block'), geo('vise-fixed', { workholding: true }), geo('vise-jaw', { workholding: true })],
        beds: [{ id: 'b1', name: 'Bed 1', setupIds: ['s1'], tableItemIds: ['v1'] }],
        setups: [setup],
        activeSetupId: 's1',
        activeOperationId: 'op1',
        workholding: {
          definitions: [{ id: 'vise', revision: 1, name: 'Vise 1', kind: 'vise', components: [
            { id: 'fixed', name: 'Fixed', geometryId: 'vise-fixed', localPose: pose },
            { id: 'jaw', name: 'Jaw', geometryId: 'vise-jaw', localPose: pose, joint: { kind: 'linear', axis: { x: 1, y: 0, z: 0 }, minMm: 0, maxMm: 150 } },
          ] }],
          instances: [vise],
        },
      } as Project,
    }))
  })
}

beforeEach(() => {
  act(() => {
    state().newProject()
    state().setWorkspace('cam')
    useClampUi.getState().selectClamp(null)
  })
})
afterEach(() => { cleanup() })

describe('audit 4: the right panel shows the setup', () => {
  it('the Setup tab shows the Setup card although Toolpath left an operation active', () => {
    viseProject()
    expect(state().project.activeOperationId).toBe('op1')
    expect(shownCard('setup')?.kind).toBe('setup')
  })

  it('Toolpath still shows the operation card for an active operation', () => {
    viseProject()
    expect(shownCard('toolpath')?.kind).not.toBe('setup')
  })

  it('a setup held by its vise reads Vise when no method was chosen', () => {
    viseProject()
    act(() => { state().setActiveOperation(null) })
    const Card = shownCard('setup')!.Component
    render(<Card />)
    openSection('setup-card-holding')
    const select = screen.queryByTestId('setup-holding-method')?.querySelector('select')
    expect(select).not.toBeNull()
    expect(select!.value).toBe('vise')
    // reading it stores nothing: the job sheet keeps what the operator chose
    expect(state().project.setups[0].holdingMethod).toBeUndefined()
  })

  it('a chosen method wins over the workholding', () => {
    viseProject({ holdingMethod: 'tape_glue' })
    act(() => { state().setActiveOperation(null) })
    const Card = shownCard('setup')!.Component
    render(<Card />)
    openSection('setup-card-holding')
    expect(screen.queryByTestId('setup-holding-method')?.querySelector('select')?.value).toBe('tape_glue')
  })

  it('the Setup and Toolpath tabs show one Setup card', () => {
    viseProject()
    act(() => { state().setActiveOperation(null) })
    const inSetup = shownCard('setup')
    const inToolpath = shownCard('toolpath')
    expect(inSetup?.kind).toBe('setup')
    expect(inToolpath?.kind).toBe('setup')
    expect(inToolpath?.Component).toBe(inSetup?.Component)
  })
})

describe('audit 11: a setup command says the next step', () => {
  it('with no setup yet it says to press New setup', () => {
    act(() => {
      useCamStore.setState(s => ({ project: { ...s.project, setups: [], activeSetupId: null } }))
    })
    for (const id of ['setup.workOrigin', 'setup.flipSide']) {
      expect(reason(id), id).toBe('No setup yet. Press New setup to make one.')
    }
    // repinned 11-05 (owner: "we should always be able to create stock"): with no setup, Stock is
    // ready and makes one on a new block (stockFlow.e1105 pins what it makes)
    expect(reason('setup.stock')).toBeNull()
  })

  it('with setups but none picked it names the Project tree', () => {
    viseProject()
    act(() => { useCamStore.setState(s => ({ project: { ...s.project, activeSetupId: null, activeOperationId: null } })) })
    expect(reason('setup.workOrigin')).toBe('Pick a setup in the Project tree first.')
  })
})
