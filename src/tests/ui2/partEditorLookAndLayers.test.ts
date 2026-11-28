// One part editor (11-02): the reworked part-editor look and the sketch layer properties.
// Old-fail: on ui/m2-team before this batch the floor grid did not exist, the planes crossed through
// the origin (negative corners), and a layer had no reference role (a reference layer still baked).
import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import * as glyphs from '../../components/model3d/workbench/genesisGlyphs'
import { BASE_PLANE_XY_NODE_ID, BASE_PLANE_XZ_NODE_ID, BASE_PLANE_YZ_NODE_ID } from '../../doc'
import { addSketchLayer, bakeSketchLayers, makeSketchLayer, setSketchLayerProps } from '../../lib/sketch/layers'
import { createBlankSketch } from '../../lib/sketch/blankSketch'
import type { Sketch } from '../../lib/sketch/types'

describe('part editor look', () => {
  it('has a floor grid at Z 0 that a pick never hits, under the toggle id floor:XY', () => {
    const g = glyphs as { FLOOR_GRID_ID?: string; buildFloorGridGlyph?: () => THREE.Object3D }
    expect(g.FLOOR_GRID_ID).toBe('floor:XY')
    expect(typeof g.buildFloorGridGlyph).toBe('function')
    const floor = g.buildFloorGridGlyph!()
    expect(floor.userData.floorGrid).toBe(true)
    const hits: THREE.Intersection[] = []
    floor.updateMatrixWorld(true)
    const ray = new THREE.Raycaster(new THREE.Vector3(5, 5, 50), new THREE.Vector3(0, 0, -1))
    floor.traverse(o => o.raycast(ray, hits))
    expect(hits).toHaveLength(0)
  })

  it('draws each origin plane in the positive corner of its axes, one corner on the origin', () => {
    for (const id of [BASE_PLANE_XY_NODE_ID, BASE_PLANE_XZ_NODE_ID, BASE_PLANE_YZ_NODE_ID]) {
      const glyph = glyphs.buildGenesisGlyph(id, 'ambient')!
      const pts: THREE.Vector3[] = []
      glyph.traverse(o => {
        if (!(o instanceof THREE.LineLoop)) return
        const pos = (o.geometry as THREE.BufferGeometry).getAttribute('position')
        for (let k = 0; k < pos.count; k++) pts.push(new THREE.Vector3(pos.getX(k), pos.getY(k), pos.getZ(k)))
      })
      expect(pts).toHaveLength(4)
      for (const p of pts) for (const c of [p.x, p.y, p.z]) expect(c).toBeGreaterThanOrEqual(-1e-9)
      expect(pts.some(p => p.length() < 1e-9)).toBe(true)
      glyphs.disposeGenesisGlyph(glyph)
    }
  })
})

describe('construction planes keep their centre and facing', () => {
  it('a construction plane glyph is centred on its origin and its fill faces the frame normal, flipped too', () => {
    for (const nz of [1, -1]) {
      const frame = { origin: { x: 5, y: 5, z: 12 }, normal: { x: 0, y: 0, z: nz }, xDir: { x: 1, y: 0, z: 0 } }
      const glyph = glyphs.buildReferencePlaneGlyph('rp', frame, 'P1', 'emphasis')
      let fill: THREE.Mesh | undefined
      glyph.traverse(o => { if (o instanceof THREE.Mesh && o.userData.planeLabel === undefined) fill = o })
      const pos = (fill!.geometry as THREE.BufferGeometry).getAttribute('position')
      const a = new THREE.Vector3().fromBufferAttribute(pos, 0)
      const b = new THREE.Vector3().fromBufferAttribute(pos, 1)
      const c = new THREE.Vector3().fromBufferAttribute(pos, 2)
      const n = new THREE.Vector3().crossVectors(b.clone().sub(a), c.clone().sub(a)).normalize()
      expect(n.z).toBeCloseTo(nz, 6)
      const box = new THREE.Box3().setFromBufferAttribute(pos as THREE.BufferAttribute)
      const mid = box.getCenter(new THREE.Vector3())
      expect([mid.x, mid.y, mid.z]).toEqual([5, 5, 12])
      glyphs.disposeGenesisGlyph(glyph)
    }
  })
})

describe('sketch layer properties', () => {
  const twoLayers = (): Sketch => {
    const s = createBlankSketch('cut', () => 'x', 'Cut')
    const r = addSketchLayer(s, makeSketchLayer('ref', 'Notes'))
    if (!r.ok) throw new Error(r.message)
    return r.sketch
  }

  it('sets a layer to Reference and a line weight', () => {
    const r = setSketchLayerProps(twoLayers(), 'ref', { reference: true, lineWeight: 3 })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const layer = r.sketch.layers.find(l => l.id === 'ref')!
    expect(layer.reference).toBe(true)
    expect(layer.lineWeight).toBe(3)
  })

  it('a Reference layer bakes nothing, so it never reaches Toolpath', () => {
    const r = setSketchLayerProps(twoLayers(), 'ref', { reference: true })
    if (!r.ok) throw new Error(r.message)
    expect(bakeSketchLayers(r.sketch).map(b => b.layer.id)).toEqual(['cut'])
  })
})
