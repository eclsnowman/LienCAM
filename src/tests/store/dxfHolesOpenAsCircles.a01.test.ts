// A-01 (workflow review 11-03): an imported DXF's holes must open in the part editor as real
// circles, so Dimension sizes a hole with one click and one number. The review saw them arrive as
// 21-57 line polylines with 205 coincident joints (the old per-layer Edit sketch lift). The part
// editor's first open fits them back (partEditor.liftLayer, FIRST_OPEN_FIT_MM): this pins that on
// the review's own file.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { importDXF } from '../../lib/import/dxfImporter'
import { wholeSketchOfRow } from '../../store/slices/partEditor'
import type { ImportedGeometry } from '../../types'

function mountRow(): ImportedGeometry {
  const r = importDXF(readFileSync('Sample Parts/Leadscrew_Stepper_Mount.DXF', 'utf8'))
  return {
    id: 'g', name: 'Leadscrew_Stepper_Mount', filename: 'Leadscrew_Stepper_Mount.dxf', type: 'curves_2d', format: 'dxf', loaded: true, partItemId: 'p',
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, boundingBox: r.boundingBox, layers2d: r.layers, loops: r.loops,
  } as unknown as ImportedGeometry
}

describe('A-01: a DXF opens in the part editor with its holes as circles', () => {
  const row = mountRow()
  const sketch = wholeSketchOfRow(row)!
  const layerId = (name: string) => row.layers2d!.find(l => l.name === name)!.id
  const on = (name: string) => sketch.entities.filter(e => (e as { layerId?: string }).layerId === layerId(name))

  it('every hole on the Holes layer is one circle with the drawing diameter, no lines', () => {
    const holes = on('Holes')
    expect(holes.map(e => e.kind)).toEqual(Array(7).fill('circle'))
    const diameters = holes.map(e => e.kind === 'circle' ? +(e.radius * 2).toFixed(2) : 0).sort((a, b) => a - b)
    expect(diameters).toEqual([3.2, 3.2, 3.2, 3.2, 5.05, 5.05, 9])
  })

  it('the outline keeps its arcs as arcs, and nothing needs hundreds of joints', () => {
    const outline = on('Outer Contour')
    expect(outline.filter(e => e.kind === 'arc')).toHaveLength(10)
    expect(outline.filter(e => e.kind === 'line')).toHaveLength(11)
    expect(on('Pocket').map(e => e.kind)).toEqual(['circle'])
    expect(sketch.constraints.length).toBeLessThan(40)
  })
})
