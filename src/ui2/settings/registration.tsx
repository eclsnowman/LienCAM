// WO-3304: the Settings window replaces the hosted Settings modal in the New UI, and the lane
// declares settings.open for the others.
import { HOME_COMMANDS } from '../home/commands'
import type { WorkspaceRegistration } from '../registry'
import { SettingsWindow } from './SettingsWindow'

export const registration: WorkspaceRegistration = {
  owner: 'settings',
  commands: HOME_COMMANDS.filter(c => c.id === 'settings.open'),
  windows: [{ id: 'settings', Component: SettingsWindow, replaces: 'settings' }],
}
