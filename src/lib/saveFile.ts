import { textFor } from '../i18n'
import { operatorText } from '../i18n/locales/en/console-and-operator-messages'
import { startLongJob, type LongJobHandle } from './jobs/longJobs'
// One way every Save / Export in the app writes a file.
//
// Operator 09-25 at the machine: Export .nc did nothing in the desktop app - no file, no
// dialog, no error. Every download site clicked a blob link and revoked the blob in
// the same tick; the desktop app starts the download later and found it gone. In the
// desktop app the bytes now go to the host, which asks where to save them. In a
// browser the link stays valid long enough for the download to start.

type SaveProgress = { id: string; written: number; total: number }
type SaveHost = {
  saveFile?: (filename: string, data: string | Uint8Array, saveId?: string) => Promise<string | null>
  onSaveProgress?: (listener: (progress: SaveProgress) => void) => () => void
  cancelSave?: (saveId: string) => Promise<void>
}

const jobsText = textFor('ui2-jobs.wo3375')
let nextSaveId = 1

/** P7-4: a desktop save that reports progress shows on the one progress card (only once it has run
 *  about a second), with Cancel. The host stops between chunks and never renames over the target,
 *  so a cancelled save leaves the old file byte-identical and resolves null like a dialog cancel. */
async function hostSaveWithProgress(host: Required<SaveHost>, filename: string, data: string | Uint8Array): Promise<string | null> {
  const saveId = `save-${Date.now()}-${nextSaveId++}`
  let job: LongJobHandle | null = null
  let saving: Promise<string | null> | undefined
  const stop = host.onSaveProgress((progress) => {
    if (progress?.id !== saveId || !(progress.total > 0)) return
    const share = progress.written / progress.total
    // the job starts at the first byte, so the time in the Save dialog never counts
    if (job === null) {
      job = startLongJob({
        label: jobsText('saving', { name: filename }), progress: share,
        cancel: async () => { await host.cancelSave(saveId); await saving?.catch(() => null) },
      })
    } else job.update({ progress: share })
  })
  try {
    saving = host.saveFile(filename, data, saveId)
    return await saving
  } finally {
    stop()
    ;(job as LongJobHandle | null)?.end()
  }
}

const BROWSER_REVOKE_DELAY_MS = 60_000

/** Keep a file component readable while making it safe on Windows. */
export function safeFilenameComponent(name: string, fallback: string): string {
  const clean = Array.from(name, char => char.charCodeAt(0) < 32 ? '-' : char)
    .join('').replace(/[<>:"/\\|?*]/g, '-').trim().replace(/[. ]+$/g, '')
  if (!clean) return fallback
  return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(clean) ? `_${clean}` : clean
}

/** Keep project/body names readable while making each component safe on Windows. */
export function modelExportFilename(projectName: string, format: 'step' | 'stl', bodyName?: string): string {
  const project = safeFilenameComponent(projectName, operatorText('saveFile1'))
  return `${project}${bodyName === undefined ? '' : `-${safeFilenameComponent(bodyName, operatorText('saveFile2'))}`}.${format}`
}

/** Resolves to where the file went ('download' in a browser), or null if the operator cancelled.
 *  The browser path runs synchronously, so a refused download throws to the caller at once. */
export function saveFile(filename: string, contents: string | Blob, mimeType = 'application/octet-stream'): Promise<string | null> {
  const host = (globalThis as typeof globalThis & { liencamHost?: SaveHost }).liencamHost
  const hostSave = host?.saveFile
  if (typeof hostSave === 'function') {
    return (async () => {
      const data = typeof contents === 'string' ? contents : new Uint8Array(await contents.arrayBuffer())
      if (typeof host?.onSaveProgress === 'function' && typeof host.cancelSave === 'function') {
        return hostSaveWithProgress(host as Required<SaveHost>, filename, data)
      }
      return hostSave(filename, data)
    })()
  }
  const blob = typeof contents === 'string' ? new Blob([contents], { type: mimeType }) : contents
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), BROWSER_REVOKE_DELAY_MS)
  return Promise.resolve('download')
}
