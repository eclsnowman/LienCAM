// @vitest-environment jsdom
// WO-3365 (design A, the operator's pick 11-03): the update experience through the
// production App with a stand-in liencamHost.update that sends timestamped progress
// events. Only WebGL's Viewport boundary is mocked. On main these fail at their
// assertions: main prints the status-line URL, pops a lower-right box by itself, and
// has no pill or window.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { typedMock } from '../../support/typedMock'



vi.mock('../../../components/viewport/Viewport', () => typedMock<typeof import('../../../components/viewport/Viewport')>({
  Viewport: () => <div data-testid="viewport-stub" />,
}))

const mem = new Map<string, string>()
const storage: Storage = {
  get length() { return mem.size },
  clear: () => mem.clear(),
  getItem: key => mem.get(key) ?? null,
  key: index => [...mem.keys()][index] ?? null,
  removeItem: key => { mem.delete(key) },
  setItem: (key, value) => { mem.set(key, value) },
}
Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true })
const { default: App } = await import('../../../App')
const { useCamStore } = await import('../../../store')
// Globbed, not imported: before WO-3365 there is no offer store, and these tests must fail
// at their assertions there, not at an import.
const offerModule = import.meta.glob<typeof import('../../../lib/update/updateOffer')>('../../../lib/update/updateOffer.ts')
const loadOffer = async () => { const load = Object.values(offerModule)[0]; return load ? await load() : null }

type Progress = { version: string; received: number; total: number | null }
const MB = 1024 * 1024
const total = 192 * MB
const version = '0.37.0-alpha.3.4'
const available = {
  status: 'available' as const, tag: `v${version}`, version, currentVersion: '0.37.0-alpha.3.3', kind: 'installer' as const,
  releaseUrl: `https://example.invalid/releases/tag/v${version}`,
  assetName: `LienCAM-${version}-win-x64-setup.exe`, size: total,
  notes: '## Fixes\n- Gamepad: the jog toggle keeps working\n- Soft-limit trip now heals with Stop/Reset',
}

function stubHost(overrides: Record<string, unknown> = {}) {
  let listener: ((p: Progress) => void) | null = null
  let finish: (value: unknown) => void = () => {}
  const update = {
    check: vi.fn(async () => available),
    download: vi.fn(() => new Promise((resolve) => { finish = resolve })),
    install: vi.fn(async () => ({ ok: true, restarting: true, message: 'Installing; closing now.' })),
    onProgress: vi.fn((l: (p: Progress) => void) => { listener = l; return () => { listener = null } }),
    ...overrides,
  }
  vi.stubGlobal('liencamHost', { update })
  return {
    update,
    /** A progress event at a moment on the renderer clock (the fake timers). */
    progressAt: async (ms: number, received: number) => {
      await act(async () => { vi.setSystemTime(ms) })
      act(() => listener?.({ version, received, total }))
    },
    finishDownload: async (value: unknown = { ok: true, version, kind: 'installer', file: 'C:\\t\\setup.exe', sha256: 'ab' }) => {
      await act(async () => { finish(value) })
    },
  }
}

async function mountApp() {
  render(<App />)
  await act(async () => { await vi.advanceTimersByTimeAsync(3000) })
  await act(async () => {})
}
const pill = () => screen.queryByTestId('ui2-update-dot')
/** Asserts the pill is there, then presses it (on old code this fails at the assertion). */
const pressPill = () => {
  expect(pill(), 'the title-bar update pill').not.toBeNull()
  fireEvent.click(screen.getByTestId('ui2-help-menu'))
  fireEvent.click(screen.getByTestId('ui2-help-update'))
}
const updateWindow = () => screen.queryByTestId('update-window')
const consoleLines = () => useCamStore.getState().consoleEvents.map(e => e.message)

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'Date'] })
  vi.setSystemTime(1_800_000_000_000)
  vi.stubEnv('VITE_DEMO_BUILD', 'false')
  mem.clear()
  const offer = await loadOffer()
  offer?.resetUpdateOfferForTests()
  ;(await import('../../../lib/update/desktopUpdate')).resetDesktopUpdateCheckForTests()
  act(() => { useCamStore.getState().newProject(); useCamStore.setState({ consoleEvents: [] }) })
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.useRealTimers() })

