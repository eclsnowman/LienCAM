// M3 (A1): beds and part links in the New UI: their right-click entries. The tree and the 3D view
// get them through the menus (src/ui2/context-menu).
import type { WorkspaceRegistration } from '../registry/types'
import { BED_COMMANDS } from './bedCommands'
// W1: New bed asks for its machine (the ribbon button's menu)
import { NewBedMenuHost } from './NewBedMenuHost'
// M3 (B10): Move, Hide / Show and Show only this
import { VISIBILITY_COMMANDS } from './visibilityCommands'
// each bed keeps its own machine; the project's machine follows the active setup's bed
import { installBedMachineSync } from './bedMachineSync'

installBedMachineSync()

export const registration: WorkspaceRegistration = {
  owner: 'beds',
  objectCommands: [...BED_COMMANDS, ...VISIBILITY_COMMANDS],
  windows: [{ id: 'new-bed-menu', Component: NewBedMenuHost }],
}
