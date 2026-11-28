import { describe, it, expect } from 'vitest'
import { VoxelSimulator, type VoxelSimTool } from '../../lib/simulation/VoxelSimulator'
import { HeightmapSimulator } from '../../lib/simulation/HeightmapSimulator'
import { keyframeFillSlice, startKeyframeFill, type Keyframe, type KeyframeFillHost, type KeyframeFillState } from '../../lib/simulation/keyframeFill'

// P4-12 (issue #1587): the scrub keyframe ring is filled in the background on a
// SHADOW simulator after load, so a first forward jump starts from a keyframe
// near its target instead of from frame 0. Proof: every background keyframe is
// byte-identical to the field a straight playthrough reaches at that frame, the
// fill lands on the same indices the panel's lazy capture uses, it never touches
// the live field, it waits while the panel is busy and resumes from a keyframe
// the panel captured meanwhile, and it stops when superseded.

const MOVES = 400
const TOOL: VoxelSimTool = { type: 'flat_end_mill', diameter: 4 }
const PTS = Array.from({ length: MOVES + 1 }, (_, i) => {
  const row = Math.floor(i / 20), col = i % 20
  return { x: 2 + (row % 2 === 0 ? col : 19 - col) * 1.8, y: 2 + row, z: 5 - (i % 7) * 0.3 }
})
// Frame fi is PTS[fi] -> PTS[fi+1] (frame indices 0..MOVES-1, like the panel).
const FRAMES = MOVES

const newVoxel = () => new VoxelSimulator({ x0: 0, y0: 0, z0: 0, x1: 40, y1: 40, z1: 10 }, 1, 1_000_000)
const carveVoxel = (sim: VoxelSimulator, fi: number) => sim.sweepMove(PTS[fi], PTS[fi + 1], TOOL)

function straight(target: number): Float32Array {
  const sim = newVoxel()
  for (let fi = 0; fi <= target; fi++) carveVoxel(sim, fi)
  return sim.snapshot()
}

const diff = (a: Float32Array, b: Float32Array) => {
  expect(a.length).toBe(b.length)
  let d = 0
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) d++
  return d
}

function hostFor(opts: { interval: number; maxKeyframes: number; busy?: () => boolean; alive?: () => boolean }) {
  const live = newVoxel()
  const baseline = live.snapshot()
  const shadow = newVoxel()
  shadow.field.data.fill(123) // proves the fill seeds the shadow from the ring, not from its own state
  const ring: Keyframe[] = [{ idx: -1, snap: baseline }]
  let next = opts.interval
  const host: KeyframeFillHost = {
    frameCount: FRAMES,
    ring: () => ring,
    nextIdx: () => next,
    setNextIdx: (n) => { next = n },
    interval: opts.interval,
    maxKeyframes: opts.maxKeyframes,
    restore: (s) => shadow.restore(s),
    carve: (fi) => carveVoxel(shadow, fi),
    snapshot: () => shadow.snapshot(),
    busy: opts.busy ?? (() => false),
    alive: opts.alive ?? (() => true),
  }
  return { host, ring, live, baseline, getNext: () => next, setNext: (n: number) => { next = n } }
}

const drain = (host: KeyframeFillHost, state: KeyframeFillState, budgetMoves = 37) => {
  let calls = 0
  // A fake clock that expires after `budgetMoves` carves per slice (deterministic chunking).
  while (true) {
    let n = 0
    const more = keyframeFillSlice(host, state, 1, () => (++n >= budgetMoves ? 2 : 0))
    calls++
    if (!more) return calls
  }
}

