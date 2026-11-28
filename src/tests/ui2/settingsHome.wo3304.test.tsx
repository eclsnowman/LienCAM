// @vitest-environment jsdom
//
// WO-3304 (UI M2 W2-11): the New UI Settings window (app pages only), the Home menu and start page,
// the finished app bar, and the console pill with its card. Written before the code: on the stub
// every assertion below fails at its expect, and passes on the real screens.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useCamStore } from '../../store'
import { useUiPrefs } from '../../store/uiPrefs'
import { publishPartWorkspaceHistory } from '../../lib/workspace/activeWorkspaceHistory'
import { AppBar } from '../../ui2/shell/AppBar'
import { Ui2Shell } from '../../ui2/shell'
import { SettingsWindow } from '../../ui2/settings/SettingsWindow'
import { HomeMenu } from '../../ui2/home/HomeMenu'
import { useProjectPicker } from '../../lib/projectOpen/picker'
import { StartWindow } from '../../ui2/home/StartWindow'
import { ConsolePill } from '../../ui2/home/ConsolePill'
import { ConsoleLog } from '../../ui2/home/ConsoleLog'
import { registration as homeRegistration } from '../../ui2/home/registration'
import { registration as settingsRegistration } from '../../ui2/settings/registration'
import type { ShellPrefs } from '../../ui2/shell/prefs'

vi.mock('../../ui2/shell/hosts', async () => {
  const { createElement: h } = await import('react')
  const { typedMock } = await import('../support/typedMock')
  const stand = (id: string) => () => h('div', { 'data-testid': id })
  return typedMock<typeof import('../../ui2/shell/hosts')>({
    MachineStatusHost: () => h('span', { 'data-testid': 'host-machine-status' }),
    ViewportHost: ({ suspended }: { suspended: boolean; resetKey: string }) => h('div', { 'data-testid': 'host-viewport', 'data-suspended': suspended }),
    ModelWorkspaceHost: stand('host-model'),
    ControlWorkspaceHost: stand('host-control'),
    WindowHosts: stand('host-windows'),
    useAppWiring: () => {},
  })
})

const PAGES = ['General', 'Appearance', 'Navigation', 'Shortcuts', 'Import and projection', 'Nesting', 'Performance', 'Machine and control', 'Assistant', 'User data']

/** The kit Window draws its navigation list; the buttons are found by their page names. */
function navNames(): string[] {
  const nav = open('settings2-window').querySelector('.kit-window-nav')
  return [...(nav?.querySelectorAll('button') ?? [])].map(b => b.textContent ?? '')
}
function goto(page: string): void {
  const nav = open('settings2-window').querySelector('.kit-window-nav')
  const button = [...(nav?.querySelectorAll('button') ?? [])].find(b => b.textContent === page)
  expect(button).toBeDefined()
  fireEvent.click(button as HTMLElement)
}

function prefs(over: Partial<ShellPrefs> = {}): ShellPrefs {
  return { theme: 'dark', setTheme: () => {}, scaleChoice: 'auto', setScaleChoice: () => {}, ...over }
}

/** The kit Select puts its test id on the field; the control an operator changes is the select inside. */
function selectIn(testId: string): HTMLSelectElement {
  const field = screen.queryByTestId(testId)
  expect(field, `${testId} is drawn`).not.toBeNull()
  return within(field as HTMLElement).getByRole('combobox') as HTMLSelectElement
}

function resetButton(): HTMLElement {
  const button = screen.queryByRole('button', { name: 'Reset page' })
  expect(button, 'Reset page is drawn').not.toBeNull()
  return button as HTMLElement
}

function open(testId: string): HTMLElement {
  const el = screen.queryByTestId(testId)
  expect(el).not.toBeNull()
  return el as HTMLElement
}

beforeEach(() => {
  localStorage.clear()
  window.history.replaceState(null, '', '/?newui=1')
  useCamStore.setState({ activeModal: null, workspace: 'cam', consoleEvents: [], projectOpen: null })
  useCamStore.getState().setDisplayUnits('mm')
  useCamStore.getState().setExportUnits('mm')
})
afterEach(() => { cleanup(); publishPartWorkspaceHistory(Symbol('x'), null) })

