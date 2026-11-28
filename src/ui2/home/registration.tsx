// WO-3304: what the Home lane adds to the New UI through the workspace registry: its commands, the
// start page (in place of the classic startup picker), Help and About (so the Help menu can open
// About; WO-3389: both are kit windows now), the update offer, and the console pill at the end of every strip.
import { HelpWindow as HelpCenterWindow } from '../help/HelpWindow'
import { AboutWindow as AboutKitWindow } from '../about/AboutWindow'
import { UpdateWindow } from '../../components/update/UpdateWindow'
import { useCamStore } from '../../store'
import { useAboutWindow } from './aboutWindow'
import { HOME_COMMANDS } from './commands'
import { ConsolePill } from './ConsolePill'
import type { WorkspaceRegistration } from '../registry'
import { StartWindow } from './StartWindow'
import { TabHome } from './TabHome'
import { LibraryWindows } from './LibraryWindows'

function HelpWindow() {
  const about = useAboutWindow()
  return <HelpCenterWindow onAbout={about.show} />
}

function AboutWindow() {
  const about = useAboutWindow()
  return <AboutKitWindow open={about.open} onClose={about.hide} />
}

// main's WO-3365 update window (the one offer store, src/lib/update/updateOffer.ts); the Help menu's
// dot and its Update row open it, as the classic title-bar pill does
const emitUpdateNotice: Parameters<typeof UpdateWindow>[0]['emit'] = event =>
  useCamStore.getState().addConsoleEvent(event)
function UpdateOffer() {
  return <UpdateWindow emit={emitUpdateNotice} />
}

export const registration: WorkspaceRegistration = {
  owner: 'home',
  commands: HOME_COMMANDS.filter(c => c.id !== 'settings.open'),
  windows: [
    { id: 'start', Component: StartWindow, replaces: 'project-startup' },
    // Design redo step 6: the home of the tab on screen (the app bar's Home)
    { id: 'tab-home', Component: TabHome },
    // Main Home's Block library, Project templates and Recover autosaves
    { id: 'libraries', Component: LibraryWindows },
    { id: 'help', Component: HelpWindow, replaces: 'help' },
    { id: 'about', Component: AboutWindow, replaces: 'about' },
    { id: 'update-offer', Component: UpdateOffer },
  ],
  stripItems: [{ id: 'console', workspace: 'all', order: 1000, Component: ConsolePill }],
}
