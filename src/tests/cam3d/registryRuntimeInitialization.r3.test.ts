import { expect, it, vi } from 'vitest'

it.each(['guard-first', 'manifest-first'] as const)('registry runtime accepts a clear return and refuses stock after %s import', async order => {
  vi.resetModules()
  if (order === 'guard-first') await import('../../cam3d/rough/traverseSafety')
  const { planNonCuttingLink } = await import('../../lib/cam/operationManifest')
  const { ZDexelField } = await import('../../cam3d/stock')
  const { linkRuntime } = await import('../../kernel/linking/runtime')
  if (process.env.X64_R3_RUNTIME_WITNESS) {
    const { appendFileSync } = await import('node:fs')
    appendFileSync(process.env.X64_R3_RUNTIME_WITNESS, JSON.stringify({ order,
      tolerance: String(linkRuntime().intrusionToleranceMm),
      floorHopType: typeof linkRuntime().floorHop, cuttingType: typeof linkRuntime().isCutting }) + '\n')
  }
  const stock = ZDexelField.fromBox({ minX: 0, minY: 0, minZ: 0, maxX: 20, maxY: 20, maxZ: 10 }, 0.5)
  const from = { x: 5, y: 5, z: 12 }
  const make = (z: number) => {
    const to = { x: 15, y: 15, z }
    return { from, to, stock, cutter: { kind: 'flat' as const, diameter: 2 }, clearanceZ: 15,
      retract: [{ ...from, z: 15, t: 'rapid' as const, role: 'rapid' as const },
        { ...to, z: 15, t: 'rapid' as const, role: 'rapid' as const },
        { ...to, t: 'rapid' as const, role: 'rapid' as const }], retractTravelCount: 3,
      machine: { rapidRate: 2000, feedRate: 500, plungeRate: 200, floorHopMm: 0.3 } }
  }
  expect(() => planNonCuttingLink(make(12))).not.toThrow()
  expect(() => planNonCuttingLink(make(9))).toThrow(/retract entry crosses remaining stock/)
}, 120_000)
