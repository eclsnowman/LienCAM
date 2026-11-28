// @vitest-environment jsdom
// Beta QA 11-27: opening the Machine window in a plain browser asked for a supervisor nobody started and
// logged one red connection-refused line. A background look now waits until a supervisor may be there;
// the operator's own Connect press still asks, and an answer opens the background looks.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

beforeEach(() => { vi.resetModules() })
afterEach(() => { vi.unstubAllGlobals() })

describe('the first look for a supervisor', () => {
  it('a background look sends no request in a plain browser; an operator press then asks', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'))
    vi.stubGlobal('fetch', fetchMock)
    const host = await import('../../lib/machine/bridgeHost')
    expect(await host.bridgeProcessStatus(8325, { passive: true })).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
    // the operator presses Connect: the look is made, and its refusal is the real answer
    host.resetSupervisorQuiet()
    expect(await host.bridgeProcessStatus(8325, { passive: true })).toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(String(fetchMock.mock.calls[0][0])).toContain(':8326/status')
  })
  it('a look that is not background always asks', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'))
    vi.stubGlobal('fetch', fetchMock)
    const host = await import('../../lib/machine/bridgeHost')
    await host.bridgeProcessStatus(8325)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
