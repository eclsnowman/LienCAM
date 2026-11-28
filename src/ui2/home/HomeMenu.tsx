// WO-3304 (MISFIT-HOMES M19, M20): the File menu (the app bar's first button: a folder icon with the
// tooltip File).
// M3 File/Help: the File menu holds what is not shaping the job: projects, bringing files in, sending
// work out, the libraries and the app. Each row runs a command another lane declares (so the ribbon,
// command search and this menu do the same thing) or today's action. Bands: Project, Bring in, Send
// out, Libraries, App. docs/ui/RULES.md, "Where a command lives", says which rows belong here.
import { useState } from 'react'
import { useText } from '../../i18n'
import { useCamStore } from '../../store'
import { projectHost, type RecentProject } from '../../lib/projectOpen/host'
import { browseProject } from '../../lib/projectOpen/actions'
import type { ContextMenuItem } from '../../components/kit'
import { submenuItem } from '../../components/kit/surfaces/menuItems'
import { openShopLibrary } from '../shop-library/windowState'
import { openSettings } from '../settings/openSettings'
import { exportProject, importGeometry, newProject, openProjectFile, showStartPage } from './homeModel'
import { PopMenu } from './PopMenu'
import { useRunCommandOr } from './registryAccess'

/** How many recent projects the submenu lists; the Start page lists them all. */
const RECENT_ROWS = 8

function openRecent(path: string): void {
  void browseProject(path).catch((error: unknown) => {
    useCamStore.getState().addConsoleEvent({ source: 'project', severity: 'error', message: String(error) })
  })
}

export function HomeMenu() {
  const t = useText('ui2-file-help.m3')
  const home = useText('ui2-settings-home.wo3304')
  const runCommandOr = useRunCommandOr()
  const [recents, setRecents] = useState<readonly RecentProject[]>([])
  /** The desktop app keeps a recent list; read it each time the menu opens. */
  const refreshRecents = () => {
    const host = projectHost()
    if (!host) return
    void host.recentProjects().then(items => setRecents(items), () => setRecents([]))
  }
  const openModal = (id: string) => () => useCamStore.getState().openModal(id)
  return (
    <PopMenu
      testId="ui2-home"
      label={home('home')}
      icon="folder"
      onOpen={refreshRecents}
      items={close => {
        const row = (id: string, icon: string, label: string, band: string, run: () => void, caption?: string): ContextMenuItem => (
          { id, testId: `ui2-home-${id}`, icon, label, band, caption, run: () => { close(); run() } }
        )
        const recentRows: ContextMenuItem[] = [
          ...recents.filter(r => r.missing !== true).slice(0, RECENT_ROWS).map((r, i): ContextMenuItem => (
            { id: `recent-${i}`, testId: `ui2-home-recent-${i}`, icon: 'file-recent', label: r.name, band: 'recent', run: () => { close(); openRecent(r.path) } }
          )),
          { id: 'recent-all', testId: 'ui2-home-recent-all', icon: 'home', label: t('recentAll'), band: 'all', run: () => { close(); showStartPage('recent') } },
        ]
        return [
          row('new', 'file-new', t('newProject'), 'project', () => void newProject(), t('capProject')),
          row('open', 'folder', t('open'), 'project', openProjectFile),
          submenuItem({ id: 'recent', testId: 'ui2-home-recent', icon: 'file-recent', label: t('openRecent'), band: 'project', submenu: recentRows }),
          row('start', 'home', t('startPage'), 'project', () => showStartPage('examples')),
          row('save', 'save', t('save'), 'project', () => void useCamStore.getState().saveProjectToFile()),
          row('storage', 'storage', home('page_userdata'), 'project', () => openSettings('userdata')),
          // Import keeps the Setup lane's `setup.import` when it is registered, else the Browser's own.
          row('import', 'import-part', t('importPart'), 'in', () => runCommandOr('setup.import', importGeometry), t('capBringIn')),
          row('import-sketch', 'dxf', t('importSketch'), 'in', () => runCommandOr('sketch.import', () => {})),
          row('import-post', 'post-import', t('importPost'), 'in', () => runCommandOr('post.importPost', () => {})),
          row('export-gcode', 'file-export', t('exportGcode'), 'out', () => runCommandOr('post.export', () => {}), t('capSendOut')),
          row('setup-sheet', 'setup-sheet', t('setupSheet'), 'out', () => runCommandOr('post.setupSheet', () => {})),
          row('export-sketch', 'file-export', t('exportSketch'), 'out', () => runCommandOr('sketch.export', () => {})),
          row('export', 'file-export', t('exportProject'), 'out', exportProject),
          submenuItem({
            id: 'libraries', testId: 'ui2-home-libraries', icon: 'library', label: t('libraries'), band: 'libraries',
            submenu: [
              row('lib-machines', 'machine', t('machines'), 'libs', () => runCommandOr('machine.open', openModal('machine-config'))),
              row('lib-tools', 'tool', t('toolLibrary'), 'libs', () => runCommandOr('tools.open', openModal('tool-library'))),
              row('lib-shop', 'library', t('shopLibrary'), 'libs', () => openShopLibrary()),
              row('lib-share-post', 'send', t('sharePost'), 'posts', () => runCommandOr('post.sharePost', () => {})),
              row('lib-save-post', 'save', t('savePostAs'), 'posts', () => runCommandOr('post.savePostAs', () => {})),
            ],
          }),
          row('settings', 'settings', t('settings'), 'app', () => openSettings()),
          row('shortcuts', 'keyboard', t('shortcuts'), 'app', () => openSettings('shortcuts')),
        ]
      }}
    />
  )
}
