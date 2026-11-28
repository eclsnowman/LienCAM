// @vitest-environment jsdom
//
// WO-3376: every New UI command can take a key, in ONE store (uiPrefs.commandShortcutOverrides,
// keyed by command id; the WO-3257 CAM rows are command ids in it too). Settings > Shortcuts lists
// every command the registry holds, grouped by where it runs. A key set there runs its command in
// its workspace through the shell's one shortcut manager at the next key press, survives a reload,
// is refused (and named) when another command in the same place already answers to it, and jog,
// deadman and stop are never listed and never remapped.
//
// The page and the overrides module are new; they load through import.meta.glob so the tree before
// the change fails at an assertion here, not at an import.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ComponentType } from 'react'
import { READY, type CommandId, type CommandSpec } from '../../commands'
import type { MessageKey } from '../../notices'
import { useProjectPicker } from '../../lib/projectOpen/picker'
import { useCamStore } from '../../store'
import { UI_PREFS_STORAGE_KEY, useUiPrefs } from '../../store/uiPrefs'
import { WorkspaceRegistryProvider, createDefaultRegistry, type WorkspaceRegistry } from '../../ui2/registry'
import { Ui2Shell } from '../../ui2/shell'
import { tabOf } from '../../commands/types'
import { workspaceIdFor } from '../../ui2/shell/workspaces'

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

const PAGE = import.meta.glob<{ CommandShortcuts: ComponentType }>('../../ui2/settings/CommandShortcuts.tsx')
const OVERRIDES = import.meta.glob<typeof import('../../commands/shortcuts/overrides')>('../../commands/shortcuts/overrides.ts')

async function page(): Promise<ComponentType> {
  const load = PAGE['../../ui2/settings/CommandShortcuts.tsx']
  expect(load, 'Settings > Shortcuts has a page that lists every command').toBeDefined()
  return (await load!()).CommandShortcuts
}
async function overrides() {
  const load = OVERRIDES['../../commands/shortcuts/overrides.ts']
  expect(load, 'one module says which key each command has and which may be remapped').toBeDefined()
  return load!()
}

const MOTION_IDS = ['control.jog.xPlus', 'control.deadman', 'control.estop', 'control.feedHold', 'control.stop'] as const

function probe(id: CommandId): CommandSpec {
  return {
    id, labelKey: `app-shell-settings-menus:${id}` as MessageKey, place: 'control', group: 'motion', kind: 'momentary',
    ...(id === 'control.jog.xPlus' ? { shortcut: 'J' } : {}), availability: () => READY, run: () => {},
  }
}

let registry: WorkspaceRegistry
async function mount(withMotion = false) {
  const Page = await page()
  registry = createDefaultRegistry()
  if (withMotion) for (const id of MOTION_IDS) registry.commandRegistry.register(probe(id))
  render(
    <WorkspaceRegistryProvider registry={registry}>
      <Ui2Shell />
      <Page />
    </WorkspaceRegistryProvider>,
  )
  // the start page opens over a fresh app; the operator closes it to work (its window holds the keys)
  act(() => { useProjectPicker.getState().close() })
}

const stored = () => useUiPrefs.getState().commandShortcutOverrides
const tab = () => tabOf(workspaceIdFor(useCamStore.getState().workspace, useCamStore.getState().viewer.mode))
const flush = async () => { await act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve() }) }
function pressPage(key: string, init: KeyboardEventInit = {}) {
  act(() => { document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })) })
}
function record(id: string, key: string, init: Record<string, unknown> = {}) {
  const box = screen.getByTestId(`ui2-shortcut-key-${id}`)
  act(() => { box.focus() })
  fireEvent.keyDown(box, { key, ...init })
}

