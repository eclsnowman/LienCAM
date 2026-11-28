// @vitest-environment jsdom
//
// WO-3304 (B5, first-time-user review findings 3 and 10): the File menu says File, its rows are one
// even list, Open goes straight to the file picker, the start page opens once on the very first
// launch, and the console pill explains its red count and its latest line on hover.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    get length() { return mem.size },
    clear: () => mem.clear(),
    getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
    key: (i: number) => Array.from(mem.keys())[i] ?? null,
    removeItem: (k: string) => { mem.delete(k) },
    setItem: (k: string, v: string) => { mem.set(k, String(v)) },
  } satisfies Storage,
})

const browseProject = vi.fn(async () => undefined)
vi.mock('../../lib/projectOpen/actions', async importOriginal => {
  const { typedMock } = await import('../support/typedMock')
  return typedMock<typeof import('../../lib/projectOpen/actions')>({ ...await importOriginal<typeof import('../../lib/projectOpen/actions')>(), browseProject })
})

const { HomeMenu } = await import('../../ui2/home/HomeMenu')
const { ConsolePill } = await import('../../ui2/home/ConsolePill')
const { TOOLTIP_DELAY_MS } = await import('../../components/kit/surfaces/tooltip')
const { useHomeAtStart, resetHomeAtStartForTest } = await import('../../ui2/home/homeModel')
const { useProjectPicker } = await import('../../lib/projectOpen/picker')
const { useCamStore } = await import('../../store')

function Launch() { useHomeAtStart(); return null }

describe('WO-3304 File menu', () => {
  beforeEach(() => { mem.clear(); browseProject.mockClear() })
  afterEach(() => { cleanup(); vi.useRealTimers() })

  it('is an icon-only folder button named File (tooltip and accessible name), at every width', () => {
    render(<HomeMenu />)
    const button = screen.getByTestId('ui2-home')
    expect(button.textContent).not.toContain('File')
    expect(button.getAttribute('aria-label')).toBe('File')
    expect(button.querySelector('svg')).not.toBeNull()
  })

  it('draws its rows as one list of equal menu items, and Open goes straight to the file picker', () => {
    render(<HomeMenu />)
    fireEvent.click(screen.getByTestId('ui2-home'))
    const menu = screen.getByTestId('ui2-home-list')
    const rows = within(menu).getAllByRole('menuitem')
    // M3 File/Help: Project, Bring in, Send out, Libraries, App
    expect(rows.map(r => r.getAttribute('data-testid'))).toEqual([
      'ui2-home-new', 'ui2-home-open', 'ui2-home-recent', 'ui2-home-start', 'ui2-home-save', 'ui2-home-storage',
      'ui2-home-import', 'ui2-home-import-sketch', 'ui2-home-import-post',
      'ui2-home-export-gcode', 'ui2-home-setup-sheet', 'ui2-home-export-sketch', 'ui2-home-export',
      'ui2-home-libraries',
      'ui2-home-settings', 'ui2-home-shortcuts'])
    expect(new Set(rows.map(r => r.className)).size).toBe(1)
    // one card: icons on every row, a rule between the five bands, and a caption over the first three
    expect(rows.every(r => r.querySelector('.kit-icon') !== null)).toBe(true)
    expect(menu.querySelectorAll('[data-rule]')).toHaveLength(4)
    expect([...menu.querySelectorAll('.kit-ctxmenu-caption')].map(c => c.textContent)).toEqual(['Project', 'Bring in', 'Send out'])
    expect(menu.querySelector('.kit-ctxmenu-title')).toBeNull()
    const shown = vi.spyOn(useProjectPicker.getState(), 'show')
    fireEvent.click(within(menu).getByTestId('ui2-home-open'))
    expect(browseProject).toHaveBeenCalledTimes(1)
    expect(shown).not.toHaveBeenCalled()
    shown.mockRestore()
  })

  it('a second press on the File button closes the menu and does not reopen it', () => {
    render(<HomeMenu />)
    const button = screen.getByTestId('ui2-home')
    fireEvent.click(button)
    expect(screen.queryByTestId('ui2-home-list')).not.toBeNull()
    fireEvent.pointerDown(button)
    fireEvent.click(button)
    expect(screen.queryByTestId('ui2-home-list')).toBeNull()
    fireEvent.pointerDown(button)
    fireEvent.click(button)
    expect(screen.queryByTestId('ui2-home-list')).not.toBeNull()
  })

  // Owner 2026-11-08 / #677: Home opens at startup in automated browsers too.
  it('opens Home once at startup even in an automated browser', () => {
    const shown = vi.spyOn(useProjectPicker.getState(), 'show').mockImplementation(() => {})
    Object.defineProperty(navigator, 'webdriver', { configurable: true, value: true })
    resetHomeAtStartForTest()
    render(<Launch />)
    expect(shown).toHaveBeenCalledExactlyOnceWith('recent')
    cleanup()
    render(<Launch />)
    expect(shown).toHaveBeenCalledTimes(1)
    Reflect.deleteProperty(navigator, 'webdriver')
    shown.mockRestore()
  })

  it('the console pill shows only its latest line on hover', async () => {
    act(() => {
      useCamStore.getState().clearConsoleEvents()
      useCamStore.getState().addConsoleEvent({ source: 'simulation', severity: 'error', message: 'Simulation resolution coarsened to fit the stock' })
      useCamStore.getState().addConsoleEvent({ source: 'simulation', severity: 'error', message: 'Second problem' })
    })
    render(<ConsolePill />)
    vi.useFakeTimers()
    fireEvent.mouseEnter(screen.getByTestId('ui2-console-pill'))
    // Rule 7 repin (#545): every tooltip opens after the one hover delay, TOOLTIP_DELAY_MS (1 s, was 600 ms)
    await act(async () => { await vi.advanceTimersByTimeAsync(TOOLTIP_DELAY_MS + 100) })
    const tip = screen.getByTestId('ui2-console-tip').textContent ?? ''
    // P2-28: the line in full only; the red badge carries the unread count
    expect(tip).toBe('Second problem')
    expect(tip).not.toMatch(/unread|Units/)
  })
})
