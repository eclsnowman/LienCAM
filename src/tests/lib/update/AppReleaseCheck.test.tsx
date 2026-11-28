// @vitest-environment jsdom
// Only WebGL's Viewport boundary is mocked; App, the scheduler, store and
// BottomConsole are production code, so removing the App wiring fails here.
import { StrictMode } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import { typedMock } from '../../support/typedMock'
import { APP_VERSION } from '../../../version'



vi.mock('../../../components/viewport/Viewport', () => typedMock<typeof import('../../../components/viewport/Viewport')>({
  Viewport: () => <div data-testid="viewport-stub" />,
}))

// Same storage seam as AppBottomConsole.smoke; jsdom has no desktop persistence.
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
const { resetDesktopUpdateCheckForTests } = await import('../../../lib/update/desktopUpdate')
const { resetUpdateOfferForTests } = await import('../../../lib/update/updateOffer')

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.useRealTimers() })

// WO-3365 O2 repin: the launch check still runs once per renderer launch, 3 s after the
// shell mounts, under StrictMode and a shell remount - but it now asks the desktop update
// route and lights the title-bar pill; it prints NO "is available ... https://" console line.
it('startup wiring: the launch check runs once under StrictMode and shell remount, and prints no console line', async () => {
  vi.useFakeTimers()
  vi.stubEnv('VITE_DEMO_BUILD', 'false')
  resetDesktopUpdateCheckForTests()
  resetUpdateOfferForTests()
  vi.stubGlobal('liencamHost', undefined)
  const fetcher = vi.fn<typeof fetch>()
  vi.stubGlobal('fetch', fetcher)
  act(() => { useCamStore.getState().newProject(); useCamStore.setState({ consoleEvents: [] }) })

  // A normal browser mount is silent and does not consume the desktop launch check.
  const browser = render(<App />)
  await act(async () => { await vi.advanceTimersByTimeAsync(3000) })
  expect(fetcher.mock.calls.filter(([url]) => String(url).includes('/releases'))).toHaveLength(0)
  browser.unmount()

  const check = vi.fn(async () => ({
    status: 'available' as const, tag: 'v999.0.0-alpha.2', version: '999.0.0-alpha.2', currentVersion: APP_VERSION,
    kind: 'installer' as const, releaseUrl: 'https://github.com/example-owner/LienCAM/releases/tag/v999.0.0-alpha.2',
    assetName: 'LienCAM-999.0.0-alpha.2-win-x64-setup.exe', size: 1024,
  }))
  vi.stubGlobal('liencamHost', { update: { check, download: vi.fn(), install: vi.fn(), onProgress: vi.fn(() => () => {}) } })
  const desktop = render(<StrictMode><App /></StrictMode>)
  await act(async () => { await vi.advanceTimersByTimeAsync(2999) })
  expect(check).toHaveBeenCalledTimes(0)
  await act(async () => { await vi.advanceTimersByTimeAsync(1) })
  expect(check).toHaveBeenCalledTimes(1)
  expect(screen.getByTestId('ui2-update-dot')).toBeTruthy()
  expect(screen.getByTestId('ui2-console-pill').textContent).not.toContain('is available')
  expect(useCamStore.getState().consoleEvents.filter(e => e.message.includes('is available'))).toHaveLength(0)
  desktop.unmount()
  render(<App />)
  await act(async () => { await vi.advanceTimersByTimeAsync(60000) })
  expect(check).toHaveBeenCalledTimes(1)
  expect(fetcher.mock.calls.filter(([url]) => String(url).includes('/releases'))).toHaveLength(0)
})
