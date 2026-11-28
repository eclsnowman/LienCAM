import '../../lib/cam/operationManifest'
import { expect, it, vi } from 'vitest'
import { linkRuntime } from '../../kernel/linking/runtime'
import { planNonCuttingLink } from '../../kernel/linking/nonCuttingLink'
import { ZDexelField, maxTraverseIntrusion } from '../../cam3d/stock'
import type { IrMove } from '../../cam3d/ir/types'

it('reuses exact surface proofs within a decision and reads changed stock in the next decision', () => {
  const runtime = linkRuntime()
  const box = { minX: -5, minY: -5, minZ: -2, maxX: 15, maxY: 5, maxZ: 5 }
  const stock = ZDexelField.fromBox(box, 0.1)
  stock.top.fill(-1)
  const from = { x: 0, y: 0, z: 0 }, to = { x: 10, y: 0, z: 0 }
  const retract: IrMove[] = [
    { ...from, z: 10, t: 'rapid', role: 'rapid' },
    { ...to, z: 10, t: 'rapid', role: 'rapid' },
    { ...to, t: 'rapid', role: 'rapid' },
  ]
  const input = { from, to, stock, cutter: { kind: 'flat' as const, diameter: 2 },
    retract, retractTravelCount: 3, clearanceZ: 10,
    machine: { rapidRate: 6000, feedRate: 1000, plungeRate: 300, floorHopMm: 0.3 } }
  const original = runtime.machinedSurface
  let seen = new Set<string>(), repeats = 0
  const spy = vi.spyOn(runtime, 'machinedSurface').mockImplementation((...args) => {
    const key = JSON.stringify(args.slice(1))
    if (seen.has(key)) repeats++
    seen.add(key)
    return original(...args)
  })
  try {
    const cleared = planNonCuttingLink(input)
    expect(cleared.moves.some(m => m.z < 1)).toBe(true)
    expect(seen.size).toBeGreaterThan(0)
    const clearedScans = { unique: seen.size, repeats }
    // Public field writes are permitted between decisions. No certificate may
    // survive into a new call, even for identical endpoints and field identity.
    for (let j = 0; j < stock.ny; j++) for (let i = 0; i < stock.nx; i++) {
      const x = stock.originX + (i + 0.5) * stock.cell
      if (x > 4 && x < 6) stock.top[j * stock.nx + i] = 5
    }
    seen = new Set(); repeats = 0
    const raw = planNonCuttingLink(input)
    expect(seen.size).toBeGreaterThan(0)
    const intrusions = (moves: IrMove[]) => {
      let previous = from
      return moves.map(move => {
        const hit = maxTraverseIntrusion(stock, { x0: previous.x, y0: previous.y, z0: previous.z,
          x1: move.x, y1: move.y, z1: move.z }, input.cutter).intrusionMm
        previous = move
        return hit
      })
    }
    expect(intrusions(cleared.moves).some(hit => hit > 0), 'the old low flight now meets standing stock').toBe(true)
    expect(intrusions(raw.moves).every(hit => hit <= 1e-3), 'a new decision must read the raised barrier').toBe(true)
    console.info('P4_84_CERTIFICATE', JSON.stringify({ cleared, raw,
      scans: { cleared: clearedScans, raw: { unique: seen.size, repeats } } }))
    expect(clearedScans.repeats + repeats,
      'identical surface scans within one immutable planning decision').toBe(0)
  } finally {
    spy.mockRestore()
  }
})
