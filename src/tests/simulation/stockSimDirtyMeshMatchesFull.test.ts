// Stock-sim plan P4-10: playback re-meshes and uploads only the cells a tick changed.
// The gate: after every step of a scripted playback (moves, a ball tool, the bounded
// prefix rollback, keyframe restores, border cuts, an idle tick, a huge tick), the
// partially updated viewport buffers AND what a GPU would hold after the partial
// uploads are byte-identical to a fresh whole rebuild from the same heights.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { CNCViewport, camUnionDepthExtent } from '../../lib/viewport/CNCViewport'
import { HeightmapSimulator } from '../../lib/simulation/HeightmapSimulator'

interface Harness {
  initStockSim: CNCViewport['initStockSim']
  updateStockSimHeights: CNCViewport['updateStockSimHeights']
  stockSimGeometry: THREE.BufferGeometry | null
}

const W = 40, H = 30, TOP = 10, BOT = 0, CELL = 0.5

function makeVp(): Harness {
  const vp = Object.create(CNCViewport.prototype)
  const scene = new THREE.Scene()
  const stockGroup = new THREE.Group()
  scene.add(stockGroup)
  Object.assign(vp, {
    scene, stockGroup,
    fixedStockBoxes: new Map<string, THREE.Group>(), carvedStockGroups: new Map<string, THREE.Group>(),
    stockVisibleRequested: true, partGroups: new Map<string, THREE.Group>(), partEdgePositions: new Map<string, Float32Array>(),
    materialBaselines: new Map<THREE.MeshStandardMaterial, unknown>(), partInteractionOutlines: new Map<string, THREE.Object3D>(),
    brepHighlights: new Map<string, THREE.Object3D>(), brepHoverObj: null, brepHoverKey: null,
    _stockBounds: { min: new THREE.Vector3(0, 0, BOT), max: new THREE.Vector3(W, H, TOP) },
    currentShadingMode: 'shaded-edges', stockSimOpacity: 1,
    stockSimGroup: null, stockSimGeometry: null, stockSimSurfaceMesh: null, stockSimEdgeMesh: null,
    stockSimLayout: null, stockSimNx: 0, stockSimNy: 0,
    voxelSimGroup: null, voxelSimTexture: null, voxelSimMaterial: null, voxelSimMesh: null,
  })
  return vp as Harness
}

function attrs(vp: Harness): [THREE.BufferAttribute, THREE.BufferAttribute] {
  const g = vp.stockSimGeometry!
  return [g.attributes.position as THREE.BufferAttribute, g.attributes.normal as THREE.BufferAttribute]
}

/** What the GPU holds: three uploads the update ranges when there are any, else everything. */
class GpuCopy {
  readonly pos: Float32Array
  readonly nrm: Float32Array
  uploadedFloats = 0
  /** bufferSubData calls the last upload made (one per range, or one whole). */
  uploadCalls = 0
  partial = false
  constructor(vp: Harness) {
    const [p, n] = attrs(vp)
    this.pos = new Float32Array(p.array.length)
    this.nrm = new Float32Array(n.array.length)
  }
  upload(vp: Harness): void {
    this.uploadedFloats = 0
    this.uploadCalls = 0
    this.partial = attrs(vp)[0].updateRanges.length > 0
    for (const [attr, dst] of [[attrs(vp)[0], this.pos], [attrs(vp)[1], this.nrm]] as const) {
      const src = attr.array as Float32Array
      if (attr.updateRanges.length === 0) { dst.set(src); this.uploadedFloats += src.length; this.uploadCalls++ }
      for (const r of attr.updateRanges) { dst.set(src.subarray(r.start, r.start + r.count), r.start); this.uploadedFloats += r.count; this.uploadCalls++ }
      attr.clearUpdateRanges()
    }
  }
}

function bytes(a: Float32Array): Buffer { return Buffer.from(a.buffer, a.byteOffset, a.byteLength) }

function expectMatchesWholeRebuild(vp: Harness, gpu: GpuCopy, heights: Float32Array, step: string): void {
  const fresh = makeVp()
  fresh.initStockSim(CELL)
  fresh.updateStockSimHeights(heights)
  const [fp, fn] = attrs(fresh)
  const [p, n] = attrs(vp)
  // Compare as bytes, so a -0 or a NaN pattern counts as a difference too.
  expect(bytes(p.array as Float32Array).equals(bytes(fp.array as Float32Array)), `${step}: positions`).toBe(true)
  expect(bytes(n.array as Float32Array).equals(bytes(fn.array as Float32Array)), `${step}: normals`).toBe(true)
  expect(bytes(gpu.pos).equals(bytes(fp.array as Float32Array)), `${step}: uploaded positions`).toBe(true)
  expect(bytes(gpu.nrm).equals(bytes(fn.array as Float32Array)), `${step}: uploaded normals`).toBe(true)
  // The kept bounding box (the camera depth fit reads it without rescanning) holds every vertex.
  const exact = new THREE.Box3().setFromBufferAttribute(fp)
  const kept = vp.stockSimGeometry!.boundingBox
  expect(kept !== null && kept.containsBox(exact), `${step}: bounding box covers the stock`).toBe(true)
}