describe('WO-3304 Settings window', () => {
  it('has the ten app pages, in order, and none for the machine', () => {
    useCamStore.setState({ activeModal: 'settings' })
    render(<SettingsWindow />)
    const win = open('settings2-window')
    // the eight pages, then the two rows that point to where a page moved (Machine window, Help)
    expect(navNames()).toEqual([...PAGES, 'GRBL Controller SettingsMachine', 'AboutHelp'])
    expect(within(win).queryByTestId('settings-grbl-table')).toBeNull()
  })

  it('closes through the close button and stays shut when Settings is not the active window', () => {
    render(<SettingsWindow />)
    expect(screen.queryByTestId('settings2-window')).toBeNull()
    act(() => useCamStore.setState({ activeModal: 'settings' }))
    fireEvent.click(within(open('settings2-window')).getByRole('button', { name: /close/i }))
    expect(useCamStore.getState().activeModal).toBeNull()
  })

  it('changes the same stored settings as the classic window', () => {
    useCamStore.setState({ activeModal: 'settings' })
    render(<SettingsWindow />)
    fireEvent.change(selectIn('settings2-display-units'), { target: { value: 'inch' } })
    expect(useCamStore.getState().appSettings.displayUnits).toBe('inch')
    fireEvent.change(selectIn('settings2-export-units'), { target: { value: 'inch' } })
    expect(useCamStore.getState().appSettings.exportUnits).toBe('inch')
    fireEvent.click(within(screen.getByTestId('settings2-open-direct')).getByRole('checkbox'))
    expect(useUiPrefs.getState().projectOpenDirectly).toBe(true)
    goto('Navigation')
    // Pick any other offered scheme by its option value; preset names stay out of the source (release scan).
    const scheme = selectIn('settings2-mouse-scheme') as HTMLSelectElement
    const other = Array.from(scheme.options).map(o => o.value).find(v => v !== scheme.value)!
    fireEvent.change(scheme, { target: { value: other } })
    expect(useCamStore.getState().appSettings.navPreset).toBe(other)
    goto('Performance')
    fireEvent.change(selectIn('settings2-sim-engine'), { target: { value: 'heightmap' } })
    expect(useCamStore.getState().appSettings.simulationEngine).toBe('heightmap')
    goto('Nesting')
    expect(screen.queryByTestId('settings2-stock-thickness')).not.toBeNull()
  })

  it('Appearance has one theme list, scale 75 to 150 %, with no UI switch', () => {

    useCamStore.setState({ activeModal: 'settings' })
    render(<SettingsWindow />)
    goto('Appearance')
    for (const id of ['dark', 'amber', 'light']) expect(screen.queryByTestId(`settings2-theme-${id}`)).not.toBeNull()
    expect(screen.queryByTestId('settings2-theme-dark')?.getAttribute('aria-pressed')).toBe('true')
    for (const c of ['auto', '0.75', '0.8', '0.9', '1', '1.25', '1.5']) expect(screen.queryByTestId(`settings2-scale-${c}`)).not.toBeNull()
    fireEvent.click(screen.getByTestId('settings2-theme-amber'))
    expect(localStorage.getItem('liencam.ui2.theme')).toBe('amber')
    expect(screen.getByTestId('settings2-theme-amber').getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByTestId('settings2-scale-0.75'))
    expect(localStorage.getItem('liencam.ui2.scale')).toBe('0.75')
    expect(screen.queryByTestId('settings2-new-ui')).toBeNull()
  })
})

