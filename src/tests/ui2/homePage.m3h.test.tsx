// @vitest-environment jsdom
//
// M3 Home: the Home button is back in the app bar, beside File. It opens Home, a one-stop page: New,
// Open and Start here in a row; Recent projects next, so the operator's own work comes first; the
// examples below, which can be turned off. Home opens each time the app starts unless "Show Home at
// startup" is off. File keeps its rows too.
// Owner 2026-11-08 C3: the app bar's Home opens the start page directly.
// It also lists your machines and the run log.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { createElement as h, Fragment } from 'react'
import { useCamStore } from '../../store'
import { useProjectPicker } from '../../lib/projectOpen/picker'
import { useHelpOpen } from '../../help/helpOpen'
import { AppBar } from '../../ui2/shell/AppBar'
import { StartWindow } from '../../ui2/home/StartWindow'
import * as homeModel from '../../ui2/home/homeModel'
import type { ShellPrefs } from '../../ui2/shell/prefs'

// Design redo step 6: the tab home loads at run time, so a tree without it fails at an assertion
/** Loads a module by its path at run time (not at transform time). */
const loadAt = (path: string): Promise<unknown> => import(/* @vite-ignore */ path)
const tabHome = await (loadAt('/src/ui2/home/TabHome.tsx') as Promise<typeof import('../../ui2/home/TabHome')>).catch(() => null)
const tabHomeState = await (loadAt('/src/ui2/home/tabHomeState.ts') as Promise<typeof import('../../ui2/home/tabHomeState')>).catch(() => null)
const TabHome = tabHome?.TabHome ?? (() => null)

const prefs: ShellPrefs = { theme: 'dark', setTheme: () => {}, scaleChoice: 'auto', setScaleChoice: () => {} }

const restart = () => (homeModel as { resetHomeAtStartForTest?: () => void }).resetHomeAtStartForTest?.()
function Launch() { homeModel.useHomeAtStart?.(); return null }

describe('M3 Home', () => {
  beforeEach(() => { localStorage.clear(); act(() => { useProjectPicker.getState().close(); tabHomeState?.useTabHome.getState().hide(); useCamStore.getState().closeModal() }) })
  afterEach(() => { cleanup(); act(() => useProjectPicker.getState().close()) })

  it('the app bar has a Home button just before File, named Home; it opens the start page directly', () => {
    localStorage.setItem('liencam.ui2.homeAtStart', '0')
    render(h(Fragment, null, h(AppBar, { prefs }), h(StartWindow), h(TabHome)))
    const bar = screen.getByTestId('ui2-appbar')
    const ids = [...bar.querySelectorAll('[data-testid]')].map(e => e.getAttribute('data-testid'))
    expect(ids.indexOf('ui2-home-page')).toBeGreaterThan(-1)
    expect(ids.indexOf('ui2-home-page')).toBeLessThan(ids.indexOf('ui2-home'))
    const home = screen.getByTestId('ui2-home-page')
    expect(home.getAttribute('aria-label')).toBe('Home')
    fireEvent.click(home)
    // Owner 2026-11-08 C3: Home goes straight to the start page.
    expect(screen.queryByTestId('ui2-tabhome-window')).toBeNull()
    expect(screen.queryByTestId('ui2-start-page')).not.toBeNull()
    expect(within(screen.getByTestId('ui2-start-window')).getAllByText('Home').length).toBeGreaterThan(0)
  })

  it('Home puts New, Open and Start here first, then Recent, your machines and the run log, then the examples, which can be turned off', () => {
    act(() => useProjectPicker.getState().show('recent'))
    render(h(StartWindow))
    const page = screen.getByTestId('ui2-start-page')
    const order = [...page.querySelectorAll('section[data-testid]')].map(e => e.getAttribute('data-testid'))
    expect(order).toEqual(['ui2-start-new', 'ui2-start-open', 'ui2-start-here', 'ui2-start-recent', 'ui2-start-machines', 'ui2-start-runlog', 'ui2-start-examples'])
    // Start here: Getting started opens Help at the welcome
    expect(within(page).getByTestId('ui2-start-getting-started')).toBeTruthy()
    // the examples: on until turned off, and remembered
    const examples = within(page).getByTestId('ui2-start-examples')
    expect(examples.querySelector('.ui2-start-grid')).not.toBeNull()
    fireEvent.click(within(screen.getByTestId('ui2-start-show-examples')).getByRole('checkbox'))
    expect(examples.querySelector('.ui2-start-grid')).toBeNull()
    expect(localStorage.getItem('liencam.ui2.homeExamples')).toBe('0')
    fireEvent.click(within(page).getByTestId('ui2-start-getting-started'))
    expect(useHelpOpen.getState().requested?.topicId).toBe('welcome-overview')
    expect(screen.queryByTestId('ui2-start-page')).toBeNull()
  })

  it('Home opens each time the app starts, unless Show Home at startup is off', () => {
    const shown = vi.spyOn(useProjectPicker.getState(), 'show').mockImplementation(() => {})
    restart()
    render(h(Launch))
    cleanup()
    restart()
    render(h(Launch))
    // two starts, two opens (the first launch alone opened it before)
    expect(shown).toHaveBeenCalledTimes(2)
    cleanup()
    // a remount in the same run (the New UI switched back on) does not open it again
    render(h(Launch))
    expect(shown).toHaveBeenCalledTimes(2)
    cleanup()
    shown.mockRestore()
    // turned off on Home, it stays closed at the next start
    act(() => useProjectPicker.getState().show('recent'))
    render(h(StartWindow))
    fireEvent.click(within(screen.getByTestId('ui2-start-at-launch')).getByRole('checkbox'))
    expect(localStorage.getItem('liencam.ui2.homeAtStart')).toBe('0')
    cleanup()
    act(() => useProjectPicker.getState().close())
    const again = vi.spyOn(useProjectPicker.getState(), 'show').mockImplementation(() => {})
    restart()
    render(h(Launch))
    expect(again).not.toHaveBeenCalled()
    again.mockRestore()
  })
})