describe('P4-12 background keyframe fill', () => {
  it('fills the ring at the lazy-capture indices, each byte-identical to a straight playthrough', () => {
    const { host, ring, live, baseline } = hostFor({ interval: 50, maxKeyframes: 8 })
    const state: KeyframeFillState = { shadowAt: -2, done: false }
    const slices = drain(host, state)
    expect(slices).toBeGreaterThan(1) // really chunked
    expect(ring.map(k => k.idx)).toEqual([-1, 50, 100, 150, 200, 250, 300, 350])
    for (const kf of ring.slice(1)) expect(diff(kf.snap, straight(kf.idx)), `kf ${kf.idx}`).toBe(0)
    // The live field the viewport shows is untouched.
    expect(diff(live.snapshot(), baseline)).toBe(0)
  })

  it('a seek after the fill restores a near keyframe and lands byte-identical', () => {
    const { host, ring } = hostFor({ interval: 50, maxKeyframes: 8 })
    drain(host, { shadowAt: -2, done: false })
    const target = 377
    const kf = [...ring].reverse().find(k => k.idx <= target)!
    expect(target - kf.idx).toBeLessThanOrEqual(50)
    const sim = newVoxel()
    sim.restore(kf.snap)
    for (let fi = kf.idx + 1; fi <= target; fi++) carveVoxel(sim, fi)
    expect(diff(sim.snapshot(), straight(target))).toBe(0)
  })

  it('resumes from a keyframe the panel captured meanwhile, still byte-identical', () => {
    const { host, ring, setNext } = hostFor({ interval: 50, maxKeyframes: 8 })
    const state: KeyframeFillState = { shadowAt: -2, done: false }
    let n = 0
    keyframeFillSlice(host, state, 1, () => (++n >= 70 ? 2 : 0)) // shadow at 69, ring [-1, 50]
    expect(ring.map(k => k.idx)).toEqual([-1, 50])
    // The panel's own settle carved on to 230, capturing 100, 150, 200 lazily.
    for (const idx of [100, 150, 200]) ring.push({ idx, snap: straight(idx) })
    setNext(250)
    drain(host, state)
    expect(ring.map(k => k.idx)).toEqual([-1, 50, 100, 150, 200, 250, 300, 350])
    for (const kf of ring.slice(5)) expect(diff(kf.snap, straight(kf.idx)), `kf ${kf.idx}`).toBe(0)
  })

  it('waits while the panel is busy and stops for good when superseded', () => {
    let busy = true, alive = true
    const idle: Array<(d: number) => void> = []
    const later: Array<() => void> = []
    const { host, ring } = hostFor({ interval: 50, maxKeyframes: 8, busy: () => busy, alive: () => alive })
    const { state } = startKeyframeFill(host, { idle: (s) => idle.push(s), later: (fn) => later.push(fn) })
    idle.shift()!(Infinity)
    expect(ring.length).toBe(1) // busy: nothing carved
    expect(later.length).toBe(1)
    busy = false
    later.shift()!()
    idle.shift()!(performance.now() + 2) // short slice
    expect(state.shadowAt).toBeGreaterThanOrEqual(0)
    alive = false
    while (idle.length) idle.shift()!(Infinity)
    expect(state.done).toBe(true)
    expect(ring.length).toBeLessThan(8)
  })

  it('pump runs a slice on demand, even while the background would wait (a settle borrowing its slot)', () => {
    const idle: Array<(d: number) => void> = []
    const { host, ring } = hostFor({ interval: 50, maxKeyframes: 8, busy: () => true })
    const fill = startKeyframeFill(host, { idle: (s) => idle.push(s), later: () => {} })
    fill.pump(Infinity)
    expect(fill.state.done).toBe(true)
    expect(ring.map(k => k.idx)).toEqual([-1, 50, 100, 150, 200, 250, 300, 350])
    for (const kf of ring.slice(1)) expect(diff(kf.snap, straight(kf.idx)), `kf ${kf.idx}`).toBe(0)
  })

  it('P4-24: a superseded fill calls onStop at once (frees the shadow) and never onDone', () => {
    let alive = true
    const idle: Array<(d: number) => void> = []
    const { host } = hostFor({ interval: 50, maxKeyframes: 8, alive: () => alive })
    let done = 0, stopped = 0
    const fill = startKeyframeFill(host, { idle: (s) => idle.push(s), later: () => {} }, () => { done++ }, () => { stopped++ })
    idle.shift()!(performance.now() + 1) // a short first slice
    expect(stopped).toBe(0)
    alive = false
    while (idle.length) idle.shift()!(Infinity) // the next tick sees it superseded
    fill.pump(Infinity) // a settle pumping a stale fill does nothing more
    expect(fill.state.done).toBe(true)
    expect(stopped).toBe(1)
    expect(done).toBe(0)
  })

  it('P4-24: a filled ring calls onDone then onStop, once each', () => {
    const idle: Array<(d: number) => void> = []
    const { host } = hostFor({ interval: 50, maxKeyframes: 8 })
    const order: string[] = []
    const fill = startKeyframeFill(host, { idle: (s) => idle.push(s), later: () => {} }, () => order.push('done'), () => order.push('stop'))
    while (idle.length) idle.shift()!(Infinity)
    fill.pump(Infinity)
    expect(order).toEqual(['done', 'stop'])
  })

  it('works on the heightmap engine too (the snapshot is the heights array)', () => {
    const make = () => new HeightmapSimulator(0, 0, 40, 40, 10, 0, 0.5)
    const carve = (sim: HeightmapSimulator, fi: number) => {
      const a = PTS[fi], b = PTS[fi + 1]
      sim.sweepMoveWithProfile(a.x, a.y, a.z, b.x, b.y, b.z, 2, () => 0)
    }
    const shadow = make()
    const ring: Keyframe[] = [{ idx: -1, snap: make().snapshot() }]
    let next = 64
    const host: KeyframeFillHost = {
      frameCount: FRAMES, ring: () => ring, nextIdx: () => next, setNextIdx: (v) => { next = v },
      interval: 64, maxKeyframes: 48,
      restore: (s) => shadow.restore(s), carve: (fi) => carve(shadow, fi), snapshot: () => shadow.snapshot(),
      busy: () => false, alive: () => true,
    }
    drain(host, { shadowAt: -2, done: false })
    expect(ring.map(k => k.idx)).toEqual([-1, 64, 128, 192, 256, 320, 384])
    for (const kf of ring.slice(1)) {
      const ref = make()
      for (let fi = 0; fi <= kf.idx; fi++) carve(ref, fi)
      expect(diff(kf.snap, ref.snapshot()), `kf ${kf.idx}`).toBe(0)
    }
  })
})
