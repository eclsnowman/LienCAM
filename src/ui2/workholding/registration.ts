// M3 (A2): table gear and hold-downs in the New UI: their right-click entries. The tree and the 3D
// view get them through the menus (src/ui2/context-menu).
import type { WorkspaceRegistration } from '../registry/types'
import { WORKHOLDING_COMMANDS } from './workholdingCommands'

export const registration: WorkspaceRegistration = {
  owner: 'workholding',
  objectCommands: WORKHOLDING_COMMANDS,
}
