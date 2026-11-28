// @vitest-environment node
import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// WO-3365: the main-process half of the update experience - release notes for the
// window (O3), progress at least twice a second (O5), the install window from the
// press to the new copy (O7) and the local stand-in feed for the O7 proof (decision b).
// O8 (checksum gate, bridge stop, resume, portable) stays covered by updater.wo2883.

const require = createRequire(import.meta.url)
const { createUpdateRoute, RELEASES_API } = require('../../../../electron/update/updater.cjs')
// Tolerant require: before WO-3365 there is no install window, and these tests must fail at their assertions there.
const installWindow = (() => { try { return require('../../../../electron/update/installWindow.cjs') } catch { return {} } })()
const { showInstallWindow, installWindowScript, powershellArgs, launchArgs, psQuote } = installWindow

// The repository path comes from the product's own release-list address (one source of truth).
const REPO_PATH = /\/repos\/(.+?)\/releases/.exec(RELEASES_API)![1]
const current = '0.37.0-alpha.3.3'
const tag = 'v0.37.0-alpha.3.4'
const version = '0.37.0-alpha.3.4'
const setupName = `LienCAM-${version}-win-x64-setup.exe`
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')

function feed(base: string, files: Record<string, Buffer>, chunks: Buffer[], body = '- Gamepad: jog toggle\n- Faster part editor') {
  const web = `${base}/${REPO_PATH}`
  const all = { ...files, 'SHA256SUMS.txt': Buffer.from(Object.entries(files).map(([n, d]) => `${sha(d)}  ${n}`).join('\n')) }
  const release = {
    tag_name: tag, html_url: `${web}/releases/tag/${tag}`, draft: false, prerelease: true, published_at: '2026-11-03T12:00:00Z', body,
    assets: Object.entries(all).map(([name, data]) => ({ name, size: data.length, browser_download_url: `${web}/releases/download/${tag}/${name}` })),
  }
  const requests: string[] = []
  const fetch = vi.fn(async (url: string) => {
    requests.push(url)
    if (url.endsWith('/releases?per_page=20')) return new Response(JSON.stringify([release]))
    if (url.includes('/releases/tags/')) return new Response(JSON.stringify(release))
    const name = url.split('/').pop()!
    if (name === setupName) {
      let i = 0
      return new Response(new ReadableStream({ pull(controller) { if (i < chunks.length) controller.enqueue(new Uint8Array(chunks[i++])); else controller.close() } }))
    }
    if (name in all) return new Response(new Uint8Array(all[name as keyof typeof all]))
    return new Response('missing', { status: 404 })
  })
  return { fetch, requests }
}

function startedChild(pid = 4242) {
  const child = Object.assign(new EventEmitter(), { unref: vi.fn(), pid })
  setImmediate(() => child.emit('spawn'))
  return child
}

let dir: string
beforeEach(() => { dir = mkdtempSync(path.join(tmpdir(), 'wo3365-')) })
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

function route(fetch: unknown, overrides: Record<string, unknown> = {}) {
  const calls = {
    spawn: vi.fn(() => startedChild()), quit: vi.fn(), relaunch: vi.fn(),
    shutdown: vi.fn(async () => true), resume: vi.fn(),
    showItemInFolder: vi.fn(), openPath: vi.fn(async () => ''), emitProgress: vi.fn(),
  }
  const r = createUpdateRoute({
    currentVersion: current, platform: 'win32', arch: 'x64', packaged: true,
    updatesDir: path.join(dir, 'updates'), fetch, isJobRunning: () => false, defer: (fn: () => void) => fn(), ...calls, ...overrides,
  })
  return { r, calls }
}

const bytes = Buffer.alloc(3 * 1024 * 1024 + 7, 1)
const github = () => feed('https://github.com', { [setupName]: bytes }, [bytes])

