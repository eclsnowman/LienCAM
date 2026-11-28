import { liveProjectSaveState, useCamStore } from '../../store'
import { stripSketchAnchors, sketchHasUserContent } from '../../lib/sketch/sketchAnchors'
import type { Sketch } from '../../lib/sketch/types'
import { textFor } from '../../i18n'

interface ProjectWindowHost {
  onProjectCloseRequested: (listener: () => void) => () => void
  respondToProjectClose: (allow: boolean) => void
}

function sketchContent(sketch: Sketch): string {
  const { solveStatus: _status, currentLayerId: _layer, ...content } = stripSketchAnchors(sketch)
  return JSON.stringify(content)
}

// Save bakes this live draft before packaging. Until then it is outside the
// file snapshot, so compare it with the committed sketch as well.
export function hasUnsavedChanges(): boolean {
  if (liveProjectSaveState() !== 'clean') return true
  const { project, activeSketch } = useCamStore.getState()
  if (activeSketch === null) return false
  const stored = project.geometry.find(g => g.id === activeSketch.ownerGeometryId)
    ?.sketches?.find(s => s.id === activeSketch.id)
  return stored === undefined ? sketchHasUserContent(activeSketch)
    : sketchContent(stored) !== sketchContent(activeSketch)
}

async function askBeforeClosingProject(): Promise<boolean> {
  if (!hasUnsavedChanges()) return true
  // Do not replace another pending confirmation and strand its promise.
  if (useCamStore.getState().confirmDialog !== null) return false
  const text = textFor('app-shell-settings-menus')
  const choice = await useCamStore.getState().requestConfirmChoice({
    title: text('TopToolbar.saveChangesTitle', { name: useCamStore.getState().project.name }),
    body: text('TopToolbar.closeChangesBody'),
    confirmLabel: text('TopToolbar.saveChangesSave'),
    altLabel: text('TopToolbar.saveChangesDiscard'),
    cancelLabel: text('TopToolbar.saveChangesCancel'),
  })
  if (choice === 'cancel') return false
  if (choice === 'alt') return true
  try {
    return await useCamStore.getState().saveProjectToFile() === 'saved' && !hasUnsavedChanges()
  } catch (error) {
    console.error(error)
    return false
  }
}

/** Install once for the lifetime of the New UI, including StrictMode cleanup. */
export function installProjectWindow(): () => void {
  const host = (globalThis as { liencamHost?: Partial<ProjectWindowHost> }).liencamHost
  const desktop = typeof host?.onProjectCloseRequested === 'function'
    && typeof host.respondToProjectClose === 'function' ? host as ProjectWindowHost : undefined
  let disposed = false
  let closing = false
  let allowUnload = false
  const onBeforeUnload = (event: BeforeUnloadEvent) => {
    if (allowUnload || !hasUnsavedChanges()) return
    event.preventDefault()
    event.returnValue = ''
  }
  window.addEventListener('beforeunload', onBeforeUnload)
  const unsubscribeClose = desktop?.onProjectCloseRequested(() => {
    if (closing) return
    closing = true
    void askBeforeClosingProject().then(allow => {
      if (disposed) return
      allowUnload = allow
      desktop.respondToProjectClose(allow)
    }).finally(() => { closing = false })
  })
  return () => {
    disposed = true
    unsubscribeClose?.()
    window.removeEventListener('beforeunload', onBeforeUnload)
  }
}
