// In-view handles B9: the zoom an overlay is drawn at (the New UI's shell zoom). At 3840 the shell
// is zoomed 1.5 at Auto; projectToCanvas answers in screen pixels, so handles placed with it
// unconverted landed 1.5x as far from the view's corner as the geometry they belong to.
import { describe, expect, it } from 'vitest'
import { cssZoomOf } from '../../../components/model3d/inview/cssZoom'

describe('cssZoomOf', () => {
  it('reads the browser’s effective zoom of the element', () => {
    const el = { currentCSSZoom: 1.5 } as unknown as Element
    expect(cssZoomOf(el)).toBe(1.5)
  })
  it('is 1 when the browser does not report it, or reports nonsense', () => {
    expect(cssZoomOf(null)).toBe(1)
    expect(cssZoomOf({} as Element)).toBe(1)
    expect(cssZoomOf({ currentCSSZoom: 0 } as unknown as Element)).toBe(1)
    expect(cssZoomOf({ currentCSSZoom: Number.NaN } as unknown as Element)).toBe(1)
  })
})
