// @vitest-environment jsdom
//
// WO-3320: ribbon icon buttons in every workspace (spec 6.2). A ribbon button draws its icon from
// the WO-3286 set. Full-size ribbon (the owner 11-01): every button is full size (icon over the label);
// the approved M1 ribbon pictures' small buttons are the group's less used tools, after its main
// ones. A button whose icon the set does not have draws its label alone, never an empty box.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { READY } from '../../commands'
import { useCamStore } from '../../store'
import { WorkspaceRegistryProvider, createDefaultRegistry, type WorkspaceRegistration, type WorkspaceRegistry } from '../../ui2/registry'
import { Ui2Shell } from '../../ui2/shell'

vi.mock('../../ui2/shell/hosts', async () => {
  const { createElement: el } = await import('react')
  const { typedMock } = await import('../support/typedMock')
  const stand = (id: string) => () => el('div', { 'data-testid': id })
  return typedMock<typeof import('../../ui2/shell/hosts')>({
    MachineStatusHost: () => el('span', { 'data-testid': 'host-machine-status' }),
    ViewportHost: stand('host-viewport'),
    ModelWorkspaceHost: stand('host-model'),
    ControlWorkspaceHost: stand('host-control'),
    WindowHosts: () => el('div', { 'data-testid': 'host-windows' }),
    useAppWiring: () => {},
  })
})

const LABEL = 'ui2-shell.wo3285:actNest' as const

const command = (id: `${string}.${string}`, icon?: string) =>
  ({ id, labelKey: LABEL, icon, place: 'setup' as const, group: 'g', kind: 'momentary' as const, availability: () => READY, run: () => {} })

// a lane as the Model and Simulate lanes register theirs: command ids, icons on the commands or none
const LANE: WorkspaceRegistration = {
  owner: 'lane',
  commands: [
    command('model.sweep', 'sweep'),
    command('model.extrude', 'extrude'),
    command('lane.unknown', 'no-such-icon'),
    command('simulate.cycleTime'),
  ],
  ribbonGroups: [{
    id: 'lane-group', workspace: 'setup', order: 300, captionKey: LABEL,
    actions: [
      { id: 'sweep', labelKey: LABEL, commandId: 'model.sweep' },
      { id: 'extrude', labelKey: LABEL, commandId: 'model.extrude' },
      { id: 'unknown', labelKey: LABEL, commandId: 'lane.unknown' },
      { id: 'cycle', labelKey: LABEL, commandId: 'simulate.cycleTime' },
      { id: 'own', labelKey: LABEL, icon: 'drill', form: 'small', run: () => {} },
    ],
  }],
}

function shellWith(registry: WorkspaceRegistry) {
  return render(<WorkspaceRegistryProvider registry={registry}><Ui2Shell /></WorkspaceRegistryProvider>)
}

const button = (id: string) => screen.getByTestId(`ui2-ribbon-${id}`)
const glyph = (id: string) => button(id).querySelector('.kit-icon[data-glyph] svg')

beforeEach(() => {
  localStorage.clear()
  window.history.replaceState(null, '', '/?newui=1')
  useCamStore.setState({ workspace: 'cam', activeModal: null, viewer: { ...useCamStore.getState().viewer, mode: 'setup' } })
})
afterEach(cleanup)

describe('WO-3320 ribbon icon buttons', () => {
  // Full-size ribbon (the owner 11-01): every ribbon tool is full size, icon over label; the M1
  // pictures' small buttons are the group's less used tools, after its main ones
  it('draws every tool full size with its icon, the less used ones included', () => {
    const registry = createDefaultRegistry({ modules: {} })
    registry.register(LANE)
    shellWith(registry)
    // the command's own icon (M1 Model: Extrude is a main tool)
    expect(button('extrude').getAttribute('data-form')).toBe('big')
    expect(button('extrude').querySelector('.kit-icon')?.getAttribute('data-icon')).toBe('extrude')
    expect(glyph('extrude')).not.toBeNull()
    // M1 Model: Sweep was a small button; it is full size now
    expect(button('sweep').getAttribute('data-form')).toBe('big')
    expect(glyph('sweep')).not.toBeNull()
    // no icon on the command: the shell's look table gives it (M1 Simulate: Cycle time)
    expect(button('cycle').getAttribute('data-form')).toBe('big')
    expect(button('cycle').querySelector('.kit-icon')?.getAttribute('data-icon')).toBe('cycle-time')
    // the lane's own icon wins; its form 'small' only marks the tool less used
    expect(button('own').getAttribute('data-form')).toBe('big')
    expect(button('own').querySelector('.kit-icon')?.getAttribute('data-icon')).toBe('drill')
    // no ribbon button in any band is a stacked mini button
    expect(document.querySelectorAll('.ui2-band .kit-button[data-form="small"]')).toHaveLength(0)
  })

  it('draws a tool whose icon the set lacks as a full-size label, never an empty box', () => {
    const registry = createDefaultRegistry({ modules: {} })
    registry.register(LANE)
    shellWith(registry)
    expect(button('unknown').getAttribute('data-form')).toBe('big')
    expect(button('unknown').querySelector('.kit-icon')).toBeNull()
  })

  it('puts the main tools first in the group and the less used ones after them, in order', () => {
    const registry = createDefaultRegistry({ modules: {} })
    registry.register(LANE)
    shellWith(registry)
    const forms = [...screen.getByTestId('ui2-group-lane-group').querySelectorAll('.kit-button')].map(b => b.getAttribute('data-form'))
    const icons = [...screen.getByTestId('ui2-group-lane-group').querySelectorAll('.kit-button')].map(b => b.querySelector('.kit-icon')?.getAttribute('data-icon') ?? null)
    expect(forms).toEqual(['big', 'big', 'big', 'big', 'big'])
    expect(icons).toEqual(['extrude', null, 'cycle-time', 'sweep', 'drill'])
  })

  it('draws the shell\'s own New setup with the Setup icon', () => {
    shellWith(createDefaultRegistry({ modules: {} }))
    expect(button('new-setup').getAttribute('data-form')).toBe('big')
    expect(button('new-setup').querySelector('.kit-icon')?.getAttribute('data-icon')).toBe('setup-new')
    expect(glyph('new-setup')).not.toBeNull()
  })
})
