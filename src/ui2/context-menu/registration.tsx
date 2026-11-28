// M3 (B3): the right-click menus' part of the New UI: the menu host (mounted once at the root) and
// the object commands that work today. Other lanes add their own entries through
// `objectCommands` in their registrations.
import type { WorkspaceRegistration } from '../registry/types'
import { ContextMenuHost } from './ContextMenuHost'
import { OBJECT_COMMANDS } from './objectCommands'

export const registration: WorkspaceRegistration = {
  owner: 'context-menu',
  windows: [{ id: 'context-menu', Component: ContextMenuHost }],
  objectCommands: OBJECT_COMMANDS,
}