describe('WO-3304 Home menu and start page', () => {
  it('Home offers New, Open, Import, Export and Recent', () => {
    render(<HomeMenu />)
    fireEvent.click(open('ui2-home'))
    const menu = open('ui2-home-list')
    for (const id of ['new', 'open', 'import', 'export', 'recent', 'start'])
      expect(within(menu).queryByTestId(`ui2-home-${id}`)).not.toBeNull()
    fireEvent.click(within(menu).getByTestId('ui2-home-export'))
    expect(screen.queryByTestId('ui2-home-list')).toBeNull()
  })

  it('the start page has new, open, examples and recent, and Home > Start page opens it', () => {
    render(<><HomeMenu /><StartWindow /></>)
    expect(screen.queryByTestId('ui2-start-page')).toBeNull()
    fireEvent.click(open('ui2-home'))
    fireEvent.click(open('ui2-home-start'))
    const page = open('ui2-start-page')
    for (const id of ['new', 'open', 'examples', 'recent']) expect(within(page).queryByTestId(`ui2-start-${id}`)).not.toBeNull()
  })

  it('registers the commands other lanes call and replaces the hosted startup and settings windows', () => {
    const ids = [...(homeRegistration.commands ?? []), ...(settingsRegistration.commands ?? [])].map(c => c.id).sort()
    expect(ids).toEqual(['edit.redo', 'edit.undo', 'home.start', 'settings.open'])
    const replaced = [...(homeRegistration.windows ?? []), ...(settingsRegistration.windows ?? [])].map(w => w.replaces).filter(Boolean).sort()
    expect(replaced).toEqual(['about', 'help', 'project-startup', 'settings'])
    const settingsOpen = settingsRegistration.commands?.find(c => c.id === 'settings.open')
    void settingsOpen?.run({ workspace: 'setup' })
    expect(useCamStore.getState().activeModal).toBe('settings')
  })
})

describe('WO-3304 app bar', () => {
  it('draws file actions, workspace navigation, then the document tab and right-side actions (Owner 11-07)', () => {
    useCamStore.setState({ project: { ...useCamStore.getState().project, name: 'Bracket' } })
    render(<AppBar prefs={prefs()} />)
    expect(open('ui2-doc-name').textContent).toContain('Bracket')
    for (const id of ['ui2-home', 'ui2-save', 'ui2-undo', 'ui2-redo', 'ui2-open-tool-library', 'machine-pill', 'ui2-help-menu', 'ui2-open-settings'])
      open(id)
    // Owner, 2026-11-07 10:08 AM Central: "Parts after tabs so main control tabs do not move as parts get added."
    const ids = [...open('ui2-appbar').querySelectorAll('[data-testid]')].map(el => el.getAttribute('data-testid'))
    const ordered = ['ui2-home-page', 'ui2-home', 'ui2-save', 'ui2-undo', 'ui2-redo', 'ui2-tab-setup', 'ui2-tab-design', 'ui2-tab-toolpath', 'ui2-tab-control', 'ui2-doc-name', 'ui2-new-project', 'ui2-search', 'machine-pill', 'ui2-open-tool-library', 'ui2-open-settings', 'ui2-help-menu']
    for (let i = 1; i < ordered.length; i++) {
      expect(ids.indexOf(ordered[i - 1])).toBeGreaterThanOrEqual(0)
      expect(ids.indexOf(ordered[i])).toBeGreaterThan(ids.indexOf(ordered[i - 1]))
    }
    fireEvent.click(screen.getByTestId('ui2-open-settings'))
    expect(useCamStore.getState().activeModal).toBe('settings')
    fireEvent.click(screen.getByTestId('ui2-open-tool-library'))
    expect(useCamStore.getState().activeModal).toBe('tool-library')
  })

  it('shows the open-progress spinner on the document name', () => {
    render(<AppBar prefs={prefs()} />)
    expect(screen.queryByTestId('ui2-open-progress')).toBeNull()
    act(() => useCamStore.setState({ projectOpen: { phase: 'reading', message: 'Reading the file' } as never }))
    expect(open('ui2-open-progress').textContent).toContain('Reading the file')
  })

  it('Undo and Redo act on the active workspace history, like Ctrl+Z', () => {
    const camUndo = vi.fn()
    useCamStore.setState({ undo: camUndo, canUndo: true, canRedo: false })
    render(<AppBar prefs={prefs()} />)
    fireEvent.click(open('ui2-undo'))
    expect(camUndo).toHaveBeenCalledTimes(1)
    expect((open('ui2-redo') as HTMLButtonElement).getAttribute('aria-disabled')).toBe('true')
    // in the Model workspace the published Model history is the one that moves
    const partUndo = vi.fn()
    act(() => {
      useCamStore.setState({ workspace: 'part' })
      publishPartWorkspaceHistory(Symbol('model'), { undo: partUndo, redo: vi.fn(), canUndo: true, canRedo: false })
    })
    fireEvent.click(screen.getByTestId('ui2-undo'))
    expect(partUndo).toHaveBeenCalledTimes(1)
    expect(camUndo).toHaveBeenCalledTimes(1)
  })

  it('the Help menu opens Help center, Report a problem and About', () => {
    render(<AppBar prefs={prefs()} />)
    fireEvent.click(open('ui2-help-menu'))
    const menu = open('ui2-help-menu-list')
    for (const id of ['center', 'report', 'about']) expect(within(menu).queryByTestId(`ui2-help-${id}`)).not.toBeNull()
    fireEvent.click(within(menu).getByTestId('ui2-help-center'))
    expect(useCamStore.getState().activeModal).toBe('help')
  })
})

