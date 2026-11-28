import { requestOperationCreate } from '../../ui2/operation-card'
import { act, fireEvent, screen } from '@testing-library/react'
import { textFor } from '../../i18n'
import { useCamStore } from '../../store'
import { enterWorkspace } from '../../ui2/shell/workspaces'
import type { SettingsPageId } from '../../ui2/settings/pages'

export function settingsPage(id: SettingsPageId): void {
  const label = textFor('ui2-settings-home.wo3304')(`page_${id}`)
  const button = [...screen.getByTestId('settings2-window').querySelectorAll<HTMLButtonElement>('.kit-window-nav button')]
    .find(el => el.textContent === label)
  if (!button) throw new Error(`Missing Settings page ${id}`)
  fireEvent.click(button)
}

// Compare canonical values; the New UI localizes decimal separators in number fields.
export function numericSettings(): string[] {
  settingsPage('import')
  const values = [...screen.getByTestId('settings2-window').querySelectorAll<HTMLInputElement>('input')].map(el => /^-?\d+,\d+$/.test(el.value) ? el.value.replace(',', '.') : el.value)
  settingsPage('general')
  return values
}

export function languageLabel(): string | null {
  return screen.getByTestId('settings2-language').querySelector('select')!.getAttribute('aria-label')
}

export function selectLanguage(value: string): void {
  fireEvent.change(screen.getByTestId('settings2-language').querySelector('select')!, { target: { value } })
}

export function showPostPreview(): void {
  act(() => {
    enterWorkspace('toolpath')
    useCamStore.getState().openModal('post-process')
  })
  if (!screen.queryByTestId('post-gcode-preview')) fireEvent.click(screen.getByTestId('post-view-toggle'))
}

export function showOperationFields(): string {
  act(() => { useCamStore.getState().closeModal(); enterWorkspace('toolpath'); requestOperationCreate('drill') })
  // One section opens at a time (#1288): open each in turn and read the card with that section open.
  const card = screen.getByTestId('operation-card')
  let words = card.textContent ?? ''
  for (const button of [...card.querySelectorAll<HTMLButtonElement>('.kit-section-header')]) {
    if (button.getAttribute('aria-expanded') === 'false') act(() => { fireEvent.click(button) })
    words += ` ${card.textContent ?? ''}`
  }
  return words
}
