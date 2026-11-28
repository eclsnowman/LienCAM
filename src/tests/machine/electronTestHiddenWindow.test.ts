import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { describe, expect, it, vi } from 'vitest'
import { electronMainRequire, ELECTRON_MAIN_PATH } from '../support/electronMainRequire'

// Execute the real main-process startup and native-window event callbacks.
// No Electron process, bridge, profile writes or desktop display are used.
function main(hidden?: string, rendererExists = true) {
  const windows: FakeWindow[] = []
  const appEvents = new Map<string, () => void>()
  let ready!: () => Promise<void>
  let focus!: () => void
  class FakeWindow extends EventEmitter {
    static getAllWindows = () => windows
    webContents = { setWindowOpenHandler: vi.fn(), on: vi.fn() }
    show = vi.fn()
    focus = vi.fn()
    maximize = vi.fn()
    restore = vi.fn()
    isMinimized = () => true
    setSize = vi.fn()
    center = vi.fn()
    loadURL = vi.fn(async () => {})
    options: Record<string, unknown>
    constructor(options: Record<string, unknown>) {
      super()
      this.options = options
      windows.push(this)
    }
  }
  const exit = vi.fn()
  const error = vi.fn()
  const initializeBridge = vi.fn(async () => null)
  const protocolHandle = vi.fn()
  const electron = {
    app: {
      getPath: () => '/unused-test-profile', getVersion: () => '0.0.0',
      whenReady: () => ({ then: (callback: typeof ready) => { ready = callback } }),
      on: (event: string, callback: () => void) => { appEvents.set(event, callback) },
      exit,
    },
    BrowserWindow: FakeWindow,
    ipcMain: { handle: vi.fn(), on: vi.fn() },
    protocol: { registerSchemesAsPrivileged: vi.fn(), handle: protocolHandle },
    Menu: { setApplicationMenu: vi.fn() },
    screen: { getPrimaryDisplay: () => ({ workAreaSize: { width: 1920, height: 1080 } }) },
  }
  const context = vm.createContext({
    __dirname: path.dirname(ELECTRON_MAIN_PATH), module: { exports: {} },
    process: { env: hidden === undefined ? {} : { LIENCAM_TEST_HIDDEN_WINDOW: hidden }, argv: [], platform: 'win32' },
    console: { error, warn: vi.fn(), log: vi.fn() },
    URL, Response, Buffer, setTimeout, clearTimeout, initializeBridge,
    require: (id: string) => {
      if (id === 'electron') return electron
      if (id === 'node:fs') return {
        ...electronMainRequire(id),
        existsSync: (file: string) => file === path.resolve('dist/index.html') && rendererExists,
      }
      if (id === './agentChannel.cjs') return { createAgentChannel: () => ({ request: vi.fn() }) }
      if (id === './projectGuard.cjs') return {
        createProjectGuard: () => ({ watchFocusRequests: (callback: () => void) => { focus = callback } }),
      }
      if (id === path.resolve('electron/update/updater.cjs')) return { createUpdateRoute: vi.fn(), registerUpdateIpc: vi.fn() }
      return electronMainRequire(id)
    },
  })
  vm.runInContext(readFileSync(ELECTRON_MAIN_PATH, 'utf8'), context)
  // Stub only the unrelated machine startup; keep the app-ready/window paths real.
  vm.runInContext('initializeMachineBridge = initializeBridge', context)
  return { ready: () => ready(), focus: () => focus(), activate: () => appEvents.get('activate')?.(),
    windows, exit, error, initializeBridge, protocolHandle }
}

const normalOptions = {
  width: 1440, height: 900, minWidth: 1024, minHeight: 700, show: false,
  backgroundColor: '#111827',
  webPreferences: {
    preload: path.resolve('electron/preload.cjs'), contextIsolation: true,
    nodeIntegration: false, sandbox: true, webSecurity: true,
  },
}

describe('Electron test windows stay off the operator desktop', () => {
  it('creates hidden windows and refuses ready-to-show and project focus requests, including activation', async () => {
    const app = main('1')
    await app.ready()
    const first = app.windows[0]
    first.emit('ready-to-show')
    app.focus()
    expect(first.options).toEqual(normalOptions)
    app.windows.length = 0
    app.activate()
    const window = app.windows[0]
    window.emit('ready-to-show')
    app.focus()
    expect(window.options).toEqual(normalOptions)
    for (const created of [first, window]) {
      for (const method of ['show', 'focus', 'maximize', 'restore'] as const) {
        expect(created[method]).not.toHaveBeenCalled()
      }
    }
  })

  it.each([undefined, '0'])('keeps the shipped window options and show/focus behavior with switch %s', async hidden => {
    const app = main(hidden)
    await app.ready()
    const window = app.windows[0]
    expect(window.options).toEqual(normalOptions)
    window.emit('ready-to-show')
    expect(window.setSize).toHaveBeenCalledWith(1440, 900)
    expect(window.center).toHaveBeenCalledOnce()
    expect(window.maximize).toHaveBeenCalledOnce()
    expect(window.show).toHaveBeenCalledOnce()
    app.focus()
    expect(window.restore).toHaveBeenCalledOnce()
    expect(window.show).toHaveBeenCalledTimes(2)
    expect(window.focus).toHaveBeenCalledOnce()
  })

  it('exits with build instructions before creating any window or starting the bridge when the renderer is missing', async () => {
    const app = main('1', false)
    await app.ready()
    expect(app.exit).toHaveBeenCalledWith(1)
    expect(app.error).toHaveBeenCalledWith(expect.stringContaining('run npm run build first'))
    expect(app.windows).toHaveLength(0)
    expect(app.initializeBridge).not.toHaveBeenCalled()
    expect(app.protocolHandle).not.toHaveBeenCalled()
  })

  it('retains the normal build-missing window when the switch is absent', async () => {
    const app = main(undefined, false)
    await app.ready()
    expect(app.exit).not.toHaveBeenCalled()
    expect(app.windows).toHaveLength(1)
    app.windows[0].emit('ready-to-show')
    expect(app.windows[0].show).toHaveBeenCalledOnce()
  })
})
