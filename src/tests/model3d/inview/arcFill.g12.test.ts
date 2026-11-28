// G12: the in-view angle arc is an SVG polyline, and SVG fills an open polyline black unless told
// otherwise. A full-turn Revolve arc closed into an ellipse and painted the inside of the ring
// black. Every in-view guide line is stroke-only.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const css = readFileSync('src/components/model3d/inview/inview.css', 'utf8')
const tsx = readFileSync('src/components/model3d/inview/InViewHandles.tsx', 'utf8')

describe('in-view guide lines are never filled (G12)', () => {
  it('the arrow-line rule says fill: none', () => {
    const rule = /\.inview-arrow-line\s*\{([^}]*)\}/.exec(css)
    expect(rule?.[1]).toMatch(/fill:\s*none/)
  })
  it('the angle arc polyline carries the arrow-line class', () => {
    expect(tsx).toMatch(/<polyline[^>]*className="inview-arrow-line inview-arrow-arc"/)
  })
})