describe('WO-3365 O1/O2: nothing pops up; the title-bar pill is the one surface', () => {
  it('a newer release lights the pill in the header and prints no status-line URL and no floating box', async () => {
    stubHost()
    await mountApp()
    // O2: no status-line URL; O1: nothing floats up by itself.
    expect(consoleLines().filter(m => /is available/.test(m) || /https:\/\//.test(m))).toEqual([])
    expect(screen.queryByTestId('desktop-update-offer')).toBeNull()
    expect(updateWindow()).toBeNull()
    expect(pill()).not.toBeNull()
  })

  it('the browser shows no pill', async () => {
    vi.stubGlobal('liencamHost', undefined)
    await mountApp()
    expect(pill()).toBeNull()
  })
})

describe('WO-3365 O3/O5/O6/O9: one window with notes, real progress and the restart text', () => {
  it('the pill opens one window; progress shows MB, MB/s and time left at least once a second; Install waits for the checksum', async () => {
    const host = stubHost()
    await mountApp()
    pressPill()
    const win = updateWindow()!
    expect(win).not.toBeNull()
    expect(within(win).getByText(`LienCAM ${version} is available`)).toBeTruthy()
    expect(within(win).getByText('you have 0.37.0-alpha.3.3')).toBeTruthy()
    expect(within(win).getByText('Gamepad: the jog toggle keeps working')).toBeTruthy()
    expect(win.textContent).toContain('(192 MB download)')
    for (const name of ['Skip this version', 'Remind me later']) expect(within(win).getByRole('button', { name })).toBeTruthy()
    // O9: what the restart costs, before he presses anything.
    expect(within(win).getByTestId('update-restart-text').textContent)
      .toContain('toolpaths regenerate (Regen All), and the machine needs Connect, then Home All')
    // Opening the window starts the download (he asked to see the update).
    expect(host.update.download).toHaveBeenCalledWith(`v${version}`)
    const install = within(win).getByTestId('update-install') as HTMLButtonElement
    expect(install.disabled).toBe(true)

    // Timestamped progress: 4 MB/s, one event a second.
    const t0 = 1_800_000_000_000
    for (let s = 0; s <= 3; s++) await host.progressAt(t0 + s * 1000, s * 4 * MB)
    let text = within(updateWindow()!).getByTestId('update-progress').textContent!
    expect(text).toContain('12 of 192 MB')
    expect(text).toContain('4.0 MB/s')
    expect(text).toContain('about 45 s left')
    expect(text).toContain('6%')
    expect(within(updateWindow()!).getByTestId('update-progress-bar').getAttribute('aria-valuenow')).toBe('6')
    await host.progressAt(t0 + 4000, 16 * MB)
    text = within(updateWindow()!).getByTestId('update-progress').textContent!
    expect(text).toContain('16 of 192 MB')
    expect(text).toContain('about 44 s left')
    expect((within(updateWindow()!).getByTestId('update-install') as HTMLButtonElement).disabled).toBe(true)

    // O5: closing the window keeps the download; the pill shows the percent.
    fireEvent.click(within(updateWindow()!).getByRole('button', { name: 'Close' }))
    expect(updateWindow()).toBeNull()
    await host.progressAt(t0 + 5000, 96 * MB)
    expect(updateWindow()).toBeNull()
    pressPill()
    expect(within(updateWindow()!).getByTestId('update-progress-bar').getAttribute('aria-valuenow')).toBe('50')
    fireEvent.click(within(updateWindow()!).getByRole('button', { name: 'Close' }))

    // O6: Install is enabled only after the SHA-256 match.
    await host.finishDownload()
    expect(pill()).not.toBeNull()
    expect(consoleLines()).toContain(`LienCAM ${version} downloaded and matched its published SHA-256 checksum.`)
    pressPill()
    const ready = within(updateWindow()!).getByTestId('update-install') as HTMLButtonElement
    expect(ready.disabled).toBe(false)
    expect(ready.textContent).toBe('Install and restart')
    expect(host.update.download).toHaveBeenCalledTimes(1)
    await act(async () => { fireEvent.click(ready) })
    expect(host.update.install).toHaveBeenCalledTimes(1)
    expect(updateWindow()!.textContent).toContain('the install window shows progress until the new version opens')
  })

  it('O6: a running program still refuses with one line in the window, and Install stays available', async () => {
    const refusal = 'LienCAM does not install an update while a program is running; finish or stop the program, then install.'
    const host = stubHost({ install: vi.fn(async () => ({ ok: false, message: refusal })) })
    await mountApp()
    pressPill()
    await host.finishDownload()
    await act(async () => { fireEvent.click(within(updateWindow()!).getByTestId('update-install')) })
    expect(within(updateWindow()!).getByTestId('update-note').textContent).toBe(refusal)
    expect((within(updateWindow()!).getByTestId('update-install') as HTMLButtonElement).disabled).toBe(false)
  })

  it('a failed download says why and offers Download again', async () => {
    const host = stubHost()
    await mountApp()
    pressPill()
    await host.finishDownload({ ok: false, message: 'The download stopped (offline); nothing was installed.' })
    expect(within(updateWindow()!).getByTestId('update-message').textContent).toContain('offline')
    expect(within(updateWindow()!).getByRole('button', { name: 'Download again' })).toBeTruthy()
  })
})

describe('WO-3365 O4: Skip persists until a newer version; Remind me later is 3 days, across restarts', () => {
  async function restart(check: unknown = available) {
    cleanup()
    const offer = await loadOffer()
    offer?.resetUpdateOfferForTests()
    ;(await import('../../../lib/update/desktopUpdate')).resetDesktopUpdateCheckForTests()
    stubHost({ check: vi.fn(async () => check) })
    await mountApp()
  }

  it('Skip this version hides the pill across restarts until a newer release', async () => {
    stubHost()
    await mountApp()
    pressPill()
    fireEvent.click(within(updateWindow()!).getByRole('button', { name: 'Skip this version' }))
    expect(pill()).toBeNull()
    expect(updateWindow()).toBeNull()
    await restart()
    expect(pill()).toBeNull()
    await restart({ ...available, tag: 'v0.37.0-alpha.3.5', version: '0.37.0-alpha.3.5' })
    pressPill(); expect(updateWindow()!.textContent).toContain('0.37.0-alpha.3.5')
  })

  it('Remind me later hides the pill for 3 days across restarts, then it is back', async () => {
    stubHost()
    await mountApp()
    pressPill()
    fireEvent.click(within(updateWindow()!).getByRole('button', { name: 'Remind me later' }))
    expect(pill()).toBeNull()
    vi.setSystemTime(1_800_000_000_000 + 3 * 24 * 3600 * 1000 - 60_000)
    await restart()
    expect(pill()).toBeNull()
    vi.setSystemTime(1_800_000_000_000 + 3 * 24 * 3600 * 1000 + 60_000)
    await restart()
    pressPill(); expect(updateWindow()!.textContent).toContain(version)
  })
})
