import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { runInNewContext } from 'node:vm'
import { expect, it, vi } from 'vitest'
import { electronMainRequire } from '../support/electronMainRequire'

it('refuses project saves to export extensions with an Export hint and no write; .liencam saves', async () => {
  mkdirSync('.test-scratch', { recursive: true })
  const directory = mkdtempSync(path.resolve('.test-scratch/p7-2-'))
  const main = readFileSync('electron/main.cjs', 'utf8')
  const block = main.slice(main.indexOf("ipcMain.handle('liencam:save-file'"), main.indexOf("ipcMain.on('liencam:set-job-wake-lock'"))
  const sender = {}
  const dialog = { showSaveDialog: vi.fn(), showMessageBox: vi.fn(async () => ({ response: 0 })) }
  const writeFileAtomic = vi.fn(electronMainRequire('./userDataFs.cjs').writeFileAtomic)
  let save!: (event: { sender: object }, filename: string, data: string) => Promise<string | null>
  // Run the production IPC handler and atomic writer; only the native dialogs are substituted.
  runInNewContext(block, {
    path, app: { getPath: () => directory }, mainWindow: { webContents: sender },
    dialog, writeFileAtomic,
    ipcMain: { handle: (_name: string, handler: typeof save) => { save = handler } },
  })
  const data = '{"name":"part","geometry":[]}'
  try {
    const existing = path.join(directory, 'part.stl')
    writeFileSync(existing, 'existing exported model')
    // The current project suffix and .liencam both identify project Save.
    for (const [filename, extension] of [['part.camproject', 'stl'], ['part.liencam', 'STEP'], ['part.camproject', 'nc']]) {
      const target = path.join(directory, `part.${extension}`)
      dialog.showSaveDialog.mockResolvedValueOnce({ canceled: false, filePath: target })
      dialog.showMessageBox.mockClear()
      expect.soft(await save({ sender }, filename, data)).toBeNull()
      expect.soft(dialog.showMessageBox).toHaveBeenCalledWith({ webContents: sender }, expect.objectContaining({
        message: expect.stringMatching(/use Export/i),
      }))
      expect.soft(writeFileAtomic).not.toHaveBeenCalled()
      if (target === existing) expect.soft(readFileSync(target, 'utf8')).toBe('existing exported model')
      else expect.soft(existsSync(target)).toBe(false)
    }

    const project = path.join(directory, 'part.liencam')
    dialog.showSaveDialog.mockResolvedValueOnce({ canceled: false, filePath: project })
    expect(await save({ sender }, 'part.camproject', data)).toBe(project)
    expect(readFileSync(project, 'utf8')).toBe(data)

    // Export uses the same IPC handler and must still write its actual output.
    const exported = path.join(directory, 'export.nc')
    dialog.showSaveDialog.mockResolvedValueOnce({ canceled: false, filePath: exported })
    expect(await save({ sender }, 'part.nc', 'G0 X0\n')).toBe(exported)
    expect(readFileSync(exported, 'utf8')).toBe('G0 X0\n')
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
