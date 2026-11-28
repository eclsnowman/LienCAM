// @vitest-environment jsdom
// In-view handles B13 (audit #7): the New UI Relief card publishes its depth as an in-view handle,
// the same value as its Depth field, and withdraws it when the card closes. Fails on the base: the
// Relief card published no running card, so the view drew no depth arrow.
import { act } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { InModeCard } from '../../components/model3d/runtime/modeSlot'
import { ReliefPanel } from '../../components/model3d/relief/ReliefPanel'
import { useReliefStore } from '../../components/model3d/relief/reliefStore'
import { getRunningCard } from '../../components/model3d/runtime/runningCard'
import { defaultSettings, type FaceFrame } from '../../relief/reliefHeights'
import type { Picture } from '../../relief/picture'
import type { ReliefSession } from '../../components/model3d/relief/useReliefSession'

afterEach(() => { cleanup(); useReliefStore.setState({ settings: null, picture: null, image: null, target: null }) })

const session = { cancel: vi.fn(), apply: vi.fn(), openFile: vi.fn(), fileInputRef: { current: null }, settled: () => null } as unknown as ReliefSession
const picture: Picture = { cols: 4, rows: 4, grey: new Float32Array(16).fill(0.5), bitDepth: 8 }
const face: FaceFrame = { centre: { x: 0, y: 0, z: 5 }, xDir: { x: 1, y: 0, z: 0 }, yDir: { x: 0, y: 1, z: 0 }, normal: { x: 0, y: 0, z: 1 }, widthMm: 20, heightMm: 20 }

describe('B13 the Relief card\'s depth in the view', () => {
  it('none before a picture sits on a face', () => {
    render(<InModeCard><ReliefPanel session={session} /></InModeCard>)
    expect(getRunningCard()?.kind).toBe('relief')
    expect(getRunningCard()?.handles).toBeUndefined()
  })
  it('the depth arrow on the face; a drag or a typed value sets the card\'s Depth; gone when the card closes', () => {
    useReliefStore.setState({
      picture, image: { dataUrl: '', fileName: 'p.png', cols: 4, rows: 4, bitDepth: 8 },
      settings: { ...defaultSettings(picture, face, null), depthMm: 2 },
      target: { ownerId: 'b', faceId: 'f', face, bodyName: 'Plate' },
    })
    const { unmount } = render(<InModeCard><ReliefPanel session={session} /></InModeCard>)
    const card = getRunningCard()!
    expect(card.handles?.map(h => [h.fieldId, h.value, h.anchor[2], h.dir[2]])).toEqual([['depthMm', 2, 5, 1]])
    act(() => card.setField('depthMm', 3.5))
    expect(useReliefStore.getState().settings?.depthMm).toBe(3.5)
    expect(getRunningCard()?.handles?.[0].value).toBe(3.5)
    // the field's own range holds
    act(() => card.setField('depthMm', 80))
    expect(useReliefStore.getState().settings?.depthMm).toBe(50)
    card.apply()
    expect(session.apply).toHaveBeenCalledTimes(1)
    unmount()
    expect(getRunningCard()).toBeNull()
  })
})
