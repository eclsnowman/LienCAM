// Rule 11 (stand-in 11-14): one operation shows one state. A result whose trim kept the full depth
// but left path uncut is warn on its tree row (isPartialResult); its card's pill was "Ready" in the
// ok tone, so the journey's Contour read warn in the tree and Ready on the card.
import { describe, expect, it } from 'vitest'
import type { Operation } from '../../types'
import { operationState } from '../../ui2/operation-card/operationState'
import { isPartialResult } from '../../ui2/toolpath/resultState'

const op = (reachShortfall: Operation['reachShortfall']) => ({ status: 'ready', reachShortfall } as unknown as Operation)

describe('the card pill and the tree row agree on a result that left path uncut', () => {
  it.each([
    ['depth reached, path left uncut', { reachedZ: -5, askedZ: -5, uncutMm: 12.5 }, 'warn', 'Ready'],
    ['depth not reached', { reachedZ: -3, askedZ: -5, uncutMm: 12.5 }, 'warn', 'Stopped short'],
    ['depth reached, nothing left uncut', { reachedZ: -5, askedZ: -5, uncutMm: 0 }, 'ok', 'Ready'],
  ] as const)('%s', (_, shortfall, tone, label) => {
    const state = operationState(op(shortfall))
    expect(state.pill.tone).toBe(tone)
    expect(state.pill.label).toBe(label)
    expect(isPartialResult(op(shortfall)) ? 'warn' : 'ok').toBe(tone)
  })
})
