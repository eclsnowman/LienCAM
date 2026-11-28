import { OcctKernel, type ShapeHandle } from 'occt-wasm'

// A formed 3 mm channel with two inside R5 bends and three 14 mm holes.
// The boss has a nominal tapped pilot and counterbore (threads are cosmetic).
export async function channelStep(): Promise<string> {
  const k = await OcctKernel.init()
  try {
    let body = k.cut(k.makeBox(80, 120, 40), k.translate(k.makeBox(74, 122, 40), 3, -1, 3))
    body = k.getSubShapes(body, 'solid')[0]
    const bends = k.getSubShapes(body, 'edge').filter(e => {
      const b = k.getBoundingBox(e, false)
      return b.ymax - b.ymin > 119 && Math.abs(b.zmin - 3) < 1e-5 && Math.abs(b.zmax - 3) < 1e-5 && (Math.abs(b.xmin - 3) < 1e-5 || Math.abs(b.xmin - 77) < 1e-5)
    })
    body = k.fillet(body, bends, 5)
    for (const y of [20, 50, 80]) body = k.cut(body, k.translate(k.makeCylinder(7, 5), 40, y, -1))
    body = k.fuse(body, k.translate(k.makeCylinder(10, 10), 20, 100, 3))
    body = k.cut(body, k.translate(k.makeCylinder(3, 15), 20, 100, -1))
    body = k.cut(body, k.translate(k.makeCylinder(5, 4), 20, 100, 10))
    if (!k.isValid(body)) throw new Error('channel fixture is invalid')
    // Model exchange rounding: the first hole's top seam vertex is 0.2 um
    // off its analytic circle. STEP import must retain the edge tolerance.
    return k.exportStep(body).replace('(47.,20.,3.)', '(47.0002,20.,3.)')
  } finally { k[Symbol.dispose]() }
}

// The wrapper exposes no BRep_Tool edge/vertex tolerance reader. This probe
// records the actual imported BREP serialization, including stored tolerances.
export function importedBrep(k: OcctKernel, shape: ShapeHandle): string {
  return k.toBREP(shape)
}




