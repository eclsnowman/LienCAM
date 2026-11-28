// One part editor (11-02 replay of the Leadscrew edit): a sketch frames on its own drawing. A
// gentle arc fitted from a drawing (radius 11.6 m) used to measure as its whole circle's box, so
// the sketch opened tiny. Old-fail: the extent reached the circle's corners.
import { describe, expect, it } from 'vitest'
import { camSketchExtentSamples } from '../../components/model3d/runtime/sketchOutlinePaint'
import { createBlankSketch } from '../../lib/sketch/blankSketch'
import type { Sketch, SketchEntity } from '../../lib/sketch/types'

describe('sketch extent', () => {
  it('measures an arc by the arc itself, not its whole circle', () => {
    const R = 11611
    // a flat arc from (0,-30) to (0,30), bulging a hair to +x, centred far to the left
    const half = Math.asin(30 / R)
    const arc = { id: 'a', kind: 'arc', center: { x: -R, y: 0 }, radius: R, startAngle: -half, endAngle: half } as unknown as SketchEntity
    const sketch: Sketch = { ...createBlankSketch('L1', () => 'x'), entities: [arc] }
    const far = Math.max(...camSketchExtentSamples(sketch as never).map(p => Math.hypot(p.x, p.y)))
    expect(far).toBeLessThan(40)
  })
})
