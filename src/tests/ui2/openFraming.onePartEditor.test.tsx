// @vitest-environment jsdom
//
// ONE-PART-EDITOR (11-02 workflow walk): a 2D part opened in a small isometric view and nothing
// framed it. Once a part finishes opening, a part with steps but no body is looked at from the Top
// and fitted, once. A 3D part (it has a body) keeps its opening; a part still opening waits.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import type { ModelActions, ModelSnapshot } from '../../ui2/model/modelPort'

const { EMPTY_SNAPSHOT } = await import('../../ui2/model/modelPort')
const { openingView, useOpenFraming } = await import('../../ui2/model/openFraming')

const step = { id: 's1', name: 'Sketch on XY', kind: 'sketch', suppressed: false, hidden: false, genesis: false } as unknown as ModelSnapshot['features'][number]
const body = { id: 'b1', name: 'Body 1', visible: true } as unknown as ModelSnapshot['bodies'][number]
const twoD: ModelSnapshot = { ...EMPTY_SNAPSHOT, features: [step] }
const threeD: ModelSnapshot = { ...EMPTY_SNAPSHOT, features: [step], bodies: [body] }

afterEach(() => { vi.useRealTimers() })

describe('a part finishing opening', () => {
  it('a 2D part (steps, no body) opens from the Top; a 3D part and a part still opening do not', () => {
    expect(openingView(twoD)).toBe('top')
    expect(openingView(threeD)).toBeNull()
    expect(openingView({ ...twoD, loading: true })).toBeNull()
    expect(openingView(EMPTY_SNAPSHOT)).toBeNull()
  })

  it('looks from the Top and fits once per part, after it finishes opening', () => {
    vi.useFakeTimers()
    const calls: string[] = []
    const act: ModelActions = { setCameraView: v => calls.push(`view:${v}`), fitView: () => calls.push('fit') }
    const { rerender } = renderHook(({ id, snap }) => useOpenFraming(id, snap, act), { initialProps: { id: 'p1', snap: { ...twoD, loading: true } as ModelSnapshot } })
    vi.runAllTimers()
    expect(calls).toEqual([])
    rerender({ id: 'p1', snap: twoD })
    vi.runAllTimers()
    expect(calls).toEqual(['view:top', 'fit'])
    rerender({ id: 'p1', snap: { ...twoD } })
    vi.runAllTimers()
    expect(calls).toEqual(['view:top', 'fit'])
    // a 3D part opened next keeps its own opening
    rerender({ id: 'p2', snap: threeD })
    vi.runAllTimers()
    expect(calls).toEqual(['view:top', 'fit'])
  })
})
