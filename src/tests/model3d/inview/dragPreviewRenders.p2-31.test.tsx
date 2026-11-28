// @vitest-environment jsdom
//
// P2-31 (follow-up of P2-18): a handle drag's previews no longer re-render the whole Model screen. Each new drag
// picture used to re-render it about five times: the preview's pending and ready status, the tool card's values
// (read whole by the screen only to know whether the card stands in for the dialog) and the overlay repaint tick.
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import { previewActivity } from '../../../components/model3d/previewActivity'
import { announcePreviewRequest, type PreviewStatusState } from '../../../components/model3d/runtime/previewStatus'
import { usePublishRunningCard, useCardStandsIn, type RunningCard } from '../../../components/model3d/runtime/runningCard'

afterEach(() => { cleanup(); previewActivity.reset() })

function channel(initial: PreviewStatusState['status'] = 'idle') {
  let shown: PreviewStatusState['status'] = initial
  const published: string[] = []
  return {
    published,
    ch: {
      shown: () => shown,
      set: (next: PreviewStatusState) => { shown = next.status; published.push(next.status === 'refused' ? `refused:${next.message}` : next.status) },
    },
  }
}

describe('preview status during a handle drag (P2-31)', () => {
  it('outside a drag every request still shows pending, then ready', () => {
    const { ch, published } = channel()
    const settle = announcePreviewRequest(ch, () => true)
    expect(published).toEqual(['pending'])
    settle({ status: 'ready' })
    expect(published).toEqual(['pending', 'ready'])
    // typing a new value while one computes: pending once, not again
    const a = announcePreviewRequest(ch, () => true)
    const b = announcePreviewRequest(ch, () => true)
    a({ status: 'superseded' })
    b({ status: 'ready' })
    expect(published).toEqual(['pending', 'ready', 'pending', 'ready'])
  })

  it('during a drag a preview replacing a ready one publishes nothing', () => {
    const { ch, published } = channel('ready')
    previewActivity.beginDrag()
    for (let i = 0; i < 20; i += 1) announcePreviewRequest(ch, () => true)({ status: 'ready' })
    expect(published).toEqual([])
    previewActivity.endDrag(true)
    expect(published).toEqual([])
  })

  it('a drag that ends while its preview computes shows pending then, and ready when it lands', () => {
    const { ch, published } = channel('ready')
    previewActivity.beginDrag()
    const old = announcePreviewRequest(ch, () => false)
    const last = announcePreviewRequest(ch, () => true)
    old({ status: 'superseded' })
    previewActivity.endDrag(false)
    // Apply (and Enter's apply-when-ready) wait for this preview, never take the older one
    expect(published).toEqual(['pending'])
    last({ status: 'ready' })
    expect(published).toEqual(['pending', 'ready'])
  })

  it('a stale request (its session or value replaced) shows nothing at drag end', () => {
    const { ch, published } = channel('ready')
    previewActivity.beginDrag()
    announcePreviewRequest(ch, () => false)
    previewActivity.endDrag(true)
    expect(published).toEqual([])
  })

  it('a refusal during a drag is shown at once', () => {
    const { ch, published } = channel('ready')
    previewActivity.beginDrag()
    announcePreviewRequest(ch, () => true)({ status: 'refused', reason: 'radius too large' })
    expect(published).toEqual(['refused:radius too large'])
    // the next value after a refusal shows pending again (nothing ready is on screen)
    announcePreviewRequest(ch, () => true)
    expect(published).toEqual(['refused:radius too large', 'pending'])
  })

  it('the first preview of a drag (nothing ready yet) still shows pending', () => {
    const { ch, published } = channel('idle')
    previewActivity.beginDrag()
    announcePreviewRequest(ch, () => true)({ status: 'ready' })
    expect(published).toEqual(['pending', 'ready'])
  })
})

describe('the Model screen reads only whether the card stands in (P2-31)', () => {
  function card(radius: number, needsDialog = false): RunningCard {
    return {
      kind: 'fillet', needsDialog,
      sections: [{ id: 'size', caption: 'Size', fields: [{ kind: 'number', id: 'radius', label: 'Radius', value: radius, quantity: 'length' }] }],
      setField: () => undefined, apply: () => undefined, cancel: () => undefined,
    } as RunningCard
  }
  function Dialog({ c }: { c: RunningCard }) { usePublishRunningCard(c); return null }

  it('a dragged value re-renders the dialog, not the screen; a refusal the card cannot show does', () => {
    let screenRenders = 0
    const seen: boolean[] = []
    function Screen() {
      screenRenders += 1
      const standsIn = useCardStandsIn('fillet')
      seen.push(standsIn)
      return null
    }
    render(<Screen />)
    const dialog = render(<Dialog c={card(1)} />)
    const afterOpen = screenRenders
    expect(seen[seen.length - 1]).toBe(true)
    for (let r = 2; r <= 21; r += 1) act(() => { dialog.rerender(<Dialog c={card(r / 10 + 1)} />) })
    expect(screenRenders).toBe(afterOpen)
    act(() => { dialog.rerender(<Dialog c={card(3, true)} />) })
    expect(screenRenders).toBe(afterOpen + 1)
    expect(seen[seen.length - 1]).toBe(false)
  })
})

describe('a drag picture bakes no AO on the page thread (P2-31)', () => {
  // Real-GPU release timing still showed one ~80-100 ms task per Fillet/Chamfer picture: the feature previews
  // dropped the tessellation phase, so each coarse picture baked AO on the page thread after its frame
  // (AO_SKIP_KEY is set only for phase 'coarse'). Every preview painter now passes its phase.
  it('every preview painter hands its phase to paintCachedBody', () => {
    const src = readFileSync('src/components/model3d/runtime/usePreviewPainting.ts', 'utf8')
    const calls = [...src.matchAll(/paintCachedBody\(([^)]*)\)/g)].map(m => m[1])
    expect(calls.length).toBeGreaterThanOrEqual(10)
    for (const args of calls) expect(args.split(',').map(a => a.trim())).toContain('phase')
  })
})
