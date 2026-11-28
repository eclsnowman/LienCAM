// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DesktopUpdateHost, UpdateCheck, UpdateProgress } from '../../../lib/update/desktopUpdate'

// WO-2883: the renderer's one update offer, through the real components with a
// fake liencamHost.update (the main-process route is covered in updater.wo2883).
// Owner 2026-10-31 / ADR-0040: the offer is now the Help-menu dot.
// Its accessible label is generic; verify offered version and progress through
// the shared offer state and the live update window instead of deleted pill text.
// WO-3365 port (the floating DesktopUpdateOffer box is gone; the file keeps its name):
// the same behaviours through the title-bar pill and the update window. Repinned where
// design A deliberately changed them, each marked "WO-3365 repin":
//   - the offer is the pill, not a box that pops up (O1); the pill opens the window,
//     and opening it starts the download (no separate Download button);
//   - Not now / Later became Skip this version / Remind me later, persisted (O4);
//   - Close (X) only closes the window; the download goes on and the pill stays (O5).

const { HelpMenu } = await import('../../../ui2/home/HelpMenu')
const { UpdateWindow } = await import('../../../components/update/UpdateWindow')
const { resetDesktopUpdateCheckForTests, UPDATE_RECHECK_INTERVAL_MS } = await import('../../../lib/update/desktopUpdate')
const { getUpdateOffer, resetUpdateOfferForTests } = await import('../../../lib/update/updateOffer')
const { RELEASE_CHECK_DELAY_MS } = await import('../../../lib/update/releaseCheck')

const available: UpdateCheck = {
  status: 'available', tag: 'v0.36.0-alpha.3', version: '0.36.0-alpha.3', currentVersion: '0.36.0-alpha.2',
  kind: 'installer', releaseUrl: 'https://github.com/eclsnowman/LienCAM/releases/tag/v0.36.0-alpha.3',
  assetName: 'LienCAM-0.36.0-alpha.3-win-x64-setup.exe', size: 229_094_498,
}
type Download = Awaited<ReturnType<DesktopUpdateHost['download']>>
type Install = Awaited<ReturnType<DesktopUpdateHost['install']>>
const checked: Download = { ok: true, version: '0.36.0-alpha.3', kind: 'installer', file: 'C:\\t\\setup.exe', sha256: 'ab' }

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    get length() { return mem.size }, clear: () => mem.clear(), getItem: (k: string) => mem.get(k) ?? null,
    key: (i: number) => [...mem.keys()][i] ?? null, removeItem: (k: string) => { mem.delete(k) }, setItem: (k: string, v: string) => { mem.set(k, v) },
  },
})

function host(overrides: Partial<DesktopUpdateHost> = {}) {
  let progress: ((p: UpdateProgress) => void) | null = null
  const update: DesktopUpdateHost = {
    check: vi.fn(async () => available),
    download: vi.fn(async () => checked),
    install: vi.fn(async () => ({ ok: true as const, restarting: true, message: 'Installing LienCAM 0.36.0-alpha.3; LienCAM and the machine bridge close now and LienCAM starts again when the installer finishes.' })),
    onProgress: vi.fn((listener) => { progress = listener; return () => { progress = null } }),
    ...overrides,
  }
  vi.stubGlobal('liencamHost', { update })
  return { update, sendProgress: (p: UpdateProgress) => act(() => progress?.(p)) }
}

function Surfaces({ emit }: { emit: (notice: { severity: 'info' | 'error'; source: 'app'; message: string }) => void }) {
  return <><HelpMenu /><UpdateWindow emit={emit} /></>
}
async function mountAndWait(emit = vi.fn()) {
  render(<Surfaces emit={emit} />)
  await act(async () => { vi.advanceTimersByTime(RELEASE_CHECK_DELAY_MS) })
  await act(async () => {})
  return emit
}
const pill = () => screen.queryByTestId('ui2-update-dot')
const win = () => screen.queryByTestId('update-window')
/** WO-3365 repin: "Download" is opening the window from the pill. */
const openAndDownload = async () => {
  fireEvent.click(screen.getByTestId('ui2-help-menu'))
  await act(async () => { fireEvent.click(screen.getByTestId('ui2-help-update')) })
}
const button = (name: string) => screen.getByRole('button', { name })

beforeEach(() => { vi.useFakeTimers(); mem.clear(); resetDesktopUpdateCheckForTests(); resetUpdateOfferForTests() })
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs() })

