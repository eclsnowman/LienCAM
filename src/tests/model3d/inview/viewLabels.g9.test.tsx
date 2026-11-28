// @vitest-environment jsdom
//
// #515 review: in the Pocket capture the new Stock to leave box sat on the view's "Narrowest gap"
// label. An in-view value box stays clear of every label the view draws over the part (any element
// marked data-inview-label), measured from the live page each frame like the other handles' boxes,
// in the handle layer's own (unzoomed) pixels.
import { describe, expect, it } from 'vitest'
import * as placement from '../../../components/model3d/inview/boxPlacement'

type Rect = { x: number; y: number; w: number; h: number }
const api = placement as unknown as { viewLabelRects?: (host: HTMLElement) => Rect[]; gripRects?: (frame: HTMLElement) => Rect[] }
const reader = api.viewLabelRects

function stubRect(el: Element, left: number, top: number, width: number, height: number): void {
  el.getBoundingClientRect = () => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect
}
const intersects = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

function scene(zoom = 1) {
  document.body.innerHTML = ''
  const view = document.createElement('div')
  const host = document.createElement('div')
  const gap = document.createElement('span')
  gap.setAttribute('data-inview-label', '')
  gap.textContent = 'Narrowest gap 14.97 mm'
  const hidden = document.createElement('span')
  hidden.setAttribute('data-inview-label', '')
  view.append(host, gap, hidden)
  document.body.append(view)
  Reflect.set(host, 'currentCSSZoom', zoom)
  stubRect(host, 300 * zoom, 140 * zoom, 1200 * zoom, 800 * zoom)
  // the gap tag, in screen pixels: 410 px from the layer's left, 400 px down, 150 x 20
  stubRect(gap, (300 + 410) * zoom, (140 + 400) * zoom, 150 * zoom, 20 * zoom)
  stubRect(hidden, 0, 0, 0, 0)
  return host
}

describe('#515: an in-view box stays clear of the view\'s own labels', () => {
  it('reads every shown view label in the handle layer\'s pixels (none for an empty one)', () => {
    expect(reader, 'boxPlacement reads the view labels').toBeTypeOf('function')
    expect(reader!(scene())).toEqual([{ x: 410, y: 400, w: 150, h: 20 }])
  })

  it('divides once by the view\'s zoom (Auto 1.5 at 3840)', () => {
    expect(reader!(scene(1.5))).toEqual([{ x: 410, y: 400, w: 150, h: 20 }])
  })

  it('the Stock to leave box wanted on the Narrowest gap label moves off it', () => {
    const labels = reader!(scene())
    const w = 230, h = 30
    const p = placement.placeBox({ x: 400, y: 395 }, w, h, { dx: 1, dy: 0 }, { rects: labels, segs: [] }, { w: 1200, h: 800 })
    expect(intersects({ ...p, w, h }, labels[0])).toBe(false)
  })

  it('the Narrowest gap number steps off a handle\'s grip it would sit under (the grip stays on the part)', () => {
    const view = scene()
    const grip = document.createElement('div')
    grip.className = 'inview-grip'
    const away = document.createElement('div')
    away.className = 'inview-grip'
    away.style.visibility = 'hidden'
    document.body.append(grip, away)
    stubRect(grip, 300 + 400, 140 + 398, 14, 14)
    stubRect(away, 300 + 420, 140 + 400, 14, 14)
    expect(api.gripRects, 'boxPlacement reads the grips').toBeTypeOf('function')
    const grips = api.gripRects!(view)
    expect(grips).toEqual([{ x: 400, y: 398, w: 14, h: 14 }])
    const w = 150, h = 20
    const p = placement.placeBox({ x: 395, y: 396 }, w, h, { dx: 1, dy: 0 }, { rects: grips, segs: [] }, { w: 1200, h: 800 })
    expect(intersects({ ...p, w, h }, grips[0])).toBe(false)
  })
})
