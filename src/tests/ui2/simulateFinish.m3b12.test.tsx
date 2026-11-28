// @vitest-environment jsdom
//
// M3 B12 (audit round 3, O1): "To end" moves the playhead to the end at once, but the stock is
// still being cut in the background (the strip shows "Simulating n%"). The card must not say
// "finished" until the stock has caught up: while the cut is still running, its status pill
// shows the same progress as the strip, and only then turns to "finished".
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import { publishSimState, resetSimController } from '../../components/simulation/simController'
import { registration as simulateRegistration } from '../../ui2/simulate/registration'
import enWords from '../../i18n/locales/en/ui2-simulate-view.wo3297'

const carving = (pct: number) => enWords.carving.replace('{{pct}}', String(pct))

beforeEach(() => resetSimController())
afterEach(() => { cleanup(); resetSimController() })

describe('M3 B12 the card says finished only when the stock is finished', () => {
  it('at the end with the stock still cutting, the pill shows the cut progress, then finished', () => {
    const card = simulateRegistration.propertiesCards?.[0]
    let chrome: { status?: { label: string; tone: string } } | undefined
    function Probe() { chrome = card?.useChrome?.() as typeof chrome; return null }
    render(<Probe />)
    const status = () => chrome?.status
    // To end: the playhead is at the end at once, the stock is at 11 %
    act(() => publishSimState({ idle: false, playing: false, totalMs: 565_000, positionMs: 565_000, carvePct: 11 }))
    expect(status()?.label).not.toBe(enWords.statusDone)
    expect(status()?.label).toBe(carving(11))
    expect(status()?.tone).toBe('accent')
    act(() => publishSimState({ carvePct: 54 }))
    expect(status()?.label).toBe(carving(54))
    // the stock has caught up: now it is finished
    act(() => publishSimState({ carvePct: null }))
    expect(status()?.label).toBe(enWords.statusDone)
    expect(status()?.tone).toBe('ok')
  })

  it('a paused playhead mid-job with the stock catching up also shows the progress, not paused', () => {
    const card = simulateRegistration.propertiesCards?.[0]
    let chrome: { status?: { label: string } } | undefined
    function Probe() { chrome = card?.useChrome?.() as typeof chrome; return null }
    render(<Probe />)
    act(() => publishSimState({ idle: false, playing: false, totalMs: 100_000, positionMs: 40_000, carvePct: 30 }))
    expect(chrome?.status?.label).toBe(carving(30))
    act(() => publishSimState({ carvePct: null }))
    expect(chrome?.status?.label).toBe(enWords.statusPaused)
    // while playing, the pill says running whatever the stock is doing
    act(() => publishSimState({ playing: true, carvePct: 5 }))
    expect(chrome?.status?.label).toBe(enWords.statusRunning)
  })
})
