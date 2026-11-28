// WO-3371: a project open twice, or changed on disk, is caught and said in one line.
//
// The desktop app's main process does the cross-window work (electron/projectGuard.cjs):
// it asks when another LienCAM window holds the project, and when Save would write over
// a file that changed on disk since it was read. This module is the renderer's half:
// - whether the open project was opened read-only (the project tab says so);
// - in a browser, a project already open in another tab (a Web Lock named by the
//   project's id: asking costs no wait, and the lock goes when the tab closes);
// - the desktop's Reload answer, which reopens the file from disk.
import { create } from 'zustand'

/** The project the operator opened read-only (desktop "Open read-only"), by id; null for none.
 *  Keyed by id so New project or another open drops the mark without being told. */
export const useProjectAccess = create<{ readOnlyId: string | null; markOpened: (projectId: string, readOnly: boolean) => void }>((set) => ({
  readOnlyId: null,
  markOpened: (projectId, readOnly) => set({ readOnlyId: readOnly ? projectId : null }),
}))

type LockManagerLike = {
  request: (name: string, options: { ifAvailable: true }, callback: (lock: unknown) => Promise<void> | void) => Promise<unknown>
}

function lockManager(): LockManagerLike | null {
  try {
    const locks = (globalThis.navigator as { locks?: LockManagerLike } | undefined)?.locks
    return locks && typeof locks.request === 'function' ? locks : null
  } catch { return null }
}

let held: { projectId: string; release: () => void } | null = null

const lockName = (projectId: string) => `liencam-project:${projectId}`

/** The id inside a project file's text, or null when it carries none. */
export function projectIdOf(text: string): string | null {
  try {
    const parsed = JSON.parse(text) as { id?: unknown; project?: { id?: unknown } }
    if (typeof parsed?.id === 'string') return parsed.id
    return typeof parsed?.project?.id === 'string' ? parsed.project.id : null
  } catch { return null }
}

/** Whether another browser tab holds this project now. False when this tab holds it, when
 *  the browser has no Web Locks, and for a file without an id. */
export async function openInAnotherTab(projectId: string | null): Promise<boolean> {
  const locks = lockManager()
  if (locks === null || projectId === null || held?.projectId === projectId) return false
  let available = false
  await locks.request(lockName(projectId), { ifAvailable: true }, (lock) => { available = lock !== null })
  return !available
}

/** This tab now holds this project (and lets go of the one it held). */
export function holdProjectInThisTab(projectId: string | null): void {
  if (held?.projectId === projectId) return
  held?.release()
  held = null
  const locks = lockManager()
  if (locks === null || projectId === null) return
  let release = () => {}
  const until = new Promise<void>((resolve) => { release = resolve })
  held = { projectId, release }
  void locks.request(lockName(projectId), { ifAvailable: true }, (lock) => lock === null ? undefined : until).catch(() => undefined)
}

/** Tests: forget the held project. */
export function resetOpenGuardForTest(): void {
  held?.release()
  held = null
  useProjectAccess.setState({ readOnlyId: null })
}

type ReloadHost = { onProjectReload?: (listener: (path: string) => void) => () => void }

/** The desktop's Reload answer (Save found the file changed on disk): call back with the path. */
export function onProjectReload(listener: (path: string) => void): () => void {
  const host = (globalThis as typeof globalThis & { liencamHost?: ReloadHost }).liencamHost
  return typeof host?.onProjectReload === 'function' ? host.onProjectReload(listener) : () => {}
}
