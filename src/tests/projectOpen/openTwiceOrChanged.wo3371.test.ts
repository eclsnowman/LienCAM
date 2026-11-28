// WO-3371: opening a project another LienCAM window holds, or saving over a project that
// changed on disk since it was opened, is caught and said in one line. The ordinary single
// window asks nothing.
//
// Runs the real handler block of electron/main.cjs (WO-2725's recent-projects block, which
// holds open and save), with real disk I/O and the real electron/projectGuard.cjs. Only the
// Electron window and its dialogs are stand-ins. "Another window" is a second copy of the
// block with another process id, sharing the same user-data folder, as two LienCAM
// processes on one computer do.
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import * as fs from 'node:fs'
import * as promises from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { runInNewContext } from 'node:vm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { electronMainRequire } from '../support/electronMainRequire'

const main = readFileSync('electron/main.cjs', 'utf8')
const block = main.slice(main.indexOf('// WO-2725 desktop recent projects.'), main.indexOf("ipcMain.on('liencam:set-job-wake-lock'"))
const { createProjectGuard } = electronMainRequire('./projectGuard.cjs') as { createProjectGuard: (options: object) => unknown }

type Handler = (...args: unknown[]) => Promise<any>
interface Window {
  call: (name: string, ...args: unknown[]) => Promise<any>
  dialog: { showOpenDialog: ReturnType<typeof vi.fn>; showSaveDialog: ReturnType<typeof vi.fn>; showMessageBox: ReturnType<typeof vi.fn> }
  sent: Array<[string, unknown]>
}

let directory: string
const LIVE = new Set<number>()

/** One LienCAM process: the block run with its own pid, window and dialogs. */
function boot(pid: number): Window {
  LIVE.add(pid)
  const handlers = new Map<string, Handler>()
  const sender = { send: (channel: string, value: unknown) => sent.push([channel, value]) }
  const sent: Array<[string, unknown]> = []
  const dialog = { showOpenDialog: vi.fn(), showSaveDialog: vi.fn(), showMessageBox: vi.fn() }
  runInNewContext(block, {
    writeFileAtomic: electronMainRequire('./userDataFs.cjs').writeFileAtomic,
    app: { getPath: () => directory }, path, process, console, Buffer,
    readFile: promises.readFile, writeFile: promises.writeFile, mkdir: promises.mkdir, rename: promises.rename, statSync: fs.statSync, existsSync,
    createProjectGuard: (options: object) => createProjectGuard({ ...options, pid, alive: (other: number) => LIVE.has(other) }),
    projectCopyPath: (electronMainRequire('./projectGuard.cjs') as { copyPath: unknown }).copyPath,
    mainWindow: { webContents: sender }, dialog,
    ipcMain: { handle: (name: string, handler: Handler) => handlers.set(name, handler) },
  })
  return { call: (name, ...args) => handlers.get(`liencam:${name}`)!({ sender }, ...args), dialog, sent }
}

async function browse(window: Window, file: string) {
  window.dialog.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [file] })
  return window.call('open-project-file')
}
async function save(window: Window, file: string, text: string) {
  window.dialog.showSaveDialog.mockResolvedValueOnce({ canceled: false, filePath: file })
  return window.call('save-file', path.basename(file), text)
}
/** The operator presses this button of the one-line question. */
const answer = (window: Window, label: string) => window.dialog.showMessageBox.mockImplementationOnce(async (_parent: unknown, box: { buttons: string[] }) => ({ response: box.buttons.indexOf(label) }))

let plate: string
beforeEach(() => {
  directory = mkdtempSync(path.join(tmpdir(), 'wo3371-'))
  plate = path.join(directory, 'plate.camproject')
  writeFileSync(plate, '{"id":"p","name":"plate","v":1}')
  LIVE.clear()
})
afterEach(() => { rmSync(directory, { recursive: true, force: true }) })

