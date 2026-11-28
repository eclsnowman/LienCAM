// @vitest-environment jsdom
//
// WO-3304 (B5, PARITY rows 15 and 16): the old rail's Debug export has a visible home, the Help menu's
// "Save debug snapshot" (the Model runtime's own command, dimmed with its reason until a model is
// open), and the assistant badge shows beside the machine pill while the assistant server runs.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { HelpMenu } from '../../ui2/home/HelpMenu'
import { AssistantBadge } from '../../ui2/home/AssistantBadge'
import { WorkspaceRegistryProvider, createDefaultRegistry } from '../../ui2/registry'
import type { CommandSpec } from '../../commands'

const probe = (ready: boolean, run: () => void): CommandSpec => ({
  id: 'model.debugExport',
  labelKey: 'ui2-settings-home.wo3304:debugSnapshot',
  place: 'model',
  group: 'document',
  kind: 'momentary',
  availability: () => ready ? { ready: true } : { ready: false, reason: 'model-runtime.wo3300:reason.openModel' },
  run,
} as CommandSpec)

function menu(spec?: CommandSpec) {
  const registry = createDefaultRegistry({ modules: {} })
  if (spec !== undefined) registry.register({ owner: 'probe', commands: [spec] })
  render(<WorkspaceRegistryProvider registry={registry}><HelpMenu /></WorkspaceRegistryProvider>)
  fireEvent.click(screen.getByTestId('ui2-help-menu'))
}

afterEach(() => { cleanup(); Reflect.deleteProperty(globalThis, 'liencamHost') })

describe('WO-3304 Help > Save debug snapshot', () => {
  it('runs the Model runtime command when a model is open', () => {
    const ran = vi.fn()
    menu(probe(true, ran))
    fireEvent.click(screen.getByTestId('ui2-help-snapshot'))
    expect(ran).toHaveBeenCalledTimes(1)
  })

  it('is dimmed with its reason, and does nothing, until a model is open', () => {
    const ran = vi.fn()
    menu(probe(false, ran))
    const row = screen.getByTestId('ui2-help-snapshot')
    expect(row.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(row)
    expect(ran).not.toHaveBeenCalled()
  })

  it('is not listed where no lane declares the command', () => {
    menu()
    expect(screen.queryByTestId('ui2-help-snapshot')).toBeNull()
  })
})

describe('WO-3304 assistant badge', () => {
  it('shows nothing without the desktop host, and a badge naming the client while the server runs', () => {
    render(<AssistantBadge />)
    expect(screen.queryByTestId('ui2-assistant-badge')).toBeNull()
    cleanup()
    let push: (s: unknown) => void = () => {}
    Object.defineProperty(globalThis, 'liencamHost', {
      configurable: true,
      value: { mcp: { setEnabled: async () => undefined, getState: async () => ({ running: true, clientName: null }), onState: (cb: (s: unknown) => void) => { push = cb; return () => {} } } },
    })
    render(<AssistantBadge />)
    act(() => push({ running: true, clientName: 'Claude' }))
    expect(screen.getByTestId('ui2-assistant-badge').textContent).toContain('Claude')
    act(() => push({ running: false, clientName: null }))
    expect(screen.queryByTestId('ui2-assistant-badge')).toBeNull()
  })
})
