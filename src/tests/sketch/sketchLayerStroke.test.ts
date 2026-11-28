import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { Line2 } from 'three/examples/jsm/lines/Line2.js'
import { SketchLayer, SKETCH_COLORS } from '../../lib/sketch/sketcher/sketchLayer'
import type { Sketch } from '../../lib/sketch/types'

const sketch = (): Sketch => ({
  id: 'stroke-policy', layers: [], currentLayerId: '', entities: [
    { id: 'line', kind: 'line', construction: false, start: { x: 0, y: 0 }, end: { x: 10, y: 10 } },
    { id: 'circle', kind: 'circle', construction: false, center: { x: 5, y: 5 }, radius: 3 },
    { id: 'construction', kind: 'line', construction: true, start: { x: 0, y: 10 }, end: { x: 10, y: 0 } },
    { id: 'point', kind: 'point', construction: false, at: { x: 1, y: 2 } },
  ], constraints: [{ id: 'fixed-circle', kind: 'fix', entityId: 'circle' }], dimensions: [], solveStatus: null,
})
const view = (selectedIds: string[] = []) => ({ selectedIds: new Set(selectedIds), glyphsVisible: false })

// Owner 2026-11-10: plain 1.5 px, full opacity, on top; preserve definition/construction/selection colours.
describe('SketchLayer approved 1.5 px stroke', () => {
  it('uses screen-space curves while preserving semantic colours and point sizes', () => {
    const layer = new SketchLayer()
    layer.update(sketch(), view())
    for (const id of ['line', 'circle', 'construction']) {
      const line = layer.group.getObjectByName(id) as Line2
      expect(line).toBeInstanceOf(Line2)
      expect(line.material.linewidth).toBe(1.5)
      expect(line.material.opacity).toBe(1)
      expect(line.material.depthTest).toBe(false)
      expect(line.material.depthWrite).toBe(false)
      expect(line.material.worldUnits).toBe(false)
    }
    const colour = (id: string) => (layer.group.getObjectByName(id) as Line2).material.color.getHex()
    expect(colour('line')).toBe(SKETCH_COLORS.underDefined)
    expect(colour('circle')).toBe(SKETCH_COLORS.fullyDefined)
    expect(colour('construction')).toBe(new THREE.Color(SKETCH_COLORS.underDefined).lerp(new THREE.Color(SKETCH_COLORS.background), 0.45).getHex())
    expect(layer.group.renderOrder).toBeGreaterThanOrEqual(1000)
    const points = layer.group.children.filter((o): o is THREE.Points => o instanceof THREE.Points)
    expect(points.map(o => (o.material as THREE.PointsMaterial).size)).toEqual([8, 10, 7])
    layer.update(sketch(), view(['line']))
    expect(colour('line')).toBe(SKETCH_COLORS.selected)
    layer.dispose()
  })

  it('keeps construction dash lengths in screen pixels after zoom', () => {
    const layer = new SketchLayer()
    layer.update(sketch(), view())
    layer.group.visible = true
    layer.onFrame(0.5, 1600, 1000)
    const line = layer.group.getObjectByName('construction') as Line2
    expect(line.material.dashed).toBe(true)
    expect(line.material.dashSize).toBe(6)
    expect(line.material.gapSize).toBe(4)
    expect(line.material.dashScale).toBe(2)
    layer.onFrame(0.25, 800, 600)
    expect(line.material.dashScale).toBe(4)
    expect(line.material.linewidth).toBe(1.5)
    layer.dispose()
  })
})
