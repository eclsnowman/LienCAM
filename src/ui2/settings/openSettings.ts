// M3 File/Help: open the Settings window at one page. File > Keyboard shortcuts, File > User data and Help > Connect an AI assistant open the page that holds those controls.
import { useCamStore } from '../../store'
import type { SettingsPageId } from './pages'

let pending: SettingsPageId | null = null

/** Opens Settings (the same store flag every opener uses) at `page`, or at General. */
export function openSettings(page?: SettingsPageId): void {
  pending = page ?? null
  useCamStore.getState().openModal('settings')
}

/** The page the window opens at; read once, as the window mounts. */
export function takeSettingsStartPage(): SettingsPageId {
  const page = pending ?? 'general'
  pending = null
  return page
}