describe('WO-3365 O3: the check carries the release notes for the window', () => {
  it('passes the release body as plain text', async () => {
    const { r } = route(github().fetch)
    expect(await r.check()).toMatchObject({ status: 'available', version, notes: '- Gamepad: jog toggle\n- Faster part editor' })
  })
  it('a release without notes is an empty string, and huge notes are cut', async () => {
    const plain = feed('https://github.com', { [setupName]: bytes }, [bytes], undefined as unknown as string)
    expect((await route(plain.fetch).r.check()).notes).toBe('- Gamepad: jog toggle\n- Faster part editor')
    const none = feed('https://github.com', { [setupName]: bytes }, [bytes], 42 as unknown as string)
    expect((await route(none.fetch).r.check()).notes).toBe('')
    const huge = feed('https://github.com', { [setupName]: bytes }, [bytes], 'x'.repeat(50000))
    expect((await route(huge.fetch).r.check()).notes).toHaveLength(20000)
  })
})

describe('WO-3365 O5: progress reaches the window at least twice a second while bytes arrive', () => {
  it('a slow download (64 KB chunks, 300 ms apart) still reports every 500 ms, starting at zero', async () => {
    const chunk = Buffer.alloc(64 * 1024, 2)
    const chunks = Array.from({ length: 6 }, () => chunk)
    const total = Buffer.concat(chunks)
    let clock = 1_000_000
    const slow = feed('https://github.com', { [setupName]: total }, chunks.map((c) => { return c }))
    // Each chunk read advances the clock 300 ms (the fake stream answers at once; the clock is the network).
    const fetch = vi.fn(async (url: string, init?: unknown) => {
      const response = await slow.fetch(url)
      if (!url.endsWith(setupName)) return response
      const reader = response.body!.getReader()
      return new Response(new ReadableStream({
        async pull(controller) {
          const { done, value } = await reader.read()
          clock += 300
          if (done) controller.close(); else controller.enqueue(value)
        },
      }), init as ResponseInit)
    })
    const { r, calls } = route(fetch, { now: () => clock })
    expect(await r.download(tag)).toMatchObject({ ok: true })
    const received = calls.emitProgress.mock.calls.map(([p]) => p.received)
    expect(received[0]).toBe(0)
    // 6 chunks x 300 ms: an event after every second chunk at least (old cadence: 1 MB, i.e. only the final event).
    expect(received.length).toBeGreaterThanOrEqual(4)
    expect(received.at(-1)).toBe(total.length)
    expect(calls.emitProgress.mock.calls.every(([p]) => p.total === total.length && p.version === version)).toBe(true)
  })
})

describe('WO-3365 decision (b): a local stand-in feed for the install proof', () => {
  it('reads the list, the release and the files from the stand-in, with the same checksum gate', async () => {
    const local = feed('http://127.0.0.1:8765', { [setupName]: bytes }, [bytes])
    const { r } = route(local.fetch, { feed: 'http://127.0.0.1:8765/' })
    expect(await r.check()).toMatchObject({ status: 'available', version, assetName: setupName })
    expect(await r.download(tag)).toMatchObject({ ok: true, sha256: sha(bytes) })
    expect(local.requests.every((url) => url.startsWith('http://127.0.0.1:8765/'))).toBe(true)
  })
  it('without the stand-in it reads GitHub only, and a stand-in release is not trusted', async () => {
    const local = feed('http://127.0.0.1:8765', { [setupName]: bytes }, [bytes])
    const { r } = route(local.fetch)
    expect(await r.check()).toEqual({ status: 'current', version: current })
    expect(local.requests).toEqual([RELEASES_API])
  })
  it('a stand-in that is not an http address is ignored', async () => {
    const { fetch, requests } = github()
    await route(fetch, { feed: 'file:///C:/feed' }).r.check()
    expect(requests).toEqual([RELEASES_API])
  })
})