describe('a project open in another LienCAM window', () => {
  it('says so in one line and offers Switch to it / Open read-only / Open anyway', async () => {
    const first = boot(101)
    expect((await browse(first, plate)).text).toContain('"v":1')
    const second = boot(202)
    answer(second, 'Open anyway')
    const opened = await browse(second, plate)
    expect(second.dialog.showMessageBox).toHaveBeenCalledTimes(1)
    const box = second.dialog.showMessageBox.mock.calls[0][1]
    expect(box.message).toBe('This project is already open in another LienCAM window.')
    expect(box.buttons).toEqual(['Switch to it', 'Open read-only', 'Open anyway', 'Cancel'])
    expect(opened.text).toContain('"v":1')
    expect(opened.readOnly).toBeUndefined()
  })

  it('Switch to it leaves a focus request for the window that holds it and opens nothing here', async () => {
    const first = boot(101)
    await browse(first, plate)
    const second = boot(202)
    answer(second, 'Switch to it')
    expect(await browse(second, plate)).toBeNull()
    expect(readFileSync(path.join(directory, 'focus-101'), 'utf8')).toBe('202')
  })

  it('Open read-only opens it marked read-only, and its Save asks before writing over it', async () => {
    const first = boot(101)
    await browse(first, plate)
    const second = boot(202)
    answer(second, 'Open read-only')
    expect((await browse(second, plate)).readOnly).toBe(true)
    answer(second, 'Cancel')
    expect(await save(second, plate, '{"id":"p","v":2}')).toBeNull()
    expect(second.dialog.showMessageBox.mock.calls[1][1].message).toBe('You opened this project read-only.')
    expect(readFileSync(plate, 'utf8')).toContain('"v":1')
  })

  it('a window that has closed no longer counts', async () => {
    const first = boot(101)
    await browse(first, plate)
    LIVE.delete(101)
    const second = boot(202)
    expect((await browse(second, plate)).text).toContain('"v":1')
    expect(second.dialog.showMessageBox).not.toHaveBeenCalled()
  })
})

describe('saving over a project that changed on disk', () => {
  async function changedUnderMe() {
    const window = boot(101)
    await browse(window, plate)
    writeFileSync(plate, '{"id":"p","name":"plate","v":"other PC"}')
    return window
  }

  it('does not overwrite silently: one line with Save as copy / Overwrite / Reload', async () => {
    const window = await changedUnderMe()
    answer(window, 'Cancel')
    expect(await save(window, plate, '{"id":"p","v":"mine"}')).toBeNull()
    const box = window.dialog.showMessageBox.mock.calls[0][1]
    expect(box.message).toBe('This project changed on disk since you opened it (another PC or window).')
    expect(box.buttons).toEqual(['Save as copy', 'Overwrite', 'Reload', 'Cancel'])
    expect(readFileSync(plate, 'utf8')).toContain('other PC')
  })

  it('Save as copy writes beside it and keeps the other copy', async () => {
    const window = await changedUnderMe()
    answer(window, 'Save as copy')
    const where = await save(window, plate, '{"id":"p","v":"mine"}')
    expect(where).toBe(path.join(directory, 'plate (copy).camproject'))
    expect(readFileSync(where, 'utf8')).toContain('mine')
    expect(readFileSync(plate, 'utf8')).toContain('other PC')
  })

  it('Overwrite writes it, and the next Save asks nothing', async () => {
    const window = await changedUnderMe()
    answer(window, 'Overwrite')
    expect(await save(window, plate, '{"id":"p","v":"mine"}')).toBe(plate)
    expect(readFileSync(plate, 'utf8')).toContain('mine')
    expect(await save(window, plate, '{"id":"p","v":"mine again"}')).toBe(plate)
    expect(window.dialog.showMessageBox).toHaveBeenCalledTimes(1)
  })

  it('Reload writes nothing and asks the page to reopen the file from disk', async () => {
    const window = await changedUnderMe()
    answer(window, 'Reload')
    expect(await save(window, plate, '{"id":"p","v":"mine"}')).toBeNull()
    expect(window.sent).toEqual([['liencam:project-reload', plate]])
    expect(readFileSync(plate, 'utf8')).toContain('other PC')
    await window.call('remember-project', { path: plate, name: 'plate' })
    expect((await window.call('open-project-file', plate)).text).toContain('other PC')
  })
})

describe('the ordinary single window', () => {
  it('opens, saves and saves again with no question', async () => {
    const window = boot(101)
    await browse(window, plate)
    expect(await save(window, plate, '{"id":"p","v":2}')).toBe(plate)
    expect(await save(window, plate, '{"id":"p","v":3}')).toBe(plate)
    const other = path.join(directory, 'other.camproject')
    expect(await save(window, other, '{"id":"q"}')).toBe(other)
    expect(window.dialog.showMessageBox).not.toHaveBeenCalled()
    expect(readFileSync(plate, 'utf8')).toContain('"v":3')
  })
})