beforeEach(() => {
  localStorage.clear()
  window.history.replaceState(null, '', '/?newui=1')
  act(() => {
    useUiPrefs.setState({ commandShortcutOverrides: null } as never)
    useCamStore.setState({ activeModal: null, workspace: 'cam' })
    useCamStore.getState().setViewerMode('setup')
  })
  expect(tab()).toBe('setup')
})
afterEach(() => {
  cleanup()
  act(() => { useUiPrefs.setState({ commandShortcutOverrides: null } as never) })
})

describe('WO-3376 Settings > Shortcuts lists every command', () => {
  it('lists every command the registry holds, grouped by where it runs, with its key now', async () => {
    await mount()
    expect(screen.queryByTestId('ui2-command-shortcuts'), 'the page is drawn').not.toBeNull()
    const specs = registry.commandRegistry.list()
    expect(specs.length).toBeGreaterThan(20)
    const missing = specs.filter(spec => screen.queryByTestId(`ui2-shortcut-row-${spec.id}`) === null).map(spec => spec.id)
    expect(missing, 'every registry command has a row').toEqual([])
    for (const spec of specs) {
      const row = screen.getByTestId(`ui2-shortcut-row-${spec.id}`)
      expect(row.closest(`[data-place="${spec.place}"]`), `${spec.id} sits under its own place`).not.toBeNull()
    }
    expect(screen.getByTestId('ui2-shortcut-key-workspace.toolpath').textContent).toBe('3')
    expect(screen.getByTestId('ui2-shortcut-key-toolpath.generate').textContent).toBe('G')
    expect(screen.getByTestId('ui2-shortcut-key-toolpath.generateAll').textContent).toBe('Shift+G')
  })
})

describe('WO-3376 a key set in Settings runs its command', () => {
  it('runs the command in its workspace at the next key press, and the old key is free', async () => {
    await mount()
    expect(tab()).not.toBe('toolpath')
    record('workspace.toolpath', 't')
    expect(screen.getByTestId('ui2-shortcut-key-workspace.toolpath').textContent).toBe('T')
    fireEvent.click(screen.getByTestId('ui2-shortcut-apply-workspace.toolpath'))
    expect(stored()).toEqual({ version: 1, bindings: { 'workspace.toolpath': 'T' } })
    pressPage('3')
    await flush()
    expect(tab(), 'the old key no longer moves to Toolpath').not.toBe('toolpath')
    pressPage('t')
    await flush()
    expect(tab(), 'the new key runs the command').toBe('toolpath')
  })

  it('a cleared key leaves its command with none; with nothing stored the default key runs it', async () => {
    await mount()
    fireEvent.click(screen.getByTestId('ui2-shortcut-clear-workspace.toolpath'))
    expect(screen.getByTestId('ui2-shortcut-key-workspace.toolpath').textContent).toBe('None')
    pressPage('3')
    await flush()
    expect(tab(), 'a cleared key runs nothing').not.toBe('toolpath')
    fireEvent.click(screen.getByTestId('ui2-shortcut-restore-workspace.toolpath'))
    expect(stored()).toEqual({ version: 1, bindings: {} })
    pressPage('3')
    await flush()
    expect(tab(), 'the default key runs it again').toBe('toolpath')
  })

  it('keeps the key through a reload of the preferences, in the one map only', async () => {
    await mount()
    record('workspace.toolpath', 't')
    fireEvent.click(screen.getByTestId('ui2-shortcut-apply-workspace.toolpath'))
    const blob = JSON.parse(localStorage.getItem(UI_PREFS_STORAGE_KEY) ?? '{}') as { state?: Record<string, unknown> }
    expect(blob.state?.commandShortcutOverrides).toEqual({ version: 1, bindings: { 'workspace.toolpath': 'T' } })
    expect(blob.state && 'camShortcutOverrides' in blob.state, 'no second copy of the map').toBe(false)
    const saved = localStorage.getItem(UI_PREFS_STORAGE_KEY)!
    act(() => { useUiPrefs.setState({ commandShortcutOverrides: null } as never) })
    localStorage.setItem(UI_PREFS_STORAGE_KEY, saved)
    await act(async () => { await useUiPrefs.persist.rehydrate() })
    expect(stored()).toEqual({ version: 1, bindings: { 'workspace.toolpath': 'T' } })
    pressPage('t')
    await flush()
    expect(tab()).toBe('toolpath')
  })

  it('a CAM row is a command id in the same map: Generate takes R, the classic handler reads it', async () => {
    await mount()
    record('toolpath.generate', 'r')
    fireEvent.click(screen.getByTestId('ui2-shortcut-apply-toolpath.generate'))
    expect(stored()).toEqual({ version: 1, bindings: { 'toolpath.generate': 'R' } })
    const { matchCamShortcut } = await import('../../lib/shortcuts/camShortcutRegistry')
    const press = (key: string) => ({ key, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false })
    expect(matchCamShortcut(press('r'), stored())).toBe('computeOperationToolpath')
    expect(matchCamShortcut(press('g'), stored())).toBeNull()
  })
})

