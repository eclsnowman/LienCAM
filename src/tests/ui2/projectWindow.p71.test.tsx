// @vitest-environment jsdom
import { EventEmitter } from 'node:events'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { electronMainRequire, ELECTRON_MAIN_PATH } from '../support/electronMainRequire'

const { createUpdateRoute, RELEASES_API } = createRequire(import.meta.url)('../../../electron/update/updater.cjs')

// Keep the real New UI root, lifecycle, store, save packaging and confirm.
// The viewport and unrelated pages do not need to mount in this regression.
vi.mock('../../ui2/shell', async () => {
  const { typedMock } = await import('../support/typedMock')
  return typedMock<typeof import('../../ui2/shell')>({
    Ui2Shell: (await import('../../ui2/confirm/ConfirmModal')).ConfirmModal,
  })
})
const { Ui2Root } = await import('../../ui2/Ui2Root')
const { useCamStore, liveProjectSaveState } = await import('../../store')
const { clearProjectSaveBaseline } = await import('../../store/projectSaveBaseline')
const { createBlankSketch } = await import('../../lib/sketch/blankSketch')
const holder = await import('../../doc/documentHolder')
const { InMemoryDocumentStorage } = await import('../../doc/persist')

// Run the shipped main-process window creation and preload against an IPC
// bus. Only native window/OS operations are replaced; close events and the
// renderer's real beforeunload listener participate in every close attempt.
function desktopWindow() {
  const ipcMain = new EventEmitter()
  const app = Object.assign(new EventEmitter(), { quit: vi.fn() })
  const ipcRenderer = new EventEmitter() as EventEmitter & {
    send: (channel: string, ...args: unknown[]) => void
    invoke: (...args: unknown[]) => Promise<null>
  }
  class Window extends EventEmitter {
    webContents = Object.assign(new EventEmitter(), {
      setWindowOpenHandler: vi.fn(),
      send: (channel: string) => ipcRenderer.emit(channel, {}),
    })
    loadURL = async () => {}
    closed = false
    close() {
      const event = { preventDefault: vi.fn() }
      this.emit('close', event)
      if (event.preventDefault.mock.calls.length) return
      if (!window.dispatchEvent(new Event('beforeunload', { cancelable: true }))) return
      this.closed = true
      this.emit('closed')
    }
  }
  const source = readFileSync(ELECTRON_MAIN_PATH, 'utf8')
  const start = source.indexOf('function createWindow()')
  const end = source.indexOf("ipcMain.handle('liencam:machine-bridge-status'", start)
  const context = vm.createContext({
    BrowserWindow: Window, ipcMain, app, require: electronMainRequire,
    __dirname: path.dirname(ELECTRON_MAIN_PATH), process: { argv: [] },
    console, path, trace: () => {}, testHiddenWindow: true,
    APP_SCHEME: 'liencam', APP_HOST: 'app', releaseJobWakeLock: () => {},
  })
  vm.runInContext(`let mainWindow = null; let jobRunning = false; ${source.slice(start, end)}; createWindow()`, context)
  const native = vm.runInContext('mainWindow', context) as Window
  ipcRenderer.send = (channel, ...args) => { ipcMain.emit(channel, { sender: native.webContents }, ...args) }
  ipcRenderer.invoke = async () => null
  let exposed!: Record<string, unknown>
  vm.runInNewContext(readFileSync('electron/preload.cjs', 'utf8'), {
    require: () => ({ ipcRenderer, contextBridge: { exposeInMainWorld: (_name: string, value: typeof exposed) => { exposed = value } } }),
    process: { platform: 'win32', versions: {} },
  })
  return { native, ipcMain, app, host: exposed }
}

afterEach(() => {
  cleanup()
  useCamStore.getState().resolveConfirm(false)
  holder.disposeDocumentAutosave()
  delete (globalThis as { liencamHost?: unknown }).liencamHost
  vi.restoreAllMocks()
})

