import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { loadOcctModel, _resetOcctModelForTest, type OcctModelModule } from '../../lib/cam/geometry/occt/model/loader'
import { uniqueSubshapes, indexSubshapes } from '../../lib/cam/geometry/occt/model/core'
import { planarFaceLoops } from '../../lib/cam/geometry/occt/model/derive'
import type { TopoDS_Shape, TopAbs_ShapeEnum } from '../../lib/cam/geometry/occt/model/vendor/occt-model.js'

Object.assign(globalThis, { require: createRequire(import.meta.url), __dirname: fileURLToPath(new URL('.', import.meta.url)), __filename: fileURLToPath(import.meta.url) })
let oc: OcctModelModule
let shape: TopoDS_Shape
beforeAll(async () => {
  _resetOcctModelForTest()
  oc = await loadOcctModel({ wasmBinary: readFileSync(new URL('../../lib/cam/geometry/occt/model/vendor/occt-model.wasm', import.meta.url)) })
  oc.FS.writeFile('/p5-1.step', readFileSync(new URL('../../../test_fixtures/brep/fix_block_pocket.step', import.meta.url)))
  const reader = new oc.STEPControl_Reader_1()
  const progress = new oc.Message_ProgressRange_1()
  try {
    expect(reader.ReadFile('/p5-1.step')).toBe(oc.IFSelect_ReturnStatus.IFSelect_RetDone)
    expect(reader.TransferRoots(progress)).toBeGreaterThan(0)
    shape = reader.OneShape()
  } finally {
    progress.delete()
    reader.delete()
    oc.FS.unlink('/p5-1.step')
  }
}, 60_000)
afterAll(() => shape?.delete())

it('the bound indexed map preserves the saved first-encounter edge indices', () => {
  const map = new oc.TopTools_IndexedMapOfShape_1()
  map.delete() // Construction itself failed before NCollection_BaseMap was bound.
  const edges = uniqueSubshapes(oc, shape, oc.TopAbs_ShapeEnum.TopAbs_EDGE as TopAbs_ShapeEnum)
  const reference: TopoDS_Shape[] = []
  const explorer = new oc.TopExp_Explorer_2(shape, oc.TopAbs_ShapeEnum.TopAbs_EDGE as TopAbs_ShapeEnum, oc.TopAbs_ShapeEnum.TopAbs_SHAPE as TopAbs_ShapeEnum)
  try {
    for (; explorer.More(); explorer.Next()) {
      const edge = explorer.Current()
      if (reference.some(previous => previous.IsSame(edge))) edge.delete()
      else reference.push(edge)
    }
    expect(edges).toHaveLength(48)
    expect(reference).toHaveLength(edges.length)
    expect(edges.every((edge, index) => edge.IsSame(reference[index]))).toBe(true)
  } finally {
    explorer.delete()
    for (const edge of [...edges, ...reference]) edge.delete()
  }
})

it('the bound wire explorer derives the rounded pocket and reversed island boundary', () => {
  expect(typeof oc.BRepTools_WireExplorer_3).toBe('function')
  const { faces, edges } = indexSubshapes(oc, shape)
  try {
    const floorIndex = faces.findIndex(face => {
      const surface = new oc.BRepAdaptor_Surface_2(face, true)
      try {
        if (surface.GetType() !== oc.GeomAbs_SurfaceType.GeomAbs_Plane) return false
        const plane = surface.Plane()
        const location = plane.Location()
        const axis = plane.Axis()
        const direction = axis.Direction()
        try { return Math.abs(location.Z() - 12) < 1e-6 && Math.abs(Math.abs(direction.Z()) - 1) < 1e-6 }
        finally { direction.delete(); axis.delete(); location.delete(); plane.delete() }
      } finally { surface.delete() }
    })
    expect(floorIndex).toBeGreaterThanOrEqual(0)
    const { loops } = planarFaceLoops(oc, shape, floorIndex)
    expect(loops.map(loop => [loop.type, loop.closed])).toEqual([['contour', true], ['hole', true]])
    expect(Math.abs(loops[0].area - (1500 - (4 - Math.PI) * 36))).toBeLessThan(1)
    expect(loops[1].area).toBeCloseTo(96, 6)
    for (const loop of loops) {
      const signed = loop.points.reduce((area, point, index, points) => {
        const next = points[(index + 1) % points.length]
        return area + point.x * next.y - next.x * point.y
      }, 0)
      expect(signed > 0).toBe(loop.type === 'contour')
    }
  } finally {
    for (const subshape of [...faces, ...edges]) subshape.delete()
  }
})