describe('WO-3304 console pill', () => {
  it('shows the latest line as its tooltip and opens a small card with the warnings, Report and Troubleshoot', () => {
    act(() => {
      useCamStore.getState().addConsoleEvent({ source: 'app', severity: 'info', message: 'Opened Bracket' })
      useCamStore.getState().addConsoleEvent({ source: 'app', severity: 'error', message: 'Toolpath failed' })
    })
    render(<ConsolePill />)
    const pill = open('ui2-console-pill')
    expect(pill.textContent).toContain('Toolpath failed')
    fireEvent.focus(pill)
    // P2-28: the tooltip is the one line in full, no Ready / Units tail
    expect(open('ui2-console-tip').textContent).toBe('Toolpath failed')
    expect(open('ui2-console-unread').textContent).toBe('1')
    fireEvent.click(pill)
    const card = open('ui2-console-card')
    // the card holds the warning and error only; the whole log is in Troubleshoot
    expect(within(card).queryAllByTestId(/^ui2-console-event-/)).toHaveLength(1)
    expect(within(card).queryByTestId('ui2-console-clear')).toBeNull()
    expect(within(card).queryAllByTestId(/^ui2-console-report-/)).toHaveLength(1)
    fireEvent.click(within(card).getByTestId('ui2-console-troubleshoot'))
    expect(useCamStore.getState().activeModal).toBe('help-errors')
  })

  it('the full log in Troubleshoot filters and clears', () => {
    act(() => {
      useCamStore.getState().addConsoleEvent({ source: 'app', severity: 'info', message: 'Opened Bracket' })
      useCamStore.getState().addConsoleEvent({ source: 'app', severity: 'error', message: 'Toolpath failed' })
    })
    render(<ConsoleLog />)
    const log = open('ui2-console-log')
    expect(within(log).queryAllByTestId(/^ui2-console-event-/)).toHaveLength(2)
    fireEvent.click(within(log).getByTestId('ui2-console-filter-error'))
    expect(within(log).queryAllByTestId(/^ui2-console-event-/)).toHaveLength(1)
    fireEvent.click(within(log).getByTestId('ui2-console-clear'))
    expect(useCamStore.getState().consoleEvents).toHaveLength(0)
  })

  it('warns when the renderer is stale', () => {
    act(() => useCamStore.getState().addConsoleEvent({ source: 'build', severity: 'warning', message: 'This window runs an older build.' }))
    render(<ConsolePill />)
    expect(open('ui2-console-pill').getAttribute('data-severity')).toBe('warning')
  })
})

describe('WO-3304 number keys', () => {
  it('switch tabs only when no field has focus', () => {
    // a Start page left open is a dialog, and a dialog takes the number keys; so is the first launch's own
    localStorage.setItem('liencam.ui2.homeAtStart', '0')
    useProjectPicker.getState().close()
    render(<Ui2Shell />)
    const field = document.createElement('input')
    document.body.appendChild(field)
    field.focus()
    fireEvent.keyDown(field, { key: '3' })
    expect(useCamStore.getState().viewer.mode).not.toBe('toolpath')
    field.blur()
    // the user clicks away from the field (B3: a key right after leaving a field still counts as typing)
    fireEvent.pointerDown(document.body)
    fireEvent.keyDown(document.body, { key: '3' })
    expect(useCamStore.getState().viewer.mode).toBe('toolpath')
    field.remove()
  })
})