it('closes only after Save or Discard permits it, including Quit and update install', async () => {
  useCamStore.getState().newProject()
  const desktop = desktopWindow()
  const saveFile = vi.fn<(...args: unknown[]) => Promise<string | null>>(async () => '/projects/plate.camproject')
  ;(globalThis as { liencamHost?: unknown }).liencamHost = { ...desktop.host, saveFile }
  const root = render(<Ui2Root />)
  act(() => { useCamStore.getState().updateProjectMeta({ name: 'Window plate' }) })
  const project = useCamStore.getState().project
  const ask = async () => {
    act(() => { desktop.native.close() })
    const dialog = await screen.findByTestId('confirm-dialog')
    expect(dialog.textContent).toContain('Save changes to "Window plate"?')
    expect(screen.getByTestId('confirm-dialog-confirm').textContent).toBe('Save')
    expect(screen.getByTestId('confirm-dialog-alt').textContent).toBe('Discard')
    expect(screen.getByTestId('confirm-dialog-cancel').textContent).toBe('Cancel')
    expect(desktop.native.closed).toBe(false)
  }
  const choose = async (choice: 'cancel' | 'confirm' | 'alt') => {
    fireEvent.click(screen.getByTestId(`confirm-dialog-${choice}`))
    await act(async () => { await Promise.resolve() })
  }
  await ask()
  // Repeated native close and a foreign renderer cannot skip the question.
  act(() => {
    desktop.native.close()
    desktop.ipcMain.emit('liencam:project-close-response', { sender: {} }, true)
  })
  expect(desktop.native.closed).toBe(false)
  await choose('cancel')
  expect(useCamStore.getState().project).toBe(project)
  expect(saveFile).not.toHaveBeenCalled()

  // The browser-tab fallback prevents unload too; it has browser-owned labels.
  const unload = new Event('beforeunload', { cancelable: true })
  expect(window.dispatchEvent(unload)).toBe(false)

  saveFile.mockResolvedValueOnce(null)
  await ask()
  await choose('confirm')
  await waitFor(() => expect(saveFile).toHaveBeenCalledTimes(1))
  expect(desktop.native.closed).toBe(false)

  const failure = new Error('disk full')
  saveFile.mockRejectedValueOnce(failure)
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  await ask()
  await choose('confirm')
  await waitFor(() => expect(logged).toHaveBeenCalledWith(failure))
  expect(desktop.native.closed).toBe(false)

  // A save racing an edit must leave the window open.
  let finish!: (filename: string) => void
  saveFile.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  await ask()
  await choose('confirm')
  await waitFor(() => expect(saveFile).toHaveBeenCalledTimes(3))
  act(() => { useCamStore.getState().updateProjectMeta({ notes: 'Changed during save' }) })
  await act(async () => { finish('/projects/plate.camproject') })
  expect(desktop.native.closed).toBe(false)

  await act(async () => { expect(await useCamStore.getState().saveProjectToFile()).toBe('saved') })
  expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true)

  // Model-only edits without a store write still require Save; autosave is
  // not a manual project Save.
  const unregister = holder.registerLiveDocument(() => null, undefined, false)
  holder.startDocumentAutosave({ documentId: 'window-plate', storage: new InMemoryDocumentStorage() })
  act(() => { holder.markDocumentDirty() })
  holder.disposeDocumentAutosave()
  unregister()
  await ask()
  await choose('confirm')
  await waitFor(() => expect(desktop.native.closed).toBe(true))
  expect(JSON.parse(String(saveFile.mock.calls.at(-1)![1])).notes).toBe('Changed during save')
  root.unmount()

  // Mount a new real window with unknown/recovered content. Discard closes
  // without invoking Save or letting beforeunload ask a second time.
  clearProjectSaveBaseline()
  const second = desktopWindow()
  ;(globalThis as { liencamHost?: unknown }).liencamHost = { ...second.host, saveFile }
  render(<Ui2Root />)
  act(() => { second.native.close() })
  await screen.findByTestId('confirm-dialog')
  const saves = saveFile.mock.calls.length
  await choose('alt')
  await waitFor(() => expect(second.native.closed).toBe(true))
  expect(saveFile).toHaveBeenCalledTimes(saves)
  cleanup()

  // A clean fresh project closes directly; a live sketch draft still asks
  // even though it has not yet been baked into the saved project snapshot.
  useCamStore.getState().newProject()
  const third = desktopWindow()
  ;(globalThis as { liencamHost?: unknown }).liencamHost = { ...third.host, saveFile }
  render(<Ui2Root />)
  const sketch = createBlankSketch('draft-layer')
  act(() => { useCamStore.setState({ activeSketch: { ...sketch, entities: [
    { id: 'draft-line', kind: 'line', construction: false, start: { x: 0, y: 0 }, end: { x: 10, y: 0 } },
  ] } }) })
  expect(liveProjectSaveState()).toBe('clean')
  act(() => { third.native.close() })
  await screen.findByTestId('confirm-dialog')
  await choose('cancel')
  act(() => { useCamStore.setState({ activeSketch: null }) })
  act(() => { third.app.emit('before-quit'); third.native.close() })
  await waitFor(() => expect(third.native.closed).toBe(true))
  expect(third.app.quit).toHaveBeenCalledOnce()
  expect(screen.queryByTestId('confirm-dialog')).toBeNull()
  cleanup()

  // Review fix (Architect review 2026-11-25): the update install asks BEFORE it stops the
  // machine bridge or starts the installer. Cancel stops nothing; after Discard
  // the update's quit closes the window without a second question.
  const fourth = desktopWindow()
  ;(globalThis as { liencamHost?: unknown }).liencamHost = { ...fourth.host, saveFile }
  clearProjectSaveBaseline()
  render(<Ui2Root />)
  const main = readFileSync(ELECTRON_MAIN_PATH, 'utf8')
  const hooksStart = main.indexOf('      askToClose:')
  const hooksEnd = main.indexOf('      relaunch: (execPath) => {', hooksStart)
  const log: string[] = []
  const hooks = vm.runInNewContext(`({${main.slice(hooksStart, hooksEnd)}})`, {
    mainWindow: fourth.native, require: electronMainRequire,
    shutdownForUpdate: async () => true,
    app: { quit: () => { log.push('quit'); fourth.native.close() } },
  }) as { askToClose(): Promise<boolean>, quit(): void }
  const setup = Buffer.from('MZ fake LienCAM installer')
  const tag = 'v99.0.0', setupName = 'LienCAM-99.0.0-win-x64-setup.exe'
  const repo = `https://github.com/${/\/repos\/(.+?)\/releases/.exec(RELEASES_API)![1]}`
  const web = `${repo}/releases/download/${tag}`
  const sums = `${createHash('sha256').update(setup).digest('hex')}  ${setupName}
`
  const release = { tag_name: tag, html_url: `${repo}/releases/tag/${tag}`, draft: false, prerelease: true, published_at: '2026-11-25T00:00:00Z',
    assets: [[setupName, setup.length], ['SHA256SUMS.txt', sums.length]].map(([name, size]) => ({ name, size, browser_download_url: `${web}/${name}` })) }
  const updates = mkdtempSync(path.join(tmpdir(), 'p71-'))
  const shutdown = vi.fn(async () => { log.push('bridge stopped'); return true })
  const update = createUpdateRoute({
    currentVersion: '1.0.0', platform: 'win32', arch: 'x64', packaged: true, updatesDir: updates,
    fetch: async (url: string) => url.includes('/releases/tags/') ? new Response(JSON.stringify(release))
      : new Response(new Uint8Array(url.endsWith(setupName) ? setup : Buffer.from(sums))),
    isJobRunning: () => false, defer: (fn: () => void) => fn(), emitProgress: () => {},
    shutdown, resume: vi.fn(), relaunch: vi.fn(),
    spawn: vi.fn(() => { log.push('installer started'); const child = Object.assign(new EventEmitter(), { unref() {}, pid: 1 }); setImmediate(() => child.emit('spawn')); return child }),
    askToClose: hooks.askToClose, quit: hooks.quit,
  })
  try {
    expect(await update.download(tag)).toMatchObject({ ok: true })
    let installing = update.install()
    await screen.findByTestId('confirm-dialog')
    await choose('cancel')
    expect(await installing).toEqual({ ok: false, message: 'Install cancelled; the project is not saved.' })
    expect(log).toEqual([])
    expect(fourth.native.closed).toBe(false)
    installing = update.install()
    await screen.findByTestId('confirm-dialog')
    await choose('alt')
    expect(await installing).toMatchObject({ ok: true, restarting: true })
    await waitFor(() => expect(fourth.native.closed).toBe(true))
    expect(log).toEqual(['bridge stopped', 'installer started', 'quit'])
    expect(screen.queryByTestId('confirm-dialog')).toBeNull()
  } finally { rmSync(updates, { recursive: true, force: true }) }
})
