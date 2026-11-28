// WO-3302: the Tool library's registration with the workspace registry (WO-3306). The window takes
// over the hosted Tool library, so with the New UI on this one shows and the shipped modal does not.
// `tools.open` is the command the Operation card (WO-3295) and the app bar call.
import { READY, type CommandId, type CommandSpec } from '../../commands'
import { useCamStore } from '../../store'
import type { WorkspaceRegistration } from '../registry'
import { ToolLibraryWindow } from './ToolLibraryWindow'

export const TOOLS_OPEN: CommandId = 'tools.open'

const openToolLibrary: CommandSpec = {
  id: TOOLS_OPEN,
  labelKey: 'ui2-tool-library.wo3302:openCommand',
  helpKey: 'ui2-tool-library.wo3302:openHelp',
  icon: 'tool',
  place: 'global',
  group: 'project',
  kind: 'momentary',
  availability: () => READY,
  run: () => { useCamStore.getState().openModal('tool-library') },
}

export const registration: WorkspaceRegistration = {
  owner: 'tool-library',
  commands: [openToolLibrary],
  windows: [{ id: 'tool-library', Component: ToolLibraryWindow, replaces: 'tool-library' }],
}
