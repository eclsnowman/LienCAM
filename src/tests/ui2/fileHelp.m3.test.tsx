// @vitest-environment jsdom
//
// M3 File/Help: the File menu holds projects, bringing files in, sending work out, the libraries and
// the app; Help holds learning, problems and the app's facts. The kit menu gains band captions and
// submenus. Commands moved off the ribbon run from the menu as one press. docs/ui/RULES.md, "Where
// a command lives".
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { ContextMenu, type ContextMenuItem } from '../../components/kit'
import { submenuItem } from '../../components/kit/surfaces/menuItems'

const browseProject = vi.fn(async () => undefined)
vi.mock('../../lib/projectOpen/actions', async importOriginal => {
  const { typedMock } = await import('../support/typedMock')
  return typedMock<typeof import('../../lib/projectOpen/actions')>({ ...await importOriginal<typeof import('../../lib/projectOpen/actions')>(), browseProject })
})

const { HomeMenu } = await import('../../ui2/home/HomeMenu')
const { HelpMenu } = await import('../../ui2/home/HelpMenu')
const { SettingsWindow } = await import('../../ui2/settings/SettingsWindow')
const { useConsoleCard } = await import('../../ui2/home/consoleCard')
const { bindActions } = await import('../../ui2/post/postHosts')
const { POST_COMMANDS } = await import('../../ui2/post/commands')
const { useCamStore } = await import('../../store')

type Host = { liencamHost?: unknown }

beforeEach(() => {
  act(() => { useCamStore.getState().closeModal(); useConsoleCard.getState().setOpen(false) })
  browseProject.mockClear()
})
afterEach(() => {
  cleanup()
  delete (globalThis as Host).liencamHost
  bindActions(null)
})

const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve() })

function openFile() {
  fireEvent.click(screen.getByTestId('ui2-home'))
  return screen.getByTestId('ui2-home-list')
}

describe('M3 kit menu: captions and submenus', () => {
  const leaf = (id: string, run = vi.fn()): ContextMenuItem => ({ id, label: id, band: 'a', run })

  it('opens a submenu beside its entry; a pick there runs it and closes the whole menu', () => {
    const picked = vi.fn()
    const onClose = vi.fn()
    render(<ContextMenu title="File" untitled at={{ x: 10, y: 10 }} onClose={onClose} testId="menu" items={[
      leaf('one'),
      submenuItem({ id: 'more', label: 'More', band: 'b', caption: 'Things', submenu: [leaf('deep', picked)] }),
    ]} />)
    expect(screen.getByTestId('menu').querySelector('.kit-ctxmenu-caption')?.textContent).toBe('Things')
    const more = screen.getByTestId('kit-ctxmenu-item-more')
    expect(more.getAttribute('aria-haspopup')).toBe('menu')
    expect(screen.queryByTestId('kit-ctxmenu-item-more-submenu')).toBeNull()
    fireEvent.click(more)
    const sub = screen.getByTestId('kit-ctxmenu-item-more-submenu')
    expect(more.getAttribute('aria-expanded')).toBe('true')
    // a press inside the submenu is not a press outside the menu
    fireEvent.pointerDown(within(sub).getByTestId('kit-ctxmenu-item-deep'))
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.click(within(sub).getByTestId('kit-ctxmenu-item-deep'))
    expect(picked).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalled()
  })

  it('the right arrow opens the submenu; Escape or the left arrow closes only the submenu', () => {
    const onClose = vi.fn()
    render(<ContextMenu title="File" untitled at={{ x: 10, y: 10 }} onClose={onClose} items={[
      submenuItem({ id: 'more', label: 'More', band: 'a', submenu: [leaf('deep')] }),
    ]} />)
    const more = screen.getByTestId('kit-ctxmenu-item-more')
    more.focus()
    fireEvent.keyDown(more, { key: 'ArrowRight' })
    const deep = screen.getByTestId('kit-ctxmenu-item-deep')
    fireEvent.keyDown(deep, { key: 'ArrowLeft' })
    expect(screen.queryByTestId('kit-ctxmenu-item-deep')).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.click(more)
    fireEvent.keyDown(screen.getByTestId('kit-ctxmenu-item-deep'), { key: 'Escape' })
    expect(screen.queryByTestId('kit-ctxmenu-item-deep')).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
  })
})

