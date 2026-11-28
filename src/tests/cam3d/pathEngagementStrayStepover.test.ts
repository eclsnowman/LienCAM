// P1-A3D: this regression covers the opt-in Adaptive method; keep its motion oracle unchanged.
// Fable 11-18 (routed stay-down, tray 40% refusal): the engagement gate's slab levels came from the Z of
// every measured move, stepover included. A stepover ending at an arrival standoff (floor + 0.05 mm) added a
// level of its own, so the real level under it got a 0.05 mm slab and every cut there read as a slot
// (48.5% -> 82.1% on cuts that had not changed). Levels now come from cuts and finishes; a stepover rides
// its level. Any caller can emit such a stepover, so the gate is held to it here directly.
import { describe, it, expect, afterAll, vi } from 'vitest';
import type { Box3 } from '../../cam3d/stock';
import type { CutterSpec } from '../../cam3d/kernel/types';
import type { IrMove } from '../../cam3d/ir/types';
import { measurePathEngagement } from '../../cam3d/rough/pathEngagement';

const stock: Box3 = { minX: 0, minY: 0, minZ: 0, maxX: 60, maxY: 20, maxZ: 10 };
const cutter: CutterSpec = { kind: 'flat', diameter: 6 };
const rapid = (x: number, y: number, z: number): IrMove => ({ x, y, z, t: 'rapid', role: 'rapid' });
const cut = (x: number, y: number, z: number): IrMove => ({ x, y, z, t: 'feed', role: 'cut', f: 1000 });
const plunge = (x: number, y: number, z: number): IrMove => ({ x, y, z, t: 'feed', role: 'plunge', f: 200 });

/** Two 2 mm levels, each a slot along y = 10 and a half-width pass beside it. */
function program(strayStepover: boolean): IrMove[] {
  const moves: IrMove[] = []
  for (const z of [8, 6]) {
    moves.push(rapid(-5, 10, 12), plunge(-5, 10, z), cut(55, 10, z))
    if (strayStepover && z === 8) {
      // A route that ends on the arrival standoff, 0.05 mm above the floor it just cut.
      moves.push({ x: 55, y: 10, z: 8.05, t: 'feed', role: 'stepover', f: 1000 })
    }
    moves.push(rapid(55, 10, 12), rapid(-5, 13, 12), plunge(-5, 13, z), cut(55, 13, z))
  }
  return moves
}

describe('path engagement: a stray stepover Z never changes a level\'s slab', () => {
  it('reads the same load with and without a stepover at the arrival standoff', () => {
    const plain = measurePathEngagement(program(false), stock, 0.25, cutter)
    const stray = measurePathEngagement(program(true), stock, 0.25, cutter)
    expect(plain.peakFraction).toBeGreaterThan(0.9) // the slot reads a full slot
    expect(plain.peakFraction).toBeLessThanOrEqual(1.05)
    expect(stray.peakFraction).toBeCloseTo(plain.peakFraction, 6)
    expect(stray.overCapLengthMm).toBeCloseTo(plain.overCapLengthMm, 6)
  })
})

vi.hoisted(() => { vi.stubEnv('VITE_ADAPTIVE_3D', 'new') })
afterAll(() => vi.unstubAllEnvs())
