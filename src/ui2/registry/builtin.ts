// WO-3306: the shell's own table as the registry's first registration. The ribbon groups are
// ../shell/ribbon.ts (today's actions, unchanged). M3 (B2): the Show card's "In the view" rows are
// the view lane's (src/ui2/view/showRows.tsx), the same in every workspace with the 3D view.
import { SHELL_RIBBON_GROUPS } from '../shell/ribbon'
import { SHELL_OWNER } from './registry'
import type { WorkspaceRegistration } from './types'

export const shellRegistration: WorkspaceRegistration = {
  owner: SHELL_OWNER,
  ribbonGroups: SHELL_RIBBON_GROUPS,
}
