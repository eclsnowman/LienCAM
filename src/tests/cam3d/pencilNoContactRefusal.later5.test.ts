import { expect, it } from 'vitest'

import type { CutterHandle, GeometryKernel, GridSpec, MeshHandle } from '../../cam3d/kernel/types'
import { probeSeedBelow } from '../../cam3d/kernel/dropClassify'
import { pencilFinish } from '../../cam3d/strategies/pencil'

// LATER-5 (rule 11): Knob Pencil on the B-rep model traced one ridge on the cutter's outer
// silhouette, where no sample touches the part, and was refused as "removed by the finish-depth
// limit". The refusal must say which happened. A one-cell band on a flat surface is the ridge.
function spineKernel(touches: boolean): GeometryKernel {
  return {
    name: 'later5-spine',
    uploadMesh: () => 1 as MeshHandle,
    releaseMesh: () => {},
    makeCutter: () => 1 as CutterHandle,
    releaseCutter: () => {},
    async dropGrid(_m: MeshHandle, _c: CutterHandle, g: GridSpec, opts?: { surfaceZ?: Float64Array }) {
      const raw = new Float64Array(g.nx * g.ny)
      opts?.surfaceZ?.fill(0)
      for (let y = 1; y <= g.ny - 2; y++) raw[y * g.nx + 2] = 1
      return raw
    },
    // A miss comes back at the probe seed; a touch at z = 0, under the floor below.
    async dropPoints(_m: MeshHandle, _c: CutterHandle, xy: Float64Array, zSeed: number) {
      return new Float64Array(xy.length / 2).fill(touches ? 0 : zSeed)
    },
    async dropPath(_m: MeshHandle, _c: CutterHandle, xy: Float64Array) {
      return new Float64Array(xy.length / 2)
    },
  }
}

const refusal = async (touches: boolean) => {
  try {
    await pencilFinish(spineKernel(touches), {
      mesh: 1 as MeshHandle, cutter: { kind: 'ball', diameter: 2 }, tolerance: 0.05, minFinishZ: 5,
      direction: 'climb', xyBounds: { minX: 0, minY: 0, maxX: 0.4, maxY: 40 },
      heights: { clearanceZ: 20, retractZ: 15, feedZ: 2 }, zSeed: -10,
    })
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
  return 'generated'
}

it('says no corner touches the part when no ridge sample has contact, and keeps the depth refusal otherwise', async () => {
  expect(probeSeedBelow(-10)).toBeLessThan(-10)
  expect(await refusal(false)).toContain('no concave corner on the part is sharper than the cutter')
  expect(await refusal(true)).toContain('removed by the finish-depth limit')
})
