// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const memory = new Map<string, string>()
const memoryStorage: Storage = {
  get length() { return memory.size },
  clear: () => memory.clear(),
  getItem: (key) => memory.get(key) ?? null,
  key: (index) => Array.from(memory.keys())[index] ?? null,
  removeItem: (key) => { memory.delete(key) },
  setItem: (key, value) => { memory.set(key, String(value)) },
}
Object.defineProperty(globalThis, 'localStorage', { value: memoryStorage, configurable: true })

const { HelpCenterModal } = await import('../support/newUiSurfaces')
const { HelpMenu: TopToolbar } = await import('../../ui2/home/HelpMenu')
const { useHelpOpen, openHelpTopic } = await import('../../help/helpOpen')
const { BottomConsole } = await import('../../components/panels/BottomConsole')
const { useCamStore } = await import('../../store')

afterEach(cleanup)

beforeEach(() => {
  act(() => {
    useCamStore.setState(s => ({ activeModal: null, workspace: 'cam', viewer: { ...s.viewer, mode: 'setup' }, consoleEvents: [], consoleReadThroughId: 0 }))
    useHelpOpen.setState({ requested: null, overlay: false })
  })
})

describe('Help and troubleshooting', () => {
  it('opens from app chrome, searches current topics, and links the console to error details', async () => {
    render(
      <>
        <TopToolbar />
        <BottomConsole defaultExpanded />
        <HelpCenterModal />
      </>,
    )

    fireEvent.click(screen.getByTestId('ui2-help-menu'))
    fireEvent.click(screen.getByTestId('ui2-help-center'))
    await waitFor(() => expect(screen.getByTestId('help-center')).toBeTruthy())
    // HELP-1 S2: opening Help selects the TOP CONTEXT SUGGESTION and pins the
    // suggested group. In a fresh session (workspace:cam + mode:setup) the
    // most specific match is the first-toolpath walkthrough (mode beats
    // workspace in the ranking).
    expect(screen.getByTestId('help-suggested-first-toolpath')).toBeTruthy()
    expect(screen.getByTestId('help-topic-content').textContent).toMatch(/Your first toolpath/)

    // Search narrows to a small filtered subset (exact counts would break
    // every time the index grows) and clicking a result shows its topic.
    fireEvent.change(screen.getByTestId('help-search').querySelector('input')!, { target: { value: 'voxel' } })
    const hits = screen.getAllByTestId(/^help-topic-/).filter((el) => el.tagName === 'BUTTON')
    expect(hits.length).toBeGreaterThanOrEqual(1)
    expect(hits.length).toBeLessThan(10)
    fireEvent.click(screen.getByTestId('help-topic-stock-simulation'))
    expect(screen.getByTestId('help-topic-content').textContent).toMatch(/Stock simulation/)
    expect(screen.getByTestId('help-center').textContent).toMatch(/not an exhaustive manual/i)

    fireEvent.change(screen.getByTestId('help-search').querySelector('input')!, { target: { value: 'keyboard' } })
    fireEvent.click(screen.getByTestId('help-topic-keyboard-shortcuts'))
    // Topic bodies are code-split per category (HELP-1 S1) - loaded async.
    await waitFor(() => {
      expect(screen.getByTestId('help-topic-content').textContent).toMatch(/Shift\+G/)
    })
    expect(screen.getByTestId('help-topic-content').textContent).toMatch(/Ctrl\+Z/)

    fireEvent.click(screen.getByRole('button', { name: /Close help/i }))
    expect(screen.queryByTestId('help-center')).toBeNull()

    fireEvent.click(screen.getByTestId('console-help'))
    await waitFor(() => {
      expect(screen.getByTestId('help-topic-content').textContent).toMatch(/Where error details live/)
    })
    await waitFor(() => {
      expect(screen.getByTestId('help-topic-content').textContent).toMatch(/Help > Messages/i)
    })
  })

  it('an unread console error elevates the error topics when Help opens normally', async () => {
    render(<HelpCenterModal />)
    act(() => {
      useCamStore.setState({
        consoleEvents: [
          { id: 7, severity: 'error', source: 'test', message: 'boom', at: 1 } as never,
        ],
        consoleReadThroughId: 0,
      })
      useCamStore.getState().openModal('help')
    })
    await waitFor(() => expect(screen.getByTestId('help-center')).toBeTruthy())
    const rows = screen.getAllByTestId(/^help-suggested-/)
    // error:recent outranks the workspace match - error topics pin first.
    expect(rows[0]?.getAttribute('data-testid')).toBe('help-suggested-error-details')
    expect(screen.getByTestId('help-topic-content').textContent).toMatch(/Where error details live/)
  })

  it('zooms an enlarged image in bounded wheel steps without scrolling the page and resets on reopen', async () => {
    render(<HelpCenterModal />)
    act(() => openHelpTopic('first-toolpath'))
    const trigger = await screen.findByRole('button', {
      name: /Enlarge New UI Setup stock card and Toolpath ribbon/i,
    })

    fireEvent.click(trigger)
    const lightbox = screen.getByTestId('help-image-lightbox')
    const image = screen.getByTestId('help-image-lightbox-image')
    expect(image.getAttribute('data-zoom')).toBe('1.00')
    fireEvent.wheel(lightbox, { deltaY: -1 })
    expect(image.getAttribute('data-zoom')).toBe('1.25')

    for (let i = 0; i < 20; i += 1) fireEvent.wheel(lightbox, { deltaY: -1 })
    expect(image.getAttribute('data-zoom')).toBe('3.00')
    for (let i = 0; i < 20; i += 1) fireEvent.wheel(lightbox, { deltaY: 1 })
    expect(image.getAttribute('data-zoom')).toBe('1.00')

    fireEvent.click(screen.getByTestId('help-image-lightbox-close'))
    fireEvent.click(trigger)
    expect(screen.getByTestId('help-image-lightbox-image').getAttribute('data-zoom')).toBe('1.00')
  })

  it('lists categories beside suggestions, filters by search, and resets search on reopen', async () => {
    render(<HelpCenterModal />)
    act(() => useCamStore.getState().openModal('help'))
    await screen.findByTestId('help-suggested-first-toolpath')
    expect(screen.getByTestId('help-topic-keyboard-shortcuts')).toBeTruthy()
    const search = screen.getByTestId('help-search').querySelector('input')!
    fireEvent.change(search, { target: { value: 'voxel' } })
    expect(screen.queryByTestId('help-topic-keyboard-shortcuts')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Close help/i }))
    act(() => useCamStore.getState().openModal('help'))
    expect(screen.getByTestId('help-search').querySelector('input')!.value).toBe('')
    expect(screen.getByTestId('help-topic-keyboard-shortcuts')).toBeTruthy()
  })

  it('maximizes help images and closes only the lightbox through every dismissal path', async () => {
    render(<HelpCenterModal />)
    act(() => openHelpTopic('first-toolpath'))

    const trigger = await screen.findByRole('button', {
      name: /Enlarge New UI Setup stock card and Toolpath ribbon/i,
    })
    const alt = 'New UI Setup stock card and Toolpath ribbon'

    // Pointer activation opens the maximized dialog; the obvious X closes it.
    fireEvent.click(trigger)
    expect(screen.getByRole('dialog', { name: alt })).toBeTruthy()
    expect(screen.getByTestId('help-center').contains(screen.getByTestId('help-image-lightbox'))).toBe(true)
    expect(document.activeElement).toBe(screen.getByTestId('help-image-lightbox-close'))
    fireEvent.click(screen.getByTestId('help-image-lightbox-close'))
    expect(screen.queryByTestId('help-image-lightbox')).toBeNull()
    expect(document.activeElement).toBe(trigger)

    // Clicking the scrim, but not the image content, is a second close path.
    fireEvent.click(trigger)
    fireEvent.click(screen.getByTestId('help-image-lightbox'))
    expect(screen.queryByTestId('help-image-lightbox')).toBeNull()
    expect(document.activeElement).toBe(trigger)

    // The figure is keyboard-activatable. Escape is captured by the top layer,
    // leaves Help open underneath, and returns focus to the opening figure.
    fireEvent.keyDown(trigger, { key: 'Enter' })
    expect(screen.getByTestId('help-image-lightbox')).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByTestId('help-image-lightbox')).toBeNull()
    expect(screen.getByTestId('help-center')).toBeTruthy()
    expect(useCamStore.getState().activeModal).toBe('help')
    expect(document.activeElement).toBe(trigger)

    fireEvent.keyDown(trigger, { key: ' ' })
    expect(screen.getByTestId('help-image-lightbox')).toBeTruthy()
  })
})
