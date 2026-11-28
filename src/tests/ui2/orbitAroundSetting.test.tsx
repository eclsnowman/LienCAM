// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { SettingsWindow } from '../../ui2/settings/SettingsWindow'
import { useCamStore } from '../../store'
import { useUiPrefs } from '../../store/uiPrefs'
import { searchSettings } from '../../ui2/settings/search'
import { resetPage } from '../../ui2/settings/table'
import en from '../../i18n/locales/en/navigation-mapping.wo3368'
import de from '../../i18n/locales/de/navigation-mapping.wo3368'
import es from '../../i18n/locales/es/navigation-mapping.wo3368'
import fr from '../../i18n/locales/fr/navigation-mapping.wo3368'

const original = useCamStore.getState().appSettings
afterEach(() => { cleanup(); useCamStore.setState({ appSettings: original, activeModal: null }) })
it('Navigation offers the three pivots with hover explanations, changes the store, and resets to the old feel', () => {
  useUiPrefs.getState().setLanguage('en')
  useCamStore.setState({ activeModal: 'settings' })
  render(<SettingsWindow />)
  fireEvent.click(screen.getByRole('button', { name: /^Navigation$/ }))
  const options = within(screen.getByRole('radiogroup', { name: 'Orbit around' })).getAllByRole('radio')
  expect(options.map(o => o.textContent)).toEqual(['Last zoom point', 'Mouse pointer', 'Model centre'])
  for (const option of options) {
    fireEvent.focus(option)
    expect(screen.getByRole('tooltip').textContent).toBe([en.lastZoomPointHint, en.mousePointerHint, en.modelCentreHint][options.indexOf(option)])
    fireEvent.blur(option)
  }
  fireEvent.click(screen.getByRole('radio', { name: 'Mouse pointer' }))
  expect(useCamStore.getState().appSettings.orbitAround).toBe('mouse-pointer')
  resetPage('navigation')
  expect(useCamStore.getState().appSettings.orbitAround).toBe('last-zoom-point')
  expect(searchSettings([{ page: 'navigation', label: en.orbitAround }], 'orbit around')).toHaveLength(1)
})
it('every catalog has all three labels and full hover explanations', () => {
  for (const catalog of [en, de, es, fr]) {
    for (const key of ['orbitAround', 'lastZoomPoint', 'mousePointer', 'modelCentre', 'lastZoomPointHint', 'mousePointerHint', 'modelCentreHint'] as const) {
      expect(catalog[key]?.length ?? 0).toBeGreaterThan(5)
      expect(catalog[key]).not.toContain('\n')
    }
  }
})
