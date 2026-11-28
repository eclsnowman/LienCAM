import { expect, it } from 'vitest'
import type { OcctModelModule } from '../../lib/cam/geometry/occt/model/loader'
import { ModelCoreError } from '../../lib/cam/geometry/occt/model/core'
import { planarFaceLoops } from '../../lib/cam/geometry/occt/model/derive'
import type { TopoDS_Shape } from '../../lib/cam/geometry/occt/model/vendor/occt-model.js'

type P3 = [number, number, number]
const disposable = { delete() {} }

// CONTROL: the model kernel exposes no raw topology builder, and STEP transfer
// repairs a figure-eight into separate faces. Model the documented WireExplorer
// early-stop contract here; real-kernel indexing and winding stay covered by
// kernelBindings.p5-1 and the saved import fingerprints in wo3047.
it('refuses a figure-eight wire when traversal returns only its first closed triangle', () => {
  class Shape {
    kind: string
    children: Shape[]
    points: P3[]
    constructor(kind: string, children: Shape[] = [], points: P3[] = []) {
      this.kind = kind
      this.children = children
      this.points = points
    }
    IsSame(other: Shape) { return this === other }
    delete() {}
  }
  // One wire, two triangular lobes sharing (0,0,0); all six edges belong to it.
  const origin: P3 = [0, 0, 0]
  const vertices: P3[] = [origin, [10, 0, 0], [10, 10, 0], origin, [-20, 0, 0], [-20, -20, 0], origin]
  const edges = vertices.slice(0, -1).map((point, i) => new Shape('edge', [], [point, vertices[i + 1]]))
  const wire = new Shape('wire', edges)
  const face = new Shape('face', [wire])
  const subshapes = (root: Shape, kind: string): Shape[] => [
    ...(root.kind === kind ? [root] : []), ...root.children.flatMap(child => subshapes(child, kind)),
  ]
  class ShapeMap {
    items: Shape[] = []
    Size() { return this.items.length }
    FindKey(index: number) { return this.items[index - 1] }
    delete() {}
  }
  class Explorer {
    index = 0
    readonly edges: Shape[]
    constructor(root: Shape) { this.edges = subshapes(root, 'edge') }
    More() { return this.index < this.edges.length }
    Next() { this.index++ }
    Current() { return this.edges[this.index] }
    Orientation() { return 'forward' }
    delete() {}
  }
  class WireExplorer extends Explorer {
    // The first sub-loop closes, but the kernel cannot order the remaining lobe.
    More() { return this.index < 3 }
  }
  const oc = {
    TopAbs_ShapeEnum: { TopAbs_FACE: 'face', TopAbs_EDGE: 'edge', TopAbs_WIRE: 'wire', TopAbs_SHAPE: 'shape' },
    TopAbs_Orientation: { TopAbs_REVERSED: 'reversed' },
    GeomAbs_SurfaceType: { GeomAbs_Plane: 'plane' },
    TopTools_IndexedMapOfShape_1: ShapeMap,
    TopExp: { MapShapes_1(root: Shape, kind: string, map: ShapeMap) { map.items = subshapes(root, kind) } },
    TopoDS: { Face_1: (s: Shape) => s, Edge_1: (s: Shape) => s, Wire_1: (s: Shape) => s },
    BRepTools: { OuterWire: () => wire },
    TopExp_Explorer_2: Explorer,
    BRepTools_WireExplorer_3: WireExplorer,
    BRep_Tool: { Degenerated: () => false },
    BRepAdaptor_Surface_2: class {
      GetType() { return 'plane' }
      Plane() { return { ...disposable,
        Axis: () => ({ ...disposable, Direction: () => ({ ...disposable, Z: () => 1 }) }),
        Location: () => ({ ...disposable, Z: () => 0 }),
      } }
      delete() {}
    },
    BRepAdaptor_Curve_2: class {
      edge: Shape
      constructor(edge: Shape) { this.edge = edge }
      delete() {}
    },
    GCPnts_TangentialDeflection_2: class {
      curve: { edge: Shape }
      constructor(curve: { edge: Shape }) { this.curve = curve }
      NbPoints() { return this.curve.edge.points.length }
      Value(index: number) {
        const p = this.curve.edge.points[index - 1]
        return { ...disposable, X: () => p[0], Y: () => p[1], Z: () => p[2] }
      }
      delete() {}
    },
  } as unknown as OcctModelModule

  let outcome: unknown
  try { outcome = planarFaceLoops(oc, face as unknown as TopoDS_Shape, 0) }
  catch (error) { outcome = error }
  expect(outcome).toMatchObject({
    name: 'ModelCoreError', where: 'derive-face-loops',
    message: 'Cannot use this face for a 2D operation: its boundary could not be followed completely. ' +
      'No partial boundary was used. (face 0: boundary wire traversal visited 3 of 6 edges)',
  })
  expect(outcome).toBeInstanceOf(ModelCoreError)
})
