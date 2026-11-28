// P7-4: a long project save shows on the progress card, and Cancel leaves the old file byte-identical.
// Runs the production save IPC handlers and atomic writer (only the native Save dialog is substituted)
// behind the renderer's one save route, and cancels from the card while the bytes are being written.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { runInNewContext } from 'node:vm'
import { expect, it, vi } from 'vitest'
import { cancelLongJob, longJobs, resetLongJobs, subscribeLongJobs, type LongJob } from '../../lib/jobs/longJobs'
import { saveFile } from '../../lib/saveFile'
import { electronMainRequire } from '../support/electronMainRequire'

type Handler = (event: { sender: object }, ...args: unknown[]) => Promise<unknown>

it('a large save shows progress on the job card; Cancel stops it and the old file is unchanged', async () => {
  mkdirSync('.test-scratch', { recursive: true })
  const directory = mkdtempSync(path.resolve('.test-scratch/p7-4-'))
  const main = readFileSync('electron/main.cjs', 'utf8')
  const block = main.slice(main.indexOf('// P7-4: save progress'), main.indexOf("ipcMain.on('liencam:set-job-wake-lock'"))
  const listeners = new Set<(progress: unknown) => void>()
  const sender = { send: (channel: string, progress: unknown) => { if (channel === 'liencam:save-progress') for (const l of listeners) l(progress) } }
  const target = path.join(directory, 'big.camproject')
  const dialog = { showSaveDialog: vi.fn(async () => ({ canceled: false, filePath: target })), showMessageBox: vi.fn() }
  const handlers = new Map<string, Handler>()
  runInNewContext(block, {
    path, app: { getPath: () => directory }, mainWindow: { webContents: sender }, dialog, AbortController,
    writeFileAtomic: electronMainRequire('./userDataFs.cjs').writeFileAtomic,
    projectGuard: () => ({ conflict: async () => null, readOnly: () => false, remember: () => {}, claim: async () => {} }),
    selectedProjectPaths: new Set(), projectPathKey: (p: string) => p, Buffer,
    ipcMain: { handle: (name: string, handler: Handler) => { handlers.set(name, handler) } },
  })
  const host = {
    saveFile: (filename: string, data: string, saveId?: string) => handlers.get('liencam:save-file')!({ sender }, filename, data, saveId),
    onSaveProgress: (listener: (progress: unknown) => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    cancelSave: async (saveId: string) => { await handlers.get('liencam:save-cancel')!({ sender }, saveId) },
  }
  const globals = globalThis as typeof globalThis & { liencamHost?: unknown }
  globals.liencamHost = host
  const old = Buffer.from('{"name":"the old project","geometry":[]}\n', 'utf8')
  writeFileSync(target, old)
  resetLongJobs()
  const seen: LongJob[] = []
  let cancelled: Promise<void> | undefined
  const unsubscribe = subscribeLongJobs(() => {
    const job = longJobs()[0]
    if (!job) return
    seen.push(job)
    // Cancel pressed on the card once part of the file is written
    if (cancelled === undefined && (job.progress ?? 0) > 0) cancelled = cancelLongJob(job.id)
  })
  try {
    const big = JSON.stringify({ name: 'big', geometry: 'x'.repeat(24 * 1024 * 1024) })
    const savedTo = await saveFile('big.camproject', big, 'application/json')
    await cancelled
    expect(savedTo).toBeNull()
    expect(seen[0]).toMatchObject({ label: 'Saving big.camproject', cancellable: true })
    expect(seen.some(job => job.progress !== undefined && job.progress > 0 && job.progress < 1)).toBe(true)
    expect(readFileSync(target).equals(old)).toBe(true)
    expect(readdirSync(directory)).toEqual(['big.camproject'])
    expect(longJobs()).toEqual([])

    // a save left to finish still writes the whole file
    const small = '{"name":"next"}'
    expect(await saveFile('big.camproject', small, 'application/json')).toBe(target)
    expect(readFileSync(target, 'utf8')).toBe(small)
  } finally {
    unsubscribe()
    delete globals.liencamHost
    resetLongJobs()
    if (existsSync(directory)) rmSync(directory, { recursive: true, force: true })
  }
})
