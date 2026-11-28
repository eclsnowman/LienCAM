// @vitest-environment jsdom
//
// WO-3304 (B5): the New UI shell's shortcut manager reads the app's one dialog stack, so Escape
// closes the newest kit Dialog, Window or menu open in the New UI (Shop library, Tool library).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { dialogStack } from '../../commands'
import { WorkspaceRegistryProvider, createDefaultRegistry } from '../../ui2/registry'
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

beforeEach(() => { localStorage.clear(); window.history.replaceState(null, '', '/?newui=1') })
afterEach(() => cleanup())

describe('WO-3304 Escape in the New UI shell', () => {
  it('Escape reaches the app dialog stack: the newest open dialog closes', () => {
    render(<WorkspaceRegistryProvider registry={createDefaultRegistry({ modules: {} })}><Ui2Shell /></WorkspaceRegistryProvider>)
    const closed = vi.fn()
    let remove = () => {}
    act(() => { remove = dialogStack.push('probe.shop-library', () => { closed(); remove() }) })
    act(() => { fireEvent.keyDown(document.body, { key: 'Escape' }) })
    expect(closed).toHaveBeenCalledTimes(1)
    expect(dialogStack.size).toBe(0)
  })
})