describe('WO-2883 desktop update offer', () => {
  it('renders nothing in the browser (no update route)', async () => {
    vi.stubGlobal('liencamHost', undefined)
    await mountAndWait()
    expect(pill()).toBeNull()
  })

  it('renders nothing in a demo build', async () => {
    const { update } = host()
    vi.stubEnv('VITE_DEMO_BUILD', 'true')
    await mountAndWait()
    expect(update.check).not.toHaveBeenCalled()
    expect(pill()).toBeNull()
  })

  it('s1: offers a newer release once, after the launch delay; WO-3365 repin: as the pill, and Skip hides it', async () => {
    const { update } = host()
    render(<Surfaces emit={vi.fn()} />)
    expect(update.check).not.toHaveBeenCalled()
    await act(async () => { vi.advanceTimersByTime(RELEASE_CHECK_DELAY_MS) })
    await act(async () => {})
    expect(update.check).toHaveBeenCalledTimes(1)
    expect(pill()?.getAttribute('aria-label')).toBe('Update available')
    expect(getUpdateOffer().release?.version).toBe('0.36.0-alpha.3')
    expect(win()).toBeNull()
    expect(update.download).not.toHaveBeenCalled()
    act(() => { fireEvent.click(screen.getByTestId('ui2-help-menu')) }); fireEvent.click(screen.getByTestId('ui2-help-update'))
    expect(win()?.textContent).toContain('(218 MB download)')
    fireEvent.click(button('Skip this version'))
    expect(pill()).toBeNull()
  })

  it('s2/s3: the download shows progress, then installs only when the operator clicks Install and restart', async () => {
    let finish: (value: Download) => void = () => {}
    const { update, sendProgress } = host({ download: vi.fn(() => new Promise<Download>(resolve => { finish = resolve })) })
    const emit = await mountAndWait()
    await openAndDownload()
    expect(update.download).toHaveBeenCalledWith('v0.36.0-alpha.3')
    sendProgress({ version: '0.36.0-alpha.3', received: 114_547_249, total: 229_094_498 })
    expect(screen.getByTestId('update-progress').textContent).toContain('Downloading LienCAM 0.36.0-alpha.3: 109 of 218 MB')
    expect(getUpdateOffer().phase).toMatchObject({ name: 'downloading', progress: { received: 114_547_249, total: 229_094_498 } })
    expect(pill()?.getAttribute('aria-label')).toBe('Update available')
    await act(async () => { finish({ ok: true, version: '0.36.0-alpha.3', kind: 'installer', file: 'x', sha256: 'ab' }) })
    expect(win()?.textContent).toContain('is downloaded and checked')
    expect(win()?.textContent).toContain('Settings, machine and tools are kept.')
    expect(emit).toHaveBeenCalledWith({ severity: 'info', source: 'app', message: 'LienCAM 0.36.0-alpha.3 downloaded and matched its published SHA-256 checksum.' })
    expect(update.install).not.toHaveBeenCalled()
    await act(async () => { fireEvent.click(button('Install and restart')) })
    expect(update.install).toHaveBeenCalledTimes(1)
    expect(win()?.textContent).toContain('the install window shows progress until the new version opens')
  })

  it('s6: a refused download is one plain sentence in the window and the console', async () => {
    const message = 'The downloaded LienCAM-0.36.0-alpha.3-win-x64-setup.exe did not match its published SHA-256 checksum, so it was deleted and nothing was installed.'
    host({ download: vi.fn(async () => ({ ok: false as const, message })) })
    const emit = await mountAndWait()
    await openAndDownload()
    expect(screen.getByTestId('update-message').textContent).toBe(message)
    expect(button('Download again')).toBeTruthy()
    expect(emit).toHaveBeenCalledWith({ severity: 'error', source: 'app', message })
    expect(screen.queryByRole('button', { name: 'Install and restart' })).toBeNull()
  })

  it('s7: a refused install keeps the checked download and says why', async () => {
    const message = 'LienCAM does not install an update while a program is running; finish or stop the program, then install.'
    const { update } = host({ install: vi.fn(async () => ({ ok: false as const, message })) })
    await mountAndWait()
    await openAndDownload()
    await act(async () => { fireEvent.click(button('Install and restart')) })
    expect(screen.getByTestId('update-note').textContent).toBe(message)
    expect((button('Install and restart') as HTMLButtonElement).disabled).toBe(false)
    expect(update.install).toHaveBeenCalledTimes(1)
  })

  it('s8: a portable copy offers to show the file instead of installing', async () => {
    host({
      check: vi.fn(async () => ({ ...available, kind: 'portable' as const, assetName: 'LienCAM-0.36.0-alpha.3-win-x64-portable.exe' })),
      download: vi.fn(async () => ({ ok: true as const, version: '0.36.0-alpha.3', kind: 'portable' as const, file: 'x', sha256: 'ab' })),
    })
    await mountAndWait()
    await openAndDownload()
    expect(win()?.textContent).toContain('This copy cannot replace itself')
    expect(button('Show the file')).toBeTruthy()
  })

  it('a download that rejects is one console line and an offer to download again', async () => {
    const download = vi.fn()
      .mockRejectedValueOnce(new Error('EACCES: permission denied'))
      .mockResolvedValueOnce(checked)
    host({ download })
    const emit = await mountAndWait()
    await openAndDownload()
    const message = 'LienCAM could not download 0.36.0-alpha.3 (EACCES: permission denied); nothing was installed.'
    expect(emit).toHaveBeenCalledWith({ severity: 'error', source: 'app', message })
    expect(screen.getByTestId('update-message').textContent).toBe(message)
    await act(async () => { fireEvent.click(button('Download again')) })
    expect(download).toHaveBeenCalledTimes(2)
    expect((button('Install and restart') as HTMLButtonElement).disabled).toBe(false)
  })

  it('Install and restart cannot be pressed twice while the file is checked again', async () => {
    let finish: (value: Install) => void = () => {}
    const { update } = host({ install: vi.fn(() => new Promise<Install>(resolve => { finish = resolve })) })
    await mountAndWait()
    await openAndDownload()
    fireEvent.click(button('Install and restart'))
    expect(win()?.textContent).toContain('Checking LienCAM 0.36.0-alpha.3 again before installing...')
    expect((screen.getByTestId('update-install') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByTestId('update-install'))
    await act(async () => { finish({ ok: true, restarting: true, message: 'Installing LienCAM 0.36.0-alpha.3; LienCAM and the machine bridge close now and LienCAM starts again when the installer finishes.' }) })
    expect(update.install).toHaveBeenCalledTimes(1)
  })

  it('a checked file that vanished before install offers Download again, not Install', async () => {
    const message = 'The downloaded LienCAM 0.36.0-alpha.3 changed on disk since it was checked, so it was deleted and nothing was installed.'
    const { update } = host({ install: vi.fn(async () => ({ ok: false as const, downloadAgain: true, message })) })
    await mountAndWait()
    await openAndDownload()
    await act(async () => { fireEvent.click(button('Install and restart')) })
    expect(screen.getByTestId('update-message').textContent).toBe(message)
    expect(screen.queryByTestId('update-install')).toBeNull()
    await act(async () => { fireEvent.click(button('Download again')) })
    expect(update.download).toHaveBeenCalledTimes(2)
  })

  it('offline is silent: no console line and no offer (WO-2720)', async () => {
    const message = 'LienCAM could not reach GitHub to check for updates; it keeps working as it is.'
    host({ check: vi.fn(async () => ({ status: 'offline' as const, message })) })
    const emit = await mountAndWait()
    expect(emit).not.toHaveBeenCalled()
    expect(pill()).toBeNull()
  })

  it('a source run is not offered a download', async () => {
    host({ check: vi.fn(async () => ({ ...available, kind: 'source' as const, message: 'update it with git pull' })) })
    await mountAndWait()
    expect(pill()).toBeNull()
  })
})

// Fix round 4, owner ruling 10-17 6:55 AM CT: "if later is chosen by the user, it doesn't come
// up again until the software is closed and restarted, or if it was open so long a
// second release comes out." WO-3365 (O4) replaced "until restarted" with Skip (until a newer
// version) and Remind me later (3 days), both across restarts; a newer release still comes back.
describe('WO-2883 a put-off update stays put off; a newer release comes back', () => {
  const newer: UpdateCheck = {
    ...available, tag: 'v0.36.0-alpha.4', version: '0.36.0-alpha.4',
    releaseUrl: 'https://github.com/eclsnowman/LienCAM/releases/tag/v0.36.0-alpha.4',
    assetName: 'LienCAM-0.36.0-alpha.4-win-x64-setup.exe',
  }
  const recheck = async () => {
    await act(async () => { vi.advanceTimersByTime(UPDATE_RECHECK_INTERVAL_MS) })
    await act(async () => {})
  }

  it('re-checks silently every 6 hours while the app stays open, not sooner', async () => {
    const { update } = host({ check: vi.fn(async () => ({ status: 'current' as const, version: '0.36.0-alpha.2' })) })
    const emit = await mountAndWait()
    expect(update.check).toHaveBeenCalledTimes(1)
    await act(async () => { vi.advanceTimersByTime(UPDATE_RECHECK_INTERVAL_MS - 1) })
    expect(update.check).toHaveBeenCalledTimes(1)
    await act(async () => { vi.advanceTimersByTime(1) })
    await recheck()
    expect(update.check).toHaveBeenCalledTimes(3)
    expect(emit).not.toHaveBeenCalled()
    expect(pill()).toBeNull()
  })

  it('Remind me later keeps that version hidden across re-checks', async () => {
    const { update } = host()
    await mountAndWait()
    act(() => { fireEvent.click(screen.getByTestId('ui2-help-menu')) }); fireEvent.click(screen.getByTestId('ui2-help-update'))
    fireEvent.click(button('Remind me later'))
    await recheck()
    await recheck()
    expect(update.check).toHaveBeenCalledTimes(3)
    expect(pill()).toBeNull()
  })

  it('Remind me later after the download keeps the downloaded version hidden and installs nothing', async () => {
    const { update } = host()
    await mountAndWait()
    await openAndDownload()
    fireEvent.click(button('Remind me later'))
    expect(pill()).toBeNull()
    expect(win()).toBeNull()
    await recheck()
    expect(update.check).toHaveBeenCalledTimes(2)
    expect(pill()).toBeNull()
    expect(update.install).not.toHaveBeenCalled()
  })

  it('a release newer than the put-off one lights the pill again, and only that one', async () => {
    const check = vi.fn<DesktopUpdateHost['check']>(async () => available)
    host({ check })
    await mountAndWait()
    act(() => { fireEvent.click(screen.getByTestId('ui2-help-menu')) }); fireEvent.click(screen.getByTestId('ui2-help-update'))
    fireEvent.click(button('Skip this version'))
    check.mockImplementation(async () => newer)
    await recheck()
    expect(getUpdateOffer().release?.version).toBe('0.36.0-alpha.4')
    expect(pill()?.getAttribute('aria-label')).toBe('Update available')
    act(() => { fireEvent.click(screen.getByTestId('ui2-help-menu')) }); fireEvent.click(screen.getByTestId('ui2-help-update'))
    expect(win()?.textContent).toContain('you have 0.36.0-alpha.2')
    fireEvent.click(button('Skip this version'))
    await recheck()
    expect(pill()).toBeNull()
    // An older answer (a stale mirror) never brings back what was put off.
    check.mockImplementation(async () => available)
    await recheck()
    expect(pill()).toBeNull()
  })

  it('WO-3365 repin: closing the window puts nothing off; a restart offers the release again', async () => {
    host({ download: vi.fn(() => new Promise<never>(() => {})) })
    await mountAndWait()
    act(() => { fireEvent.click(screen.getByTestId('ui2-help-menu')) }); fireEvent.click(screen.getByTestId('ui2-help-update'))
    fireEvent.click(button('Close'))
    expect(win()).toBeNull()
    expect(pill()).not.toBeNull()
    cleanup()
    resetDesktopUpdateCheckForTests()
    resetUpdateOfferForTests()
    host()
    await mountAndWait()
    expect(pill()?.getAttribute('aria-label')).toBe('Update available')
  })

  it('an offline re-check is silent and keeps the pill as it was', async () => {
    const message = 'LienCAM could not reach GitHub to check for updates; it keeps working as it is.'
    const check = vi.fn<DesktopUpdateHost['check']>(async () => available)
    host({ check })
    const emit = await mountAndWait()
    check.mockImplementation(async () => ({ status: 'offline' as const, message }))
    await recheck()
    expect(pill()?.getAttribute('aria-label')).toBe('Update available')
    act(() => { fireEvent.click(screen.getByTestId('ui2-help-menu')) }); fireEvent.click(screen.getByTestId('ui2-help-update'))
    fireEvent.click(button('Remind me later'))
    await recheck()
    expect(pill()).toBeNull()
    expect(emit).not.toHaveBeenCalled()
  })

  it('a re-check never interrupts a download in progress', async () => {
    const check = vi.fn<DesktopUpdateHost['check']>(async () => available)
    host({ check, download: vi.fn(() => new Promise<never>(() => {})) })
    await mountAndWait()
    await openAndDownload()
    check.mockImplementation(async () => newer)
    await recheck()
    expect(getUpdateOffer().release?.version).toBe('0.36.0-alpha.3')
    expect(win()?.textContent).toContain('LienCAM 0.36.0-alpha.3 is available')
    expect(screen.getByTestId('update-progress')).toBeTruthy()
  })
})
