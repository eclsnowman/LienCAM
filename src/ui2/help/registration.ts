// M3 Help (H1): F1 opens Help at the section for what is in front of the operator (contextHelp.ts).
// H2: Shift+F1 turns on What's this? (whatsThis.tsx).
import { READY } from '../../commands'
import type { WorkspaceRegistration } from '../registry/types'
import { openContextHelp } from './contextHelp'
import { startWhatsThis, stopWhatsThis, useWhatsThis } from './whatsThis'

export const registration: WorkspaceRegistration = {
  owner: 'help',
  commands: [{
    id: 'help.context',
    labelKey: 'ui2-file-help.m3:contextHelp',
    icon: 'help',
    place: 'global',
    group: 'app',
    kind: 'momentary',
    shortcut: 'F1',
    availability: () => READY,
    // the registry is read when the key is pressed: this module is collected while it is built
    run: async () => { openContextHelp((await import('../registry')).workspaceRegistry) },
  }, {
    // H2: pick a control to open its Help section (Shift+F1 again, or Escape, leaves)
    id: 'help.whatsThis',
    labelKey: 'ui2-file-help.m3:whatsThis',
    icon: 'help',
    place: 'global',
    group: 'app',
    kind: 'momentary',
    shortcut: 'Shift+F1',
    availability: () => READY,
    run: () => { if (useWhatsThis.getState().on) stopWhatsThis(); else startWhatsThis() },
  }],
}