describe('M3 File menu', () => {
  it('Open recent lists the desktop app\'s recent projects, then All recent on the Start page', async () => {
    ;(globalThis as Host).liencamHost = {
      openProjectFile: vi.fn(),
      recentProjects: vi.fn(async () => [
        { path: 'C:/jobs/Bracket.camproject', name: 'Bracket', openedAt: '2026-10-31T10:00:00Z' },
        { path: 'C:/jobs/Gone.camproject', name: 'Gone', openedAt: '2026-10-30T10:00:00Z', missing: true },
      ]),
      rememberProject: vi.fn(),
      removeRecentProject: vi.fn(),
    }
    render(<HomeMenu />)
    const menu = openFile()
    await flush()
    fireEvent.click(within(menu).getByTestId('ui2-home-recent'))
    const sub = screen.getByTestId('ui2-home-recent-submenu')
    expect(within(sub).getAllByRole('menuitem').map(r => r.textContent)).toEqual(['Bracket', 'All recent on the Start page'])
    fireEvent.click(within(sub).getByTestId('ui2-home-recent-0'))
    expect(browseProject).toHaveBeenCalledWith('C:/jobs/Bracket.camproject')
    expect(screen.queryByTestId('ui2-home-list')).toBeNull()
  })

  it('Libraries holds Machines, Tool library, Shop library and the post processor rows', async () => {
    render(<HomeMenu />)
    fireEvent.click(within(openFile()).getByTestId('ui2-home-libraries'))
    const sub = screen.getByTestId('ui2-home-libraries-submenu')
    expect(within(sub).getAllByRole('menuitem').map(r => r.getAttribute('data-testid'))).toEqual(
      ['ui2-home-lib-machines', 'ui2-home-lib-tools', 'ui2-home-lib-shop', 'ui2-home-lib-share-post', 'ui2-home-lib-save-post'])
    fireEvent.click(within(sub).getByTestId('ui2-home-lib-tools'))
    await flush()
    expect(useCamStore.getState().activeModal).toBe('tool-library')
  })

  it('Keyboard shortcuts and User data open Settings at their page', () => {
    render(<><HomeMenu /><SettingsWindow /></>)
    fireEvent.click(within(openFile()).getByTestId('ui2-home-shortcuts'))
    expect(screen.queryByTestId('settings2-page-shortcuts')).not.toBeNull()
    act(() => useCamStore.getState().closeModal())
    // Owner 2026-11-08 C7: name the Settings destination.
    const storage = within(openFile()).getByTestId('ui2-home-storage')
    expect(storage.textContent).toContain('User data')
    fireEvent.click(storage)
    expect(screen.queryByTestId('settings2-page-userdata')).not.toBeNull()
    act(() => useCamStore.getState().closeModal())
    fireEvent.click(within(openFile()).getByTestId('ui2-home-settings'))
    expect(screen.queryByTestId('settings2-page-general')).not.toBeNull()
  })

  it('Export G-code with Post closed opens Post in Toolpath and exports once the view is up: one press', async () => {
    render(<HomeMenu />)
    fireEvent.click(within(openFile()).getByTestId('ui2-home-export-gcode'))
    await flush()
    expect(useCamStore.getState().activeModal).toBe('post-process')
    const exportGcode = vi.fn()
    const actions = { importPost: vi.fn(), sharePost: vi.fn(), savePostAs: vi.fn(), exportGcode, setupSheet: vi.fn(), sendToControl: vi.fn() }
    act(() => bindActions(actions as unknown as Parameters<typeof bindActions>[0]))
    expect(exportGcode).toHaveBeenCalledTimes(1)
    // with the view up, the command runs at once
    const setup = POST_COMMANDS.find(c => c.id === 'post.setupSheet')!
    await act(async () => { await setup.run({ workspace: 'toolpath' }) })
    expect(actions.setupSheet).toHaveBeenCalledTimes(1)
  })
})

describe('M3 Help menu', () => {
  it('offers Help on what you are doing, Help center, the guided tour, Messages, Report a problem, the debug snapshot, the assistant, About', () => {
    render(<HelpMenu />)
    fireEvent.click(screen.getByTestId('ui2-help-menu'))
    const menu = screen.getByTestId('ui2-help-menu-list')
    expect(within(menu).getAllByRole('menuitem').map(r => r.getAttribute('data-testid'))).toEqual(
      ['ui2-help-context', 'ui2-help-whatsthis', 'ui2-help-center', 'ui2-help-tour', 'ui2-help-messages', 'ui2-help-report', 'ui2-help-snapshot', 'ui2-help-assistant', 'ui2-help-about'])
  })

  it('Messages opens Troubleshoot, where the full log is', () => {
    render(<HelpMenu />)
    fireEvent.click(screen.getByTestId('ui2-help-menu'))
    fireEvent.click(within(screen.getByTestId('ui2-help-menu-list')).getByTestId('ui2-help-messages'))
    expect(useCamStore.getState().activeModal).toBe('help-errors')
  })

  it('Connect an AI assistant opens Settings at the Assistant page', () => {
    render(<><HelpMenu /><SettingsWindow /></>)
    fireEvent.click(screen.getByTestId('ui2-help-menu'))
    fireEvent.click(within(screen.getByTestId('ui2-help-menu-list')).getByTestId('ui2-help-assistant'))
    expect(screen.queryByTestId('settings2-page-assistant')).not.toBeNull()
  })
})
