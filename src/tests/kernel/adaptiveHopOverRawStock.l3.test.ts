import '../../lib/cam/operationManifest'
import { it, expect } from 'vitest'
import { planNonCuttingLink } from '../../kernel/linking/nonCuttingLink'
import { linkRuntime } from '../../kernel/linking/runtime'
import type { IrMove } from '../../kernel/linking/ir'

// Spec L3 / LK1: travel keeps 1 mm (link_hop) over standing stock; only a hop over a floor this operation has
// already cut may keep the 0.3 mm floor hop. Adaptive links (allowLocalRoof) priced their floor-hop roof as
// 0.3 mm over the highest column under the corridor, raw stock included: the 2D Adaptive sweep found ten rapids
// crossing 15 to 44 mm of stock still at its loaded top at top + 0.301 mm (Full Suite, SquareIsland, BootL, Triangle).
it('an Adaptive hop over stock still at its loaded top keeps the 1 mm link hop', () => {
  const cell = .05, bounds = { minX: -12, minY: -6, minZ: -5, maxX: 12, maxY: 6, maxZ: 0 }
  const nx = Math.round((bounds.maxX - bounds.minX) / cell), ny = Math.round((bounds.maxY - bounds.minY) / cell)
  const topZ = new Float32Array(nx * ny).fill(-2)
  // A raw rib, x -2..2, at the stock top between two pockets already cut to Z-2.
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const x = bounds.minX + (i + .5) * cell
    if (Math.abs(x) < 2) topZ[j * nx + i] = 0
  }
  const stock = linkRuntime().stock({ remaining: { bounds, nx, ny, resolutionMm: cell, topZ, bottomZ: bounds.minZ }, proofResolutionMm: .05 })!
  const cutter = { kind: 'flat' as const, diameter: 4 }
  const machine = { rapidRate: 8000, feedRate: 800, plungeRate: 200, floorHopMm: .3 }
  const from = { x: -8, y: 0, z: -2 }, to = { x: 8, y: 0, z: -2 }, clearanceZ = 15
  const rapid = (p: { x: number; y: number; z: number }): IrMove => ({ ...p, t: 'rapid', role: 'rapid', preserveLinkGeometry: true })
  const retract: IrMove[] = [rapid({ ...from, z: clearanceZ }), rapid({ ...to, z: clearanceZ }), rapid({ ...to, z: -2 })]
  const route = planNonCuttingLink({ from, to, cutter, stock, machine, clearanceZ, materialTopZ: 0, retract, retractTravelCount: 3,
    allowLocalRoof: true, proofMarginMm: cell * Math.SQRT1_2, minimumStockGapMm: .3 })
  const moves = [...route.moves, ...retract.slice(route.resumeEntryAt)]
  let a = from, crossing = Infinity
  for (const b of moves) {
    // Lateral travel whose cutter footprint reaches over the rib.
    if ((a.x !== b.x || a.y !== b.y) && Math.min(a.x, b.x) < 2 + 2 && Math.max(a.x, b.x) > -2 - 2) crossing = Math.min(crossing, a.z, b.z)
    a = b
  }
  expect(crossing, 'lowest travel over the raw rib').toBeGreaterThanOrEqual(1 - 1e-9)
})