describe('WO-3365 O7: the install window shows from the press to the new window', () => {
  function windowSpy(log: string[]) {
    const handle = { installerStarted: vi.fn(async (pid: number) => { log.push(`window told installer ${pid}`) }), cancel: vi.fn(() => { log.push('window cancelled') }) }
    const show = vi.fn(async ({ version: v, file }: { version: string; file: string }) => { log.push(`window shown ${v} ${path.basename(file)}`); return handle })
    return { handle, show }
  }

  it('opens before the bridge stops, and is told the installer pid before LienCAM quits', async () => {
    const log: string[] = []
    const { handle, show } = windowSpy(log)
    const { r } = route(github().fetch, {
      showInstallWindow: show,
      shutdown: vi.fn(async () => { log.push('bridge stopped'); return true }),
      spawn: vi.fn(() => { log.push('installer spawned'); return startedChild(777) }),
      quit: vi.fn(() => { log.push('quit') }),
    })
    await r.download(tag)
    expect(await r.install()).toMatchObject({ ok: true, restarting: true })
    expect(log).toEqual([`window shown ${version} ${setupName}`, 'bridge stopped', 'installer spawned', 'window told installer 777', 'quit'])
    expect(handle.cancel).not.toHaveBeenCalled()
  })

  it('a window that cannot open never holds the install (it runs as before)', async () => {
    const { r, calls } = route(github().fetch, { showInstallWindow: vi.fn(async () => { throw new Error('no powershell') }) })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await r.download(tag)
    expect(await r.install()).toMatchObject({ ok: true, restarting: true })
    expect(calls.spawn).toHaveBeenCalledWith(expect.stringContaining(setupName), ['/S', '--updated', '--force-run'], { detached: true, stdio: 'ignore' })
    expect(calls.quit).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })

  it('the installer relaunch resolves the selected test profile without its environment', async () => {
    const profile = path.join(dir, 'test profile')
    const { r, calls } = route(github().fetch, { userDataOverride: profile })
    await r.download(tag)
    expect(await r.install()).toMatchObject({ ok: true, restarting: true })
    const args = (calls.spawn.mock.calls as unknown as [string, string[]][])[0][1]
    expect(args).toContain('--liencam-update-profile=' + Buffer.from(profile).toString('base64url'))
    const { resolveProfile } = require('../../../../electron/update/profile.cjs')
    // The NSIS StartApp macro forwards this one argument, with --updated.
    const forwarded = args.filter(arg => arg === '--updated' || arg.startsWith('--liencam-update-profile='))
    expect(resolveProfile(forwarded, {})).toBe(profile)
    expect(resolveProfile(forwarded, { LIENCAM_USER_DATA_DIR: path.join(dir, 'wrong') })).toBe(profile)
  })

  it('the window closes again when the bridge will not stop or the installer cannot start', async () => {
    const stuck = windowSpy([])
    const one = route(github().fetch, { showInstallWindow: stuck.show, shutdown: vi.fn(async () => false) })
    await one.r.download(tag)
    expect(await one.r.install()).toMatchObject({ ok: false, message: expect.stringContaining('did not close') })
    expect(stuck.handle.cancel).toHaveBeenCalledTimes(1)

    const failed = windowSpy([])
    const spawn = vi.fn(() => {
      const child = Object.assign(new EventEmitter(), { unref: vi.fn() })
      setImmediate(() => child.emit('error', new Error('spawn EACCES')))
      return child
    })
    const two = route(github().fetch, { showInstallWindow: failed.show, spawn })
    await two.r.download(tag)
    expect(await two.r.install()).toMatchObject({ ok: false, message: expect.stringContaining('could not start the installer') })
    expect(failed.handle.cancel).toHaveBeenCalledTimes(1)
    expect(two.calls.resume).toHaveBeenCalledTimes(1)
    expect(two.calls.quit).not.toHaveBeenCalled()
  })

  it('a running program refuses before any window opens', async () => {
    const { show } = windowSpy([])
    const { r } = route(github().fetch, { showInstallWindow: show, isJobRunning: () => true })
    await r.download(tag)
    expect(await r.install()).toMatchObject({ ok: false, message: 'LienCAM does not install an update while a program is running; finish or stop the program, then install.' })
    expect(show).not.toHaveBeenCalled()
  })

  it('the portable copy shows its file and opens no install window', async () => {
    const portableName = `LienCAM-${version}-win-x64-portable.exe`
    const portable = feed('https://github.com', { [portableName]: bytes }, [bytes])
    const { show } = windowSpy([])
    const { r } = route(portable.fetch, { showInstallWindow: show, portableFile: 'C:\\LienCAM.exe' })
    await r.download(tag)
    expect(await r.install()).toMatchObject({ ok: true, restarting: false })
    expect(show).not.toHaveBeenCalled()
  })
})