describe('WO-3304 round 2: document tab, dev-only test controls, Reset page, View section', () => {
  it('a double-click on the tab name renames the project: Enter or leaving saves, Escape keeps the old name', () => {
    useCamStore.getState().updateProjectMeta({ name: 'Bracket' })
    render(<AppBar prefs={prefs()} />)
    const text = () => screen.getByTestId('ui2-doc-name-text')
    const field = () => screen.getByTestId('ui2-doc-name-edit').querySelector('input')!
    expect(screen.queryByTestId('ui2-doc-name-text')).not.toBeNull()
    fireEvent.doubleClick(text())
    expect(document.activeElement).toBe(field())
    fireEvent.change(field(), { target: { value: 'Bracket rev B' } })
    fireEvent.keyDown(field(), { key: 'Enter' })
    expect(useCamStore.getState().project.name).toBe('Bracket rev B')
    expect(text().textContent).toBe('Bracket rev B')
    fireEvent.doubleClick(text())
    fireEvent.change(field(), { target: { value: 'Thrown away' } })
    fireEvent.keyDown(field(), { key: 'Escape' })
    expect(useCamStore.getState().project.name).toBe('Bracket rev B')
    fireEvent.keyDown(text(), { key: 'F2' })
    fireEvent.change(field(), { target: { value: 'Bracket rev C' } })
    fireEvent.blur(field())
    expect(useCamStore.getState().project.name).toBe('Bracket rev C')
  })

  it('the document tab shows no app version (that is in Help > About) and a close button that starts a new project', async () => {
    const fresh = vi.fn()
    useCamStore.setState({ newProject: fresh, requestConfirmChoice: async () => 'alt' as const })
    render(<AppBar prefs={prefs()} />)
    expect(screen.queryByTestId('ui2-doc-version')).toBeNull()
    expect(open('ui2-doc-name').textContent).not.toMatch(/v\d+\.\d+/)
    fireEvent.click(within(open('ui2-doc-name')).getByTestId('ui2-close-project'))
    await vi.waitFor(() => expect(fresh).toHaveBeenCalledTimes(1))
  })

  it('the theme and scale test controls are for development: absent, even in a dev build, unless the address says dev=1', () => {
    vi.stubEnv('DEV', false)
    try {
      const { unmount } = render(<AppBar prefs={prefs()} />)
      for (const id of ['ui2-theme-select', 'ui2-scale-select']) expect(screen.queryByTestId(id)).toBeNull()
      unmount()
      window.history.replaceState(null, '', '/?newui=1&dev=1')
      render(<AppBar prefs={prefs()} />)
      for (const id of ['ui2-theme-select', 'ui2-scale-select']) open(id)
    } finally { vi.unstubAllEnvs() }
  })

  it('Reset page puts only the current page back to its defaults', () => {
    useCamStore.setState({ activeModal: 'settings' })
    render(<SettingsWindow />)
    fireEvent.change(selectIn('settings2-display-units'), { target: { value: 'inch' } })
    goto('Navigation')
    const scheme = selectIn('settings2-mouse-scheme') as HTMLSelectElement
    const other = Array.from(scheme.options).map(o => o.value).find(v => v !== scheme.value)!
    fireEvent.change(scheme, { target: { value: other } })
    goto('General')
    fireEvent.click(resetButton())
    expect(useCamStore.getState().appSettings.displayUnits).toBe('mm')
    expect(useCamStore.getState().appSettings.navPreset).toBe(other)
    goto('Assistant')
    expect(screen.queryByRole('button', { name: 'Reset page' })).toBeNull()
  })

  it('Appearance has a View section: grid, view cube and axis labels, each changing what the viewport draws', () => {
    useCamStore.setState({ activeModal: 'settings' })
    render(<SettingsWindow />)
    goto('Appearance')
    const on = (id: string) => within(open(id)).getByRole('checkbox') as HTMLInputElement
    expect(on('settings2-view-cube').checked).toBe(true)
    fireEvent.click(on('settings2-view-cube'))
    expect(useUiPrefs.getState().showViewCube).toBe(false)
    const grid = useCamStore.getState().viewer.showGrid
    fireEvent.click(on('settings2-view-grid'))
    expect(useCamStore.getState().viewer.showGrid).toBe(!grid)
    const axes = useCamStore.getState().viewer.showAxes
    fireEvent.click(on('settings2-view-axes'))
    expect(useCamStore.getState().viewer.showAxes).toBe(!axes)
    fireEvent.click(resetButton())
    expect(useUiPrefs.getState().showViewCube).toBe(true)
    expect(useCamStore.getState().viewer.showGrid).toBe(grid)
    expect(useCamStore.getState().viewer.showAxes).toBe(axes)
  })
})
