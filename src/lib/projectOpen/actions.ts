import { askBeforeReplacingProject, useCamStore } from '../../store'
import { projectHost, projectThumbnail, rememberProject } from './host'
import { rememberProjectPreview } from './previews'
import { textFor } from '../../i18n'
import { holdProjectInThisTab, openInAnotherTab, projectIdOf, useProjectAccess } from '../project/openGuard'

/** Return the opened identity only on successful replacement. Cancel keeps the picker open. */
export async function openProjectText(text: string, path?: string): Promise<string | undefined> {
  if (!await askBeforeReplacingProject('open')) return
  return loadConfirmedProjectText(text, path)
}

/** WO-3371: in a browser, a project another tab holds says so first. The desktop app asks
 *  in its main process instead (it sees every LienCAM window, not only this browser's). */
async function openHereAnyway(projectId: string | null): Promise<boolean> {
  if (projectHost() || !await openInAnotherTab(projectId)) return true
  const t = textFor('project-open-guard.wo3371')
  return useCamStore.getState().requestConfirm({
    title: t('openTwiceTitle'), body: t('openTwiceTab'), confirmLabel: t('openAnyway'), cancelLabel: t('cancel'),
  })
}

/** WO-3371: the desktop's Reload answer. Reads the file again and replaces the open project
 *  with it, without asking to save: the operator chose the copy on disk. */
export async function reloadProjectFromDisk(path: string): Promise<string | undefined> {
  const host = projectHost()
  if (!host) return undefined
  const file = await host.openProjectFile(path)
  if (!file) return undefined
  const id = await loadConfirmedProjectText(file.text, file.path)
  if (id !== undefined) useProjectAccess.getState().markOpened(id, file.readOnly === true)
  return id
}

/** A-20: a project still saved under the new-project default name opens under its file's name
 *  (the rule WO-2861 gave the example picker), so the tab never says "Untitled Project" for a
 *  named file. Any other text is passed through untouched. */
export function namedAfterFile(text: string, fileName?: string): string {
  const label = fileName?.split(/[\\/]/).pop()?.replace(/\.camproject$/i, '').trim()
  if (!label) return text
  let project: { name?: unknown }
  try { project = JSON.parse(text) } catch { return text }
  if (!project || typeof project !== 'object' || Array.isArray(project)) return text
  const untitled = useCamStore.getInitialState().project.name
  if (typeof project.name === 'string' && project.name.trim() && project.name !== untitled) return text
  return JSON.stringify({ ...project, name: label })
}

async function loadConfirmedProjectText(text: string, path?: string, fileName = path): Promise<string | undefined> {
  const store = useCamStore.getState()
  const before = store.project
  const requestId = store.beginProjectOpen()
  await store.loadProjectFromFile(namedAfterFile(text, fileName), requestId)
  const opened = useCamStore.getState()
  if (opened.project === before) throw new Error('The project could not be opened. See the console for details.')
  // A-20: opening a project brings its own machine; say so when that changed the machine.
  const machine = opened.project.machine
  if (machine?.name && (machine.id !== before.machine?.id || machine.name !== before.machine?.name)) {
    opened.addConsoleEvent({ source: 'project', severity: 'info', message: textFor('project-open-guard.wo3371')('machineSwitched', { name: machine.name }) })
  }
  if (!projectHost()) holdProjectInThisTab(opened.project.id)
  const thumbnail = projectThumbnail(JSON.parse(text).thumbnail)
  rememberProjectPreview(opened.project.id, thumbnail)
  if (path) {
    try { await rememberProject(path, opened.project.name, thumbnail) }
    catch { opened.addConsoleEvent({ source: 'project', severity: 'warning', message: 'Project opened, but its recent entry could not be saved.' }) }
  }
  return opened.project.id
}

export async function browseProject(path?: string): Promise<string | undefined> {
  // WO-2725: Save may overwrite this very path. Finish the decision and write
  // before reading, or reopening would silently restore the pre-save contents.
  if (!await askBeforeReplacingProject('open')) return
  const host = projectHost()
  if (host) {
    const file = await host.openProjectFile(path)
    if (!file) return undefined
    const id = await loadConfirmedProjectText(file.text, file.path)
    if (id !== undefined) useProjectAccess.getState().markOpened(id, file.readOnly === true)
    return id
  }
  return new Promise((resolve, reject) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.camproject'
    input.oncancel = () => resolve(undefined)
    input.onchange = () => {
      const file = input.files?.[0]
      if (!file) { resolve(undefined); return }
      const reader = new FileReader()
      reader.onerror = () => reject(new Error(reader.error?.message ?? 'The project file could not be read.'))
      reader.onabort = () => resolve(undefined)
      reader.onload = () => {
        if (typeof reader.result !== 'string') { reject(new Error('The project file could not be read.')); return }
        const text = reader.result
        void openHereAnyway(projectIdOf(text)).then((open) => {
          if (!open) { resolve(undefined); return }
          return loadConfirmedProjectText(text, undefined, file.name).then(resolve)
        }).catch(reject)
      }
      reader.readAsText(file)
    }
    input.click()
  })
}