describe('WO-3365 O7: the install window process', () => {
  it('starts PowerShell in its own console outside the LienCAM job (cmd start), from a script file, waits for ready, then hands over', async () => {
    const file = path.join(dir, 'updates', version, setupName)
    const windowDir = path.join(path.dirname(file), 'install-window')
    const spawn = vi.fn((_cmd: string, _args: string[], opts: { cwd: string }) => {
      expect(opts.cwd).toBe(windowDir)
      return startedChild(99)
    })
    let readyPolls = 0
    const handle = await showInstallWindow({ version, file, spawn, parentPid: 1234, sleep: async () => {
      // Observe the missing-ready wait, then supply the child window's readback.
      expect(existsSync(path.join(windowDir, 'ready'))).toBe(false)
      expect(spawn).toHaveBeenCalledOnce()
      readyPolls++
      writeFileSync(path.join(windowDir, 'ready'), '1')
    } })
    expect(readyPolls).toBe(1)
    expect(handle).not.toBeNull()
    expect(readFileSync(path.join(windowDir, 'ready'), 'utf8')).toBe('1')
    const [cmd, args, opts] = spawn.mock.calls[0] as unknown as [string, string[], Record<string, unknown>]
    // Detached so it is not in the kill-on-close job; `start` so PowerShell gets a console (a detached one exits at once).
    expect(cmd).toBe('cmd.exe')
    expect(args).toEqual(launchArgs())
    expect(args.at(-1)).toMatch(/^start "" \/min powershell\.exe .*-WindowStyle Hidden -Command "& \(\[scriptblock\]::Create\(\[IO\.File\]::ReadAllText\('install-window\.ps1'\)\)\)"$/)
    expect(args.join(' ')).not.toContain(dir)
    expect(opts).toEqual({ cwd: windowDir, detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true })
    const script = readFileSync(path.join(windowDir, 'install-window.ps1'), 'utf8')
    expect(script).toContain(`$Version = '${version}'`)
    expect(script).toContain('$ParentPid = 1234')
    await handle.installerStarted(5150)
    expect(readFileSync(path.join(windowDir, 'installer.pid'), 'utf8')).toBe('5150')
    await handle.cancel()
    expect(existsSync(path.join(windowDir, 'cancel'))).toBe(true)
  })

  it('a window that never says ready is waited for at most the timeout, then the install goes on', async () => {
    const file = path.join(dir, 'updates', version, setupName)
    const handle = await showInstallWindow({ version, file, spawn: vi.fn(() => startedChild()), parentPid: 1, readyTimeoutMs: 300, sleep: async () => {} })
    expect(handle).not.toBeNull()
  })

  it('PowerShell that is missing answers null (no window), never a throw', async () => {
    const file = path.join(dir, 'updates', version, setupName)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const spawn = vi.fn(() => {
      const child = Object.assign(new EventEmitter(), { unref: vi.fn() })
      setImmediate(() => child.emit('error', new Error('spawn ENOENT')))
      return child
    })
    expect(await showInstallWindow({ version, file, spawn, parentPid: 1 })).toBeNull()
    warn.mockRestore()
  })

  it('the script quotes every value and says what survives the restart (O9)', () => {
    expect(psQuote("C:\\it's\\setup.exe")).toBe("'C:\\it''s\\setup.exe'")
    const script = installWindowScript({ dir: "C:\\t\\o'k", version, file: 'C:\\t\\setup.exe', parentPid: 7 })
    expect(script).toContain("$Dir = 'C:\\t\\o''k'")
    expect(script).toContain('$ParentPid = 7')
    expect(script).toContain('toolpaths regenerate (Regen All), and the machine needs Connect, then Home All')
    expect(script).toContain('$timer.Interval = 250')
    const decoded = Buffer.from(powershellArgs(script).at(-1)!, 'base64').toString('utf16le')
    expect(decoded).toBe(script)
  })
})

