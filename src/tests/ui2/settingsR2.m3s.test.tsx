// @vitest-environment jsdom
//
// M3 Settings R2: the Settings window's pages sit in groups (Input, Work, More), Search settings
// finds a setting by its words and opens its page, Shortcuts and Machine and control are pages of
// their own, and Reset page on Machine and control puts back only that page. Written before the
// code: on the R1 window each block fails at an expect below.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useCamStore } from '../../store'
import { useUiPrefs } from '../../store/uiPrefs'
import { SettingsWindow } from '../../ui2/settings/SettingsWindow'

const PAGES = ['General', 'Appearance', 'Navigation', 'Shortcuts', 'Import and projection', 'Nesting', 'Performance', 'Machine and control', 'Assistant', 'User data']
const PAGE_IDS = ['general', 'appearance', 'navigation', 'shortcuts', 'import', 'nesting', 'performance', 'machine', 'assistant', 'userdata']

function nav(): HTMLElement {
  const el = screen.getByTestId('settings2-window').querySelector<HTMLElement>('.kit-window-nav')
  expect(el, 'the page list is drawn').not.toBeNull()
  return el as HTMLElement
}
function goto(page: string): void {
  const button = [...nav().querySelectorAll('button')].find(b => b.textContent === page)
  expect(button, `${page} is in the page list`).toBeDefined()
  fireEvent.click(button as HTMLElement)
}
function search(text: string): void {
  const field = screen.queryByTestId('settings2-search')
  expect(field, 'Search settings is drawn').not.toBeNull()
  fireEvent.change(within(field as HTMLElement).getByRole('textbox'), { target: { value: text } })
}
function openSettings(): void {
  useCamStore.setState({ activeModal: 'settings' })
  render(<SettingsWindow />)
}

/** The words a page shows for its own settings: row labels, toggle labels and section captions,
 *  leaving out the classic panels a page hosts as they are. */
function pageWords(page: HTMLElement): string[] {
  const words = [...page.querySelectorAll('.kit-proprow-label, .kit-toggle-text, .kit-section-caption')]
    .filter(el => el.closest('.ui2-settings-legacy') === null)
    .map(el => (el.querySelector('.kit-proprow-labeltext') ?? el).textContent?.trim() ?? '')
  return [...new Set(words.filter(Boolean))]
}

beforeEach(() => {
  localStorage.clear()
  window.history.replaceState(null, '', '/?newui=1')
  useCamStore.setState({ activeModal: null, workspace: 'cam', consoleEvents: [], projectOpen: null })
})
afterEach(() => cleanup())

describe('M3 Settings R2 page list', () => {
  it('lists ten pages, Shortcuts and Machine and control among them, under the Input, Work and More captions', () => {
    openSettings()
    expect([...nav().querySelectorAll('button')].map(b => b.textContent).slice(0, PAGES.length)).toEqual(PAGES)
    const captions = [...nav().querySelectorAll('.kit-window-nav-group, .kit-window-navgroup')].map(c => c.textContent)
    expect(captions.slice(0, 3)).toEqual(['Input', 'Work', 'More'])
    goto('Shortcuts')
    expect(screen.queryByTestId('settings2-page-shortcuts')).not.toBeNull()
    goto('Machine and control')
    expect(screen.queryByTestId('settings2-listing-colours')).not.toBeNull()
  })

  it('Navigation keeps only the mouse settings; the listing colours left Appearance', () => {
    openSettings()
    goto('Navigation')
    expect(screen.getByTestId('settings2-page-navigation').querySelector('.ui2-settings-legacy')).toBeNull()
    goto('Appearance')
    expect(screen.queryByTestId('settings2-listing-colours')).toBeNull()
  })
})

describe('M3 Settings R2 Search settings', () => {
  it('finds "zoom" on Navigation and opens that page', () => {
    openSettings()
    search('zoom')
    const hits = screen.getAllByTestId('settings2-hit-navigation')
    expect(hits[0].textContent).toBe('Invert zoom direction · Navigation')
    fireEvent.click(hits[0])
    expect(screen.queryByTestId('settings2-page-navigation')).not.toBeNull()
    expect((within(screen.getByTestId('settings2-search')).getByRole('textbox') as HTMLInputElement).value).toBe('')
  })

  it('matches every word in any order and any case, and says so when nothing matches', () => {
    openSettings()
    search('UNITS export')
    expect(screen.getAllByTestId(/^settings2-hit-/).map(h => h.textContent)).toEqual(['Export units · General'])
    search('gearbox')
    expect(screen.queryByTestId('settings2-search-none')?.textContent).toBe('No setting matches.')
  })

  it('every page is found by its name, and every setting a page shows is found on that page', () => {
    openSettings()
    let checked = 0
    PAGE_IDS.forEach((id, i) => {
      goto(PAGES[i])
      const words = pageWords(screen.getByTestId(`settings2-page-${id}`))
      checked += words.length
      for (const word of [PAGES[i], ...words]) {
        search(word)
        const pages = screen.queryAllByTestId(/^settings2-hit-/).map(h => h.getAttribute('data-testid'))
        expect(pages, `"${word}" finds ${id}`).toContain(`settings2-hit-${id}`)
        search('')
      }
    })
    expect(checked, 'the pages show their settings').toBeGreaterThan(20)
  })
})

describe('M3 Settings R2 Machine and control', () => {
  it('Reset page puts the listing colours back and leaves the other pages alone', () => {
    useCamStore.getState().setInvertZoom(true)
    openSettings()
    goto('Machine and control')
    const before = useUiPrefs.getInitialState().programListingColours
    fireEvent.click(within(screen.getByTestId('settings2-listing-colours')).getByRole('checkbox'))
    expect(useUiPrefs.getState().programListingColours).toBe(!before)
    fireEvent.click(screen.getByRole('button', { name: 'Reset page' }))
    expect(useUiPrefs.getState().programListingColours).toBe(before)
    expect(useCamStore.getState().appSettings.invertZoom).toBe(true)
    useCamStore.getState().setInvertZoom(false)
  })
})

describe('M3 R3 Settings page icons', () => {
  it('every page in the list shows an icon from the set', () => {
    openSettings()
    const bare = [...nav().querySelectorAll('button')]
      .filter(b => b.querySelector('.kit-icon[data-glyph="true"]') === null)
      .map(b => b.textContent)
    expect(bare).toEqual([])
  })
})
