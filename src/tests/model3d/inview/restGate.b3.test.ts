// In-view handles B3: the rest gate runs a drag's costly preview only once the pointer rests (time
// AND painted frames), or on release; latest wins.
import { describe, expect, it } from 'vitest'
import { RestGate } from '../../../components/model3d/inview/restGate'

function fakeClock() {
  let t = 0
  let next: ((t: number) => void) | null = null
  return {
    clock: {
      now: () => t,
      frame: (cb: (t: number) => void) => { next = cb; return 1 },
      cancelFrame: () => { next = null },
    },
    /** Paint one frame `ms` after the last. */
    paint(ms = 16) { t += ms; const cb = next; next = null; cb?.(t) },
    advance(ms: number) { t += ms },
  }
}

describe('RestGate (B3)', () => {
  it('runs nothing while the pointer keeps moving, then the latest job once it rests', () => {
    const c = fakeClock()
    const gate = new RestGate(c.clock, 150, 6)
    const ran: number[] = []
    for (let i = 1; i <= 30; i += 1) {
      gate.moved()
      gate.set(() => ran.push(i))
      c.paint(16)
    }
    expect(ran).toEqual([])
    for (let f = 0; f < 12; f += 1) c.paint(16)
    expect(ran).toEqual([30])
    expect(gate.waiting).toBe(false)
  })

  it('a busy thread (time passes, no frames painted) is not a rest', () => {
    const c = fakeClock()
    const gate = new RestGate(c.clock, 150, 6)
    const ran: string[] = []
    gate.moved()
    gate.set(() => ran.push('x'))
    c.paint(400) // one long frame: 400 ms, but only one frame
    expect(ran).toEqual([])
  })

  it('release flushes the waiting job at once; cancel drops it', () => {
    const c = fakeClock()
    const gate = new RestGate(c.clock, 150, 6)
    const ran: string[] = []
    gate.moved(); gate.set(() => ran.push('a'))
    gate.flush()
    expect(ran).toEqual(['a'])
    gate.moved(); gate.set(() => ran.push('b'))
    gate.cancel()
    for (let f = 0; f < 20; f += 1) c.paint(16)
    expect(ran).toEqual(['a'])
  })
})
