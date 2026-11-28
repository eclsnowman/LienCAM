// WO-3304: what the app bar, the Home menu and the console pill read. Everything is today's store
// state and today's actions, gathered once so the screens draw and never decide.
import { useEffect, useState, useSyncExternalStore } from 'react'
import { textFor } from '../../i18n'
import { GIT_COMMIT } from '../../version'
import { askBeforeReplacingProject, useCamStore } from '../../store'
import { mcpServerHost, type McpServerState } from '../../store/uiPrefs'
import { useUiPrefs } from '../../store/uiPrefs'
import { readRegisteredLocalData, writeRegisteredLocalData } from '../../store/persistedKeys'
import { openExportWindow } from '../../lib/exportCenter'
import { browseProject } from '../../lib/projectOpen/actions'
import { useProjectPicker } from '../../lib/projectOpen/picker'
import { importPartFile, reportImportError } from '../setup/importFile'
import {
  getPartWorkspaceHistory, resolveActiveWorkspaceHistory, subscribePartWorkspaceHistory,
  type WorkspaceHistoryFacade,
} from '../../lib/workspace/activeWorkspaceHistory'

/** The history Undo and Redo mean now: the Model workspace's while it is on screen, else the
 *  project's (the shipped rule). null while the Model workspace has not published one yet. */
export function useActiveHistory(): WorkspaceHistoryFacade | null {
  const undo = useCamStore(s => s.undo)
  const redo = useCamStore(s => s.redo)
  const canUndo = useCamStore(s => s.canUndo)
  const canRedo = useCamStore(s => s.canRedo)
  const workspace = useCamStore(s => s.workspace)
  const part = useSyncExternalStore(subscribePartWorkspaceHistory, getPartWorkspaceHistory, getPartWorkspaceHistory)
  return resolveActiveWorkspaceHistory(workspace, { undo, redo, canUndo, canRedo }, part)
}

/** The MCP server's state as the desktop shell reports it; null in a browser. */
export function useMcpState(): McpServerState | null {
  const [state, setState] = useState<McpServerState | null>(null)
  useEffect(() => {
    const host = mcpServerHost()
    if (host === undefined) return undefined
    let active = true
    void host.getState().then(s => { if (active && s) setState(s) }).catch(() => undefined)
    const off = host.onState(s => setState(s))
    return () => { active = false; off() }
  }, [])
  return state
}

export async function newProject(): Promise<void> {
  if (await askBeforeReplacingProject('new')) useCamStore.getState().newProject()
}

export function openProject(): void {
  if (!useUiPrefs.getState().projectOpenDirectly) { useProjectPicker.getState().show(); return }
  void browseProject().catch((error: unknown) => {
    useCamStore.getState().addConsoleEvent({ source: 'project', severity: 'error', message: String(error) })
  })
}

/** File > Open: straight to the file picker (the start page is its own menu entry). */
export function openProjectFile(): void {
  void browseProject().catch((error: unknown) => {
    useCamStore.getState().addConsoleEvent({ source: 'project', severity: 'error', message: String(error) })
  })
}


/** Whether Home opens when the app starts ("Show Home at startup" on the Home page; on unless turned off). */
export function homeAtStart(): boolean {
  try { return readRegisteredLocalData('ui2HomeAtStart') !== '0' } catch { return true }
}
export function setHomeAtStart(on: boolean): void {
  try { writeRegisteredLocalData('ui2HomeAtStart', on ? '1' : '0') } catch { /* private window: this run only */ }
}


/** Whether Home lists the example projects under Recent (on unless turned off). */
export function homeExamples(): boolean {
  try { return readRegisteredLocalData('ui2HomeExamples') !== '0' } catch { return true }
}
export function setHomeExamples(on: boolean): void {
  try { writeRegisteredLocalData('ui2HomeExamples', on ? '1' : '0') } catch { /* private window: this run only */ }
}

/** Home opens once each time the app starts, unless it is turned off: never over a project that is already opening, and not again when the New UI is switched back on. */
let homeShownThisRun = false
export function useHomeAtStart(): void {
  useEffect(() => {
    if (homeShownThisRun) return
    homeShownThisRun = true
    if (!homeAtStart()) return
    if (useCamStore.getState().projectOpen !== null) return
    showStartPage('recent')
  }, [])
}

/** Tests: a fresh app start. */
export function resetHomeAtStartForTest(): void { homeShownThisRun = false }

export function exportProject(): void { openExportWindow() }

export function showStartPage(section: 'recent' | 'examples' = 'recent'): void {
  useProjectPicker.getState().show(section)
}

/** Import geometry (STL, STEP, DXF, SVG, or a vise or clamp) exactly as Setup's Import button does. */
export function importGeometry(): void {
  const input = document.createElement('input')
  input.type = 'file'
  input.onchange = () => {
    const file = input.files?.[0]
    if (!file) return
    // W1: the same import as Setup's (a part lands in the active setup, or makes Setup A)
    importPartFile(file).catch(reportImportError)
  }
  input.click()
}

type RendererBuildStatus = { state: 'current' | 'stale' | 'missing' | 'unknown'; message: string | null }
type RendererBuildHost = { rendererBuildStatus?: (provenance: { commit: string }) => Promise<RendererBuildStatus> }

/** Asks the desktop shell whether this window runs the build it was started from, and puts a
 *  stale or unknown answer on the console (the console pill then shows it). Once per mount. */
export function useRendererBuildCheck(): void {
  useEffect(() => {
    const host = (globalThis as typeof globalThis & { liencamHost?: RendererBuildHost }).liencamHost
    if (typeof host?.rendererBuildStatus !== 'function') return undefined
    let active = true
    const note = (message: string) => {
      const store = useCamStore.getState()
      if (!store.consoleEvents.some(event => event.source === 'build' && event.message === message)) {
        store.addConsoleEvent({ severity: 'warning', source: 'build', message })
      }
    }
    void host.rendererBuildStatus({ commit: GIT_COMMIT }).then(status => {
      if (active && (status.state === 'stale' || status.state === 'unknown') && status.message) note(status.message)
    }).catch((error: unknown) => {
      if (active) note(textFor('app-shell-settings-menus')('TopToolbar.lienCAMCouldNotVerifyWhetherThisBuildMatchesThe', { detail: error instanceof Error ? error.message : String(error) }))
    })
    return () => { active = false }
  }, [])
}
