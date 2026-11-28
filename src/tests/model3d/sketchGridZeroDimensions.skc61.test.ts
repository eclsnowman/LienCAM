import { afterEach, describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { buildPlaneGrid } from '../../components/model3d/sceneRuntime'
import { BASE_PLANE_FRAMES } from '../../components/model3d/workbench/basePlanes'
import { buildFloorGridGlyph, FLOOR_GRID_LINE_ALPHA, FLOOR_GRID_TOKEN } from '../../components/model3d/workbench/genesisGlyphs'
import { asNumber } from '../../theme/viewportColors'
import { sketchSessionStore } from '../../components/model3d/workbench/sketchSessionStore'
import {
  WORKBENCH_AXIS_X_ENTITY_ID,
  WORKBENCH_AXIS_Y_ENTITY_ID,
} from '../../components/model3d/workbench/workbenchOriginAnchor'
import { createBlankSketch } from '../../lib/sketch/blankSketch'

afterEach(() => {
  sketchSessionStore.__reset()
})

describe('P2-24 sketch grid matches the floor grid', () => {
  it('uses the floor grid colour token and its line opacity', () => {
    const grid = buildPlaneGrid(BASE_PLANE_FRAMES.xy, 10, 200).children[0] as THREE.GridHelper
    const floorMesh = buildFloorGridGlyph().children[0] as THREE.Mesh
    const floorColor = (floorMesh.material as THREE.ShaderMaterial).uniforms.uColor.value as THREE.Color
    const colors = grid.geometry.getAttribute('color')
    const expected = new THREE.Color(asNumber(FLOOR_GRID_TOKEN))
    expect(floorColor.getHex()).toBe(expected.getHex())
    expect(new THREE.Color(colors.getX(0), colors.getY(0), colors.getZ(0)).getHex()).toBe(expected.getHex())
    expect((grid.material as THREE.LineBasicMaterial).opacity).toBe(FLOOR_GRID_LINE_ALPHA)
  })
})

describe('SKC-61 zero-dimension Model sketch grid', () => {
  it('keeps the full grid and real axes without two solid accent rays', () => {
    const persisted = createBlankSketch('workbench', () => 'skc61-zero-dimensions')
    expect(persisted.dimensions).toEqual([])

    sketchSessionStore.begin('sketch3d:skc61', BASE_PLANE_FRAMES.xy, persisted)
    const live = sketchSessionStore.getState().sketch
    expect(live?.dimensions).toEqual([])
    expect(live?.entities.map((entity) => entity.id)).toEqual(expect.arrayContaining([
      WORKBENCH_AXIS_X_ENTITY_ID,
      WORKBENCH_AXIS_Y_ENTITY_ID,
    ]))

    const group = buildPlaneGrid(BASE_PLANE_FRAMES.xy, 25, 200)
    const grid = group.children[0] as THREE.GridHelper
    // P2-24 re-pin: the 0.08 package guide opacity left the sketch grid invisible; it now
    // follows the floor grid (see the P2-24 test below).
    const material = grid.material as THREE.LineBasicMaterial
    expect(material.opacity).toBe(FLOOR_GRID_LINE_ALPHA)
    expect(material.transparent).toBe(true)
    expect(material.depthWrite).toBe(false)
    const positions = grid.geometry.getAttribute('position')
    const colors = grid.geometry.getAttribute('color')

    // 8 divisions -> 9 lines per direction -> 18 full-span grid segments.
    expect(positions.count).toBe(36)
    const segmentColors = Array.from({ length: positions.count / 2 }, (_, segment) => {
      const vertex = segment * 2
      return [colors.getX(vertex), colors.getY(vertex), colors.getZ(vertex)]
        .map((value) => Number(value.toFixed(6)))
        .join(',')
    })
    expect(new Set(segmentColors)).toEqual(new Set([segmentColors[0]]))
  })
})