describe('WO-3376 a clash is refused and named, never stolen', () => {
  it('refuses a key another command in the same place has, names it, and changes nothing', async () => {
    await mount()
    record('workspace.toolpath', '1')
    fireEvent.click(screen.getByTestId('ui2-shortcut-apply-workspace.toolpath'))
    const why = screen.getByTestId('ui2-shortcut-problem-workspace.toolpath')
    // P11-15 (owner 11-25): the clash is a sign on the row, its words on hover (and for screen readers)
    expect(why.classList.contains('ui2-warn-sign')).toBe(true)
    expect(why.textContent).toContain('Setup')
    expect(stored()).toBeNull()
    expect(screen.getByTestId('ui2-shortcut-key-workspace.setup').textContent).toBe('1')
    record('toolpath.newOperation', 'g')
    fireEvent.click(screen.getByTestId('ui2-shortcut-apply-toolpath.newOperation'))
    expect(screen.getByTestId('ui2-shortcut-problem-toolpath.newOperation').textContent).toMatch(/G/)
    expect(stored()).toBeNull()
  })

  it('clears a key, frees it for another command, and Restore all puts every default back', async () => {
    await mount()
    fireEvent.click(screen.getByTestId('ui2-shortcut-clear-workspace.setup'))
    expect(stored()).toEqual({ version: 1, bindings: { 'workspace.setup': null } })
    record('workspace.toolpath', '1')
    fireEvent.click(screen.getByTestId('ui2-shortcut-apply-workspace.toolpath'))
    expect(stored()).toEqual({ version: 1, bindings: { 'workspace.setup': null, 'workspace.toolpath': '1' } })
    fireEvent.click(screen.getByTestId('ui2-shortcuts-restore-all'))
    expect(stored()).toEqual({ version: 1, bindings: {} })
    expect(screen.getByTestId('ui2-shortcut-key-workspace.setup').textContent).toBe('1')
    expect(screen.getByTestId('ui2-shortcut-key-workspace.toolpath').textContent).toBe('3')
  })
})

describe('WO-3376 jog, deadman and stop stay out', () => {
  it('never lists them and never takes a stored key for them', async () => {
    const o = await overrides()
    await mount(true)
    for (const id of MOTION_IDS) {
      expect(registry.commandRegistry.get(id), `${id} is in the registry`).toBeDefined()
      expect(screen.queryByTestId(`ui2-shortcut-row-${id}`), `${id} is not listed`).toBeNull()
      const spec = registry.commandRegistry.get(id)!
      expect(o.editCommandShortcut(registry.commandRegistry.list(), null, spec, 'K')).toEqual({ ok: false, problem: 'motion' })
      expect(o.effectiveShortcut(spec, { version: 1, bindings: { [id]: 'K' } })).toBe(o.defaultShortcut(spec))
    }
    expect(o.commandRemappedBindings(registry.commandRegistry.list(), { version: 1, bindings: { 'control.jog.xPlus': 'K' } }).size).toBe(0)
  })
})
