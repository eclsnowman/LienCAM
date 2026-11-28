// @vitest-environment jsdom
// Owner 2026-11-08: edit fields use the shared floating-panel obstacle rule.
import { afterEach, describe, expect, it } from 'vitest'
import { isClear, placeBox, viewFurnitureRects } from '../../../components/model3d/inview/boxPlacement'

afterEach(() => { document.body.innerHTML = '' })
function box(el: Element, x: number, y: number, w: number, h: number) {
  el.getBoundingClientRect = () => ({ x, y, left: x, top: y, width: w, height: h, right: x + w, bottom: y + h }) as DOMRect
}

describe('floating workspace obstacles', () => {
  it.each([1, 1.5])('reads panels, fold tabs, rail flyouts and Show in layer pixels at zoom %s', zoom => {
    document.body.innerHTML = `<div class="ui2-cam" data-floating="true">
      <div class="ui2-panelslot"><div class="ui2-panel-rail"></div><div class="ui2-ownframe"></div><div class="ui2-panel-edge"></div><button class="ui2-panel-fold"></button></div>
      <div class="ui2-view"><div id="layer"></div><div class="ui2-overlay-right"></div></div>
    </div><div class="ui2-cam" data-floating="true"><div class="ui2-panelslot"><div id="other-workspace"></div></div></div>`
    const layer = document.getElementById('layer')!
    Reflect.set(layer, 'currentCSSZoom', zoom)
    box(layer, 0, 100 * zoom, 1920 * zoom, 900 * zoom)
    const shapes = [
      ['.ui2-panel-rail', 8, 108, 44, 280], ['.ui2-ownframe', 52, 108, 360, 600],
      ['.ui2-panel-edge', 412, 108, 20, 600], ['.ui2-panel-fold', 412, 150, 20, 20],
      ['.ui2-overlay-right', 1400, 700, 340, 280], ['#other-workspace', 0, 0, 1900, 900],
    ] as const
    for (const [selector, x, y, w, h] of shapes) box(document.querySelector(selector)!, x * zoom, y * zoom, w * zoom, h * zoom)
    expect(viewFurnitureRects(layer)).toEqual([
      { x: 8, y: 8, w: 44, h: 280 }, { x: 52, y: 8, w: 360, h: 600 },
      { x: 412, y: 50, w: 20, h: 20 }, { x: 1400, y: 600, w: 340, h: 280 },
    ])
    // A tucked flyout has no drawn box and ceases to be an obstacle.
    box(document.querySelector('.ui2-ownframe')!, 0, 0, 0, 0)
    expect(viewFurnitureRects(layer)).toHaveLength(3)
    // Owner 2026-11-09: hiding the panel also hides its children as obstacles.
    const panel = document.querySelector<HTMLElement>('.ui2-panelslot')!
    panel.style.visibility = 'hidden'
    expect(viewFurnitureRects(layer)).toEqual([{ x: 1400, y: 600, w: 340, h: 280 }])
    panel.style.visibility = 'visible'
    expect(viewFurnitureRects(layer)).toHaveLength(3)
  })

  it('moves a field off a panel larger than the local handle search', () => {
    const obstacles = { rects: [{ x: 0, y: 0, w: 420, h: 900 }], segs: [] }
    const at = placeBox({ x: 20, y: 200 }, 160, 30, { dx: -1, dy: 0 }, obstacles, { w: 1920, h: 900 })
    expect(isClear({ ...at, w: 160, h: 30 }, obstacles)).toBe(true)
    expect(at.x).toBe(423)
  })
})
