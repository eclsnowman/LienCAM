// P2-18 (the owner 11-22 19:36Z: drag handles "slow and choppy"): while a handle is dragged the part follows at the
// kernel's own pace. The rest gate sends the latest value mid-move once no preview is computing; during the drag a
// preview paints its coarse pass only and owes the fine pass to a rest or the release.
import { afterEach, describe, expect, it } from 'vitest'
import { RestGate } from '../../../components/model3d/inview/restGate'
import { previewActivity } from '../../../components/model3d/previewActivity'
import { progressiveTessellate, type TessellatingClient } from '../../../viewport3d/progressiveTessellate'
import type { GeometryCache, CachedBody } from '../../../viewport3d/GeometryCache'
import type { BodyHandle, TessBuffers, TessQuality } from '../../../geom/geom-service'
import { COARSE_TESS_QUALITY, DISPLAY_TESS_QUALITY } from '../../../viewport3d/tessQuality'

function fakeClock() {
  let t = 0
  let next: ((t: number) => void) | null = null
  return {
    clock: {
      now: () => t,
      frame: (cb: (t: number) => void) => { next = cb; return 1 },
      cancelFrame: () => { next = null },
    },
    paint(ms = 16) { t += ms; const cb = next; next = null; cb?.(t) },
  }
}

afterEach(() => previewActivity.reset())

describe('RestGate with a kernel-idle signal (P2-18)', () => {
  it('sends the latest value while the pointer keeps moving whenever the kernel is free', () => {
    const c = fakeClock()
    let busy = false
    const gate = new RestGate(c.clock, 150, 6, () => !busy, 3)
    const sent: number[] = []
    for (let i = 1; i <= 30; i += 1) {
      gate.moved()
      gate.set(() => { sent.push(i); busy = true })
      c.paint(16)
      if (i === 12) busy = false // the first preview painted
    }
    // the first send after 3 frames, the next one only after the kernel said it was free again
    expect(sent).toEqual([3, 13])
  })

  it('never sends while a preview is computing, however long the pointer moves', () => {
    const c = fakeClock()
    const gate = new RestGate(c.clock, 150, 6, () => false, 3)
    const sent: number[] = []
    for (let i = 1; i <= 60; i += 1) { gate.moved(); gate.set(() => sent.push(i)); c.paint(16) }
    expect(sent).toEqual([])
    // a rest still sends (time AND frames), as before
    for (let f = 0; f < 12; f += 1) c.paint(16)
    expect(sent).toEqual([60])
  })

  it('a busy thread (one long frame) sends nothing even with the kernel free', () => {
    const c = fakeClock()
    const gate = new RestGate(c.clock, 150, 6, () => true, 3)
    const sent: string[] = []
    gate.moved(); gate.set(() => sent.push('x'))
    c.paint(400)
    expect(sent).toEqual([])
  })
})

describe('previewActivity (P2-18)', () => {
  it('counts running previews; a finish called twice counts once', () => {
    expect(previewActivity.idle()).toBe(true)
    const a = previewActivity.begin()
    const b = previewActivity.begin()
    a(); a()
    expect(previewActivity.idle()).toBe(false)
    b()
    expect(previewActivity.idle()).toBe(true)
  })

  it('a sent value is busy until its preview starts, or for SENT_WAIT_MS when none starts', () => {
    previewActivity.sent(1000)
    expect(previewActivity.idle(1100)).toBe(false)
    const done = previewActivity.begin()
    expect(previewActivity.idle(1200)).toBe(false)
    done()
    expect(previewActivity.idle(1300)).toBe(true)
    previewActivity.sent(2000)
    expect(previewActivity.idle(2999)).toBe(false)
    expect(previewActivity.idle(3000)).toBe(true)
  })

  it('owes a fine pass only during a drag; the latest per body; release with no new value paints it', async () => {
    const ran: string[] = []
    expect(previewActivity.deferRefine('fillet', async () => { ran.push('outside') })).toBe(false)
    previewActivity.beginDrag()
    expect(previewActivity.deferRefine('fillet', async () => { ran.push('old') })).toBe(true)
    expect(previewActivity.deferRefine('fillet', async () => { ran.push('new') })).toBe(true)
    previewActivity.endDrag(true)
    await Promise.resolve(); await Promise.resolve()
    expect(ran).toEqual(['new'])
    expect(previewActivity.dragging()).toBe(false)
  })

  it('release with a new value drops the owed pass (that value paints both passes); a stale pass is ignored', async () => {
    const ran: string[] = []
    previewActivity.beginDrag()
    previewActivity.deferRefine('extrude', async () => { ran.push('x') })
    previewActivity.endDrag(false)
    previewActivity.beginDrag()
    previewActivity.deferRefine('chamfer', async () => { throw new Error('stale') })
    previewActivity.refineNow()
    expect(previewActivity.idle()).toBe(false)
    await new Promise((r) => setTimeout(r, 0))
    expect(ran).toEqual([])
    expect(previewActivity.idle()).toBe(true)
  })
})

describe('progressiveTessellate refineLater (P2-18)', () => {
  function fakes() {
    const asked: TessQuality[] = []
    const painted: string[] = []
    const buffers = { positions: new Float32Array(9), normals: new Float32Array(9), indices: new Uint32Array([0, 1, 2]), faceIds: [], faceOffsets: new Uint32Array(0), edgeIds: [], edgeOffsets: new Uint32Array([0]), edgePositions: new Float32Array(0) } as unknown as TessBuffers
    const client: TessellatingClient = { tessellate: async (_h, q) => { asked.push(q); return buffers } }
    let n = 0
    const cache = { ingest: () => ({ id: (n += 1) } as unknown as CachedBody) } as unknown as GeometryCache
    return { asked, painted, client, cache }
  }

  it('without refineLater both passes run, as always', async () => {
    const f = fakes()
    await progressiveTessellate(f.client, f.cache, 'b', 1 as unknown as BodyHandle, (phase) => f.painted.push(phase))
    expect(f.asked).toEqual([COARSE_TESS_QUALITY, DISPLAY_TESS_QUALITY])
    expect(f.painted).toEqual(['coarse', 'display'])
  })

  it('a deferred fine pass is skipped now and paints when its job runs', async () => {
    const f = fakes()
    let job: (() => Promise<void>) | null = null
    const result = await progressiveTessellate(f.client, f.cache, 'b', 1 as unknown as BodyHandle, (phase) => f.painted.push(phase), (refine) => { job = refine; return true })
    expect(f.asked).toEqual([COARSE_TESS_QUALITY])
    expect(f.painted).toEqual(['coarse'])
    expect(result.display).toBe(result.coarse)
    await (job as unknown as () => Promise<void>)()
    expect(f.asked).toEqual([COARSE_TESS_QUALITY, DISPLAY_TESS_QUALITY])
    expect(f.painted).toEqual(['coarse', 'display'])
  })
})
