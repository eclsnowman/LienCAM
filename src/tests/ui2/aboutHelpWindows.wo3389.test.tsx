// @vitest-environment jsdom
//
// WO-3389 (design W3-2): About and the Help center are kit windows in the New UI, with the classic
// windows' content and links. Help opens at its start topic, a hotlink picks its topic, search
// narrows the page list; About opens over Help, and Escape (through the one dialog stack) closes
// About first and leaves Help on its topic, then closes Help.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Blob as BufferBlob } from 'node:buffer'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useCamStore } from '../../store'
import { dialogStack } from '../../commands'
import { closeHelp, openHelpTopic } from '../../help/helpOpen'
import { helpIndexEntry } from '../../help/registry'
import { registration } from '../../ui2/home/registration'
import { useAboutWindow } from '../../ui2/home/aboutWindow'
import { ABOUT_COPYRIGHT_LINE, PROJECT_LINKS } from '../support/newUiSurfaces'
import { CamShortcutMap } from '../../components/settings/CamShortcutMap'
import { HelpShortcutMap } from '../../ui2/help/HelpShortcutMap'
import { useUiPrefs } from '../../store/uiPrefs'

const initialShortcutOverrides = useUiPrefs.getState().commandShortcutOverrides

const windows = () => {
  const Help = registration.windows!.find(w => w.id === 'help')!.Component
  const About = registration.windows!.find(w => w.id === 'about')!.Component
  return <><Help /><About /></>
}

afterEach(() => {
  act(() => { closeHelp(); useAboutWindow.getState().hide(); useCamStore.getState().closeModal() })
  cleanup()
  useUiPrefs.setState({ commandShortcutOverrides: initialShortcutOverrides })
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('WO-3389 Help center and About in the New UI', () => {
  it('the Help menu\'s Help center is a kit window with search, the topic list and a topic page', async () => {
    render(windows())
    expect(screen.queryByTestId('help-center')).toBeNull()
    act(() => useCamStore.getState().openModal('help'))
    const help = await screen.findByTestId('help-center')
    expect(help.getAttribute('data-kit')).toBe('Window')
    expect(help.querySelector('.kit-window-nav')).not.toBeNull()
    expect(within(help).getByTestId('help-search')).not.toBeNull()
    expect(within(help).getByTestId('help-topic-content').querySelector('h3')?.textContent).not.toBe('')
    // no old modal chrome on the New UI's Help
    expect(document.querySelector('.modal-backdrop, .help-center-modal')).toBeNull()
  })

  it('a hotlink opens Help at its topic, and search narrows the list to the matches', async () => {
    render(windows())
    act(() => openHelpTopic('keyboard-shortcuts'))
    const help = await screen.findByTestId('help-center')
    const title = helpIndexEntry('keyboard-shortcuts')!.title
    expect(within(help).getByTestId('help-topic-content').querySelector('h3')?.textContent).toBe(title)
    expect(help.querySelector('.kit-window-nav [aria-current="page"]')?.textContent).toBe(title)
    const search = within(help).getByTestId('help-search').querySelector('input')!
    fireEvent.change(search, { target: { value: 'zzz-no-such-topic' } })
    expect(within(help).getByTestId('help-no-results')).not.toBeNull()
    fireEvent.change(search, { target: { value: 'shortcuts' } })
    const rows = [...help.querySelectorAll('.kit-window-nav button')].map(b => b.textContent ?? '')
    expect(rows.length).toBeGreaterThan(0)
    expect(rows).toContain(title)
  })

  it('About opens over Help; Escape closes About, then Help, one at a time', async () => {
    render(windows())
    act(() => openHelpTopic('keyboard-shortcuts'))
    const help = await screen.findByTestId('help-center')
    fireEvent.click(within(help).getByText('About LienCAM'))
    const about = await screen.findByTestId('about-modal')
    expect(about.getAttribute('data-kit')).toBe('Window')
    expect(about.textContent).toContain(ABOUT_COPYRIGHT_LINE)
    expect(about.querySelector(`a[href="${PROJECT_LINKS.project}"]`)).not.toBeNull()
    act(() => { dialogStack.handleEscape() })
    expect(screen.queryByTestId('about-modal')).toBeNull()
    expect(screen.getByTestId('help-topic-content').querySelector('h3')?.textContent).toBe(helpIndexEntry('keyboard-shortcuts')!.title)
    act(() => { dialogStack.handleEscape() })
    expect(screen.queryByTestId('help-center')).toBeNull()
  })

  it('About lists the credits and its three pages', async () => {
    render(windows())
    act(() => useAboutWindow.getState().show())
    const about = await screen.findByTestId('about-modal')
    expect([...about.querySelectorAll('.kit-window-nav button')].map(b => b.textContent)).toEqual(['About', 'Credits', 'Licence texts'])
    fireEvent.click(within(about).getByTestId('about-page-credits'))
    expect(within(about).getAllByTestId('about-credit-row').length).toBeGreaterThan(5)
  })

  it('Help uses a kit button and preserves the printable map bytes and live overrides', async () => {
    vi.useFakeTimers()
    const blobs: Blob[] = []
    const names: string[] = []
    vi.stubGlobal('Blob', BufferBlob)
    vi.stubGlobal('URL', class extends URL {
      static createObjectURL = vi.fn((blob: Blob) => { blobs.push(blob); return 'blob:shortcut-map' })
      static revokeObjectURL = vi.fn()
    })
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download) })
    useUiPrefs.setState({ commandShortcutOverrides: { version: 1, bindings: { 'toolpath.generate': 'Shift+J', 'toolpath.generateAll': null } } })
    const original = render(<CamShortcutMap />)
    fireEvent.click(screen.getByTestId('cam-shortcut-map-download'))
    original.unmount()
    render(<HelpShortcutMap />)
    const download = screen.getByTestId('cam-shortcut-map-download')
    expect(download.getAttribute('data-kit')).toBe('Button')
    expect(document.querySelector('.modal-btn')).toBeNull()
    expect(screen.getByTestId('cam-shortcut-map-row-computeOperationToolpath').textContent).toContain('Shift+J')
    fireEvent.click(download)
    expect(blobs).toHaveLength(2)
    expect(await blobs[1].text()).toBe(await blobs[0].text())
    expect(names[1]).toBe(names[0])
    act(() => useUiPrefs.setState({ commandShortcutOverrides: null }))
    expect(screen.getByTestId('cam-shortcut-map-row-computeOperationToolpath').textContent).toContain(' G')
    vi.runAllTimers()
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2)
  })

  it('About loads the unchanged licence files and retries failed requests with a kit control', async () => {
    const fetchLicence = vi.fn().mockResolvedValue({ ok: false, status: 503 })
    vi.stubGlobal('fetch', fetchLicence)
    render(windows())
    act(() => useAboutWindow.getState().show())
    const about = await screen.findByTestId('about-modal')
    fireEvent.click(within(about).getByTestId('about-page-licences'))
    const retry = await within(about).findByRole('button', { name: 'Retry licence texts' })
    expect(retry.getAttribute('data-kit')).toBe('Button')
    fetchLicence.mockImplementation(async (file: string) => ({ ok: true, text: async () => `Unchanged text from ${file}` }))
    fireEvent.click(retry)
    await within(about).findByText('Unchanged text from /LICENSE')
    expect(about.textContent).toContain('Unchanged text from /THIRD_PARTY_LICENSES.md')
    expect(fetchLicence.mock.calls.map(([file]) => file)).toEqual(['/LICENSE', '/THIRD_PARTY_LICENSES.md', '/LICENSE', '/THIRD_PARTY_LICENSES.md'])
  })
})