// Small deterministic generator, so a failure names a reproducible step.
function rng(seed: number): () => number {
  let s = seed >>> 0
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32 }
}

const ball = (r: number) => (d: number) => r - Math.sqrt(Math.max(0, r * r - d * d))

describe('P4-10 heightmap display: partial update == whole rebuild', () => {
  it('stays byte-identical over a scripted playback with prefix rollbacks and keyframe restores', () => {
    const vp = makeVp()
    const bounds = vp.initStockSim(CELL)!
    expect(bounds.nx * bounds.ny).toBe(80 * 60)
    const sim = new HeightmapSimulator(0, 0, W, H, TOP, BOT, CELL)
    const gpu = new GpuCopy(vp)
    const sync = (step: string) => {
      vp.updateStockSimHeights(sim.heights, sim.takeDirty())
      gpu.upload(vp)
      expectMatchesWholeRebuild(vp, gpu, sim.heights, step)
    }
    sync('baseline')

    const rand = rng(1541)
    let x = 20, y = 15
    const keyframes: Float32Array[] = [sim.snapshot()]
    let prefixRollback: (() => void) | null = null
    let partialUploads = 0
    for (let tick = 0; tick < 160; tick++) {
      // Drop the previous tick's partial move, as seekCarve does.
      prefixRollback?.()
      prefixRollback = null
      const kind = tick % 23 === 22 ? 'keyframe' : tick % 31 === 30 ? 'idle' : tick % 47 === 46 ? 'huge' : 'move'
      if (kind === 'keyframe') {
        sim.restore(keyframes[Math.floor(rand() * keyframes.length)])
      } else if (kind === 'huge') {
        // A face pass over most of the stock: the viewport takes the whole path.
        for (let yy = 1; yy < H - 1; yy += 2) sim.sweepMove(0, yy, TOP - 0.3 - rand(), W, yy, TOP - 0.3, 1.5)
      } else if (kind === 'move') {
        // One or two completed moves, the last near the borders now and then.
        for (let m = 0; m < 1 + Math.floor(rand() * 2); m++) {
          const nx = tick % 9 === 0 ? (rand() < 0.5 ? 0.2 : W - 0.2) : Math.max(0, Math.min(W, x + (rand() - 0.5) * 8))
          const ny = tick % 11 === 0 ? (rand() < 0.5 ? 0.2 : H - 0.2) : Math.max(0, Math.min(H, y + (rand() - 0.5) * 8))
          const z = TOP - 0.5 - rand() * 6
          if (rand() < 0.5) sim.sweepMove(x, y, z, nx, ny, z - rand(), 3)
          else sim.sweepMoveWithProfile(x, y, z, nx, ny, z, 3, ball(3))
          x = nx; y = ny
        }
        if (tick % 5 === 0) keyframes.push(sim.snapshot())
        // The active move's elapsed prefix, with the bounded rollback captured before sync.
        const base = sim.snapshot()
        const tx = Math.max(0, Math.min(W, x + (rand() - 0.5) * 6)), ty = Math.max(0, Math.min(H, y + (rand() - 0.5) * 6))
        sim.sweepMoveWithProfile(x, y, TOP - 4, tx, ty, TOP - 5, 3, ball(3))
        const box = sim.peekDirty()
        prefixRollback = () => sim.restore(base, box)
      }
      sync(`tick ${tick} (${kind})`)
      if (kind === 'move' && gpu.partial) partialUploads++
    }
    // The point of it: ordinary ticks really did take the partial path.
    // (On this small 80 x 60 grid a D6 tick plus its rollback often spans a third of it.)
    expect(partialUploads).toBeGreaterThan(40)
  })

  // #1581 review: a whole update and a partial one before the next draw. three sends the whole
  // array only while the range list is empty, so the partial's ranges must not replace the
  // whole upload. The GPU copy after ONE upload must equal a whole rebuild.
  it('two updates before one draw still leave the GPU with the whole picture', () => {
    const vp = makeVp()
    vp.initStockSim(CELL)
    const sim = new HeightmapSimulator(0, 0, W, H, TOP, BOT, CELL)
    const gpu = new GpuCopy(vp)
    vp.updateStockSimHeights(sim.heights, sim.takeDirty())
    gpu.upload(vp)
    const base = sim.snapshot()
    sim.sweepMove(4, 4, TOP - 2, 30, 20, TOP - 2, 3)
    vp.updateStockSimHeights(sim.heights, sim.takeDirty())
    gpu.upload(vp)
    // 1. Keyframe restore ('all'), then a move, one draw.
    sim.restore(base)
    vp.updateStockSimHeights(sim.heights, sim.takeDirty())
    sim.sweepMove(10, 25, TOP - 1, 14, 25, TOP - 1, 2)
    vp.updateStockSimHeights(sim.heights, sim.takeDirty())
    gpu.upload(vp)
    expectMatchesWholeRebuild(vp, gpu, sim.heights, 'restore then move')
    // 2. A huge tick (whole path), then a move, one draw.
    for (let yy = 1; yy < H - 1; yy += 2) sim.sweepMove(0, yy, TOP - 3, W, yy, TOP - 3, 1.5)
    vp.updateStockSimHeights(sim.heights, sim.takeDirty())
    sim.sweepMove(20, 5, TOP - 5, 22, 8, TOP - 5, 2)
    vp.updateStockSimHeights(sim.heights, sim.takeDirty())
    gpu.upload(vp)
    expectMatchesWholeRebuild(vp, gpu, sim.heights, 'huge then move')
    // 3. 'all', then an idle tick (nothing changed), one draw.
    sim.restore(base)
    vp.updateStockSimHeights(sim.heights, sim.takeDirty())
    vp.updateStockSimHeights(sim.heights, sim.takeDirty())
    gpu.upload(vp)
    expectMatchesWholeRebuild(vp, gpu, sim.heights, 'all then idle')
  })

  it('the camera depth fit does not rescan the stock every tick (#1581: 29% of a frame on the shop PC)', () => {
    const vp = makeVp()
    vp.initStockSim(CELL)
    const sim = new HeightmapSimulator(0, 0, W, H, TOP, BOT, CELL)
    vp.updateStockSimHeights(sim.heights, sim.takeDirty())
    const geo = vp.stockSimGeometry!
    const mesh = new THREE.Mesh(geo)
    mesh.updateMatrixWorld()
    let rescans = 0
    const compute = geo.computeBoundingBox.bind(geo)
    geo.computeBoundingBox = () => { rescans++; compute() }
    const union = new THREE.Box3(), v = new THREE.Vector3()
    for (let tick = 0; tick < 20; tick++) {
      sim.sweepMove(5 + tick, 10, TOP - 1 - tick * 0.2, 6 + tick, 12, TOP - 1 - tick * 0.2, 2)
      vp.updateStockSimHeights(sim.heights, sim.takeDirty())
      union.makeEmpty()
      expect(camUnionDepthExtent(union, mesh, v)).toBe('some')
    }
    expect(rescans).toBe(0)
    // Grow-only box, so it still covers the uncut top and the deepest cut.
    expect(union.max.z).toBeGreaterThanOrEqual(TOP)
    expect(union.min.z).toBeLessThanOrEqual(BOT)
  })

  // #1581 regression guard, no GPU needed: real playback ticks (the panel's prefix rollback,
  // then the whole elapsed prefix re-carved) on the shop PC's fixture-plate grid (405 x 292 at
  // 0.309 mm), D6 at 1000 mm/min and 60 frames a second, along X, along Y and diagonally.
  // 35baa2672 sent 34 MB a frame here (merged ranges over the whole buffer); a diagonal's
  // box alone covered most of the grid. Budget per tick: 1.5 MB and 400 buffer writes.
  it('a playback tick on the 120k-cell grid sends at most 1.5 MB in at most 400 writes', () => {
    const vp = makeVp()
    const SW = 125, SH = 90, C = 0.309
    ;(vp as unknown as { _stockBounds: unknown })._stockBounds = { min: new THREE.Vector3(0, 0, 0), max: new THREE.Vector3(SW, SH, 12) }
    vp.initStockSim(C)
    const sim = new HeightmapSimulator(0, 0, SW, SH, 12, 0, C)
    const gpu = new GpuCopy(vp)
    vp.updateStockSimHeights(sim.heights, sim.takeDirty())
    gpu.upload(vp)
    const step = 1000 / 60 / 60 // mm per frame at 1000 mm/min
    const moves: Array<[number, number, number, number]> = [[5, 20, 120, 20], [100, 5, 100, 85], [10, 10, 115, 80]]
    let worstBytes = 0, worstCalls = 0, ticks = 0
    for (const [ax, ay, bx, by] of moves) {
      const len = Math.hypot(bx - ax, by - ay)
      let rollback: (() => void) | null = null
      for (let d = step; d < len; d += step * 7) {
        rollback?.()
        const base = sim.snapshot()
        const t = d / len
        sim.sweepMoveWithProfile(ax, ay, 9, bx, by, 9, 3, ball(3), undefined, undefined, t)
        const box = sim.peekDirty()
        rollback = () => sim.restore(base, box)
        vp.updateStockSimHeights(sim.heights, sim.takeDirty())
        gpu.upload(vp)
        worstBytes = Math.max(worstBytes, gpu.uploadedFloats * 4)
        worstCalls = Math.max(worstCalls, gpu.uploadCalls)
        ticks++
      }
      rollback?.()
      sim.sweepMoveWithProfile(ax, ay, 9, bx, by, 9, 3, ball(3))
      vp.updateStockSimHeights(sim.heights, sim.takeDirty())
      gpu.upload(vp)
    }
    // eslint-disable-next-line no-console
    console.log(`P4-10 tick budget: ${ticks} ticks, worst ${(worstBytes / 1e6).toFixed(2)} MB in ${worstCalls} writes (whole buffers ${(attrs(vp)[0].array.length * 8 / 1e6).toFixed(1)} MB)`)
    expect(worstBytes).toBeLessThan(1.5e6)
    expect(worstCalls).toBeLessThanOrEqual(400)
  })

  it('marks every changed cell dirty, and restores a box without touching the rest', () => {
    const sim = new HeightmapSimulator(0, 0, W, H, TOP, BOT, CELL)
    expect(sim.takeDirty()).toBe('all')
    expect(sim.takeDirty()).toBeNull()
    const before = sim.snapshot()
    sim.sweepMoveWithProfile(5, 5, TOP - 2, 12, 9, TOP - 3, 2, ball(2))
    const box = sim.peekDirty()
    expect(box).not.toBeNull()
    expect(box).not.toBe('all')
    const b = box as { ix0: number; ix1: number; iy0: number; iy1: number }
    for (let i = 0; i < sim.heights.length; i++) {
      if (sim.heights[i] === before[i]) continue
      const ix = i % sim.nx, iy = Math.floor(i / sim.nx)
      expect(ix >= b.ix0 && ix <= b.ix1 && iy >= b.iy0 && iy <= b.iy1, `cell ${ix},${iy} outside the box`).toBe(true)
    }
    // A move that stays above the stock writes nothing.
    sim.takeDirty()
    sim.sweepMove(0, 0, TOP + 1, W, H, TOP + 1, 3)
    expect(sim.takeDirty()).toBeNull()
    // Bounded restore puts the box back and leaves the cells outside it alone.
    const carved = sim.snapshot()
    sim.restore(before, b)
    expect(bytes(sim.heights).equals(bytes(before))).toBe(true)
    // Handed over: only cells that differ from the last hand-over, inside the same box.
    expect(sim.takeDirty()).toMatchObject({ ix0: b.ix0, ix1: b.ix1, iy0: b.iy0, iy1: b.iy1 })
    sim.restore(carved)
    expect(sim.takeDirty()).toBe('all')
  })

  it('a D6 tick on a 120k-cell grid uploads under 2% of the vertices', () => {
    const vp = makeVp()
    // 200 x 150 mm at 0.5 mm = 400 x 300 = 120k cells, the heightmap's budget.
    ;(vp as unknown as { _stockBounds: unknown })._stockBounds = { min: new THREE.Vector3(0, 0, 0), max: new THREE.Vector3(200, 150, 25) }
    vp.initStockSim(CELL)
    const sim = new HeightmapSimulator(0, 0, 200, 150, 25, 0, CELL)
    const gpu = new GpuCopy(vp)
    vp.updateStockSimHeights(sim.heights, sim.takeDirty())
    gpu.upload(vp)
    sim.sweepMove(100, 75, 20, 101, 75, 20, 3)
    vp.updateStockSimHeights(sim.heights, sim.takeDirty())
    gpu.upload(vp)
    const total = attrs(vp)[0].array.length + attrs(vp)[1].array.length
    expect(gpu.uploadedFloats / total).toBeLessThan(0.02)
  })
})
