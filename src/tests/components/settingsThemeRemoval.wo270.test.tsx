// @vitest-environment jsdom
// ADR-0040: Appearance is the New UI home for the shipped looks. Classic's
// Theme listbox and separate light-mode checkbox were removed with that UI.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { SettingsWindow } from '../../ui2/settings/SettingsWindow'
import { useCamStore } from '../../store'
import { readTheme, SHELL_THEME_KEY } from '../../ui2/shell/prefs'
import { DEFAULT_UI2_THEME } from '../../theme/tokens'

beforeEach(() => {
  localStorage.clear()
  useCamStore.setState({ activeModal: 'settings' })
})
afterEach(() => { cleanup(); useCamStore.getState().closeModal() })
function appearance() {
  render(<SettingsWindow />)
  fireEvent.click(screen.getByRole('button', { name: 'Appearance' }))
  expect(screen.getByTestId('settings2-page-appearance')).not.toBeNull()
}

describe('Settings appearance after Classic removal', () => {
  it('offers only the three shipped looks, with no viewport theme or selection glow control', () => {
    appearance()
    expect(screen.getAllByTestId(/^settings2-theme-(dark|amber|light)$/).map(e => e.getAttribute('data-testid')))
      .toEqual(['settings2-theme-dark', 'settings2-theme-amber', 'settings2-theme-light'])
    expect(screen.queryByText('Viewport theme')).toBeNull()
    expect(screen.queryByText('Selection glow')).toBeNull()
  })
  it('persists Amber and Light through the real Appearance controls', () => {
    appearance()
    for (const theme of ['amber', 'light', 'dark']) {
      fireEvent.click(screen.getByTestId(`settings2-theme-${theme}`))
      expect(readTheme()).toBe(theme)
      expect(localStorage.getItem(SHELL_THEME_KEY)).toBe(theme)
      expect(screen.getByTestId(`settings2-theme-${theme}`).getAttribute('aria-pressed')).toBe('true')
    }
  })
  it('an unsupported stored look resolves to the default without erasing unrelated preferences', () => {
    localStorage.setItem(SHELL_THEME_KEY, 'high-contrast')
    localStorage.setItem('unrelated-preference', '321')
    expect(readTheme()).toBe(DEFAULT_UI2_THEME)
    appearance()
    expect(screen.getByTestId(`settings2-theme-${DEFAULT_UI2_THEME}`).getAttribute('aria-pressed')).toBe('true')
    expect(localStorage.getItem('unrelated-preference')).toBe('321')
    expect(localStorage.getItem(SHELL_THEME_KEY)).toBe('high-contrast')
  })
  it('keeps the remaining settings reachable on their named pages', () => {
    render(<SettingsWindow />)
    for (const [page, control] of [
      ['General', 'settings2-display-units'], ['Import and projection', 'settings2-projection-preset'],
      ['Navigation', 'settings2-mouse-scheme'], ['Performance', 'settings2-brep-quality'],
    ]) {
      fireEvent.click(screen.getByRole('button', { name: page }))
      expect(screen.getByTestId(control)).not.toBeNull()
    }
    act(() => useCamStore.getState().closeModal())
    expect(screen.queryByTestId('settings2-window')).toBeNull()
  })
})
