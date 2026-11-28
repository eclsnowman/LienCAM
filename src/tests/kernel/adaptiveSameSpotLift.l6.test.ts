// P1-A3D: this regression covers the opt-in Adaptive method; keep its motion oracle unchanged.
import '../../lib/cam/operationManifest'
import { it, expect, afterAll, vi } from 'vitest'
import { linkAdaptiveProgram } from '../../kernel/linking/adaptiveLinker'
import { linkRuntime } from '../../kernel/linking/runtime'
import { forEachLinearSweep } from '../../cam3d/rough/replayStock'
import type { IrMove } from '../../kernel/linking/ir'

// Spec L6 (a lift needs a reason) / L1: the 2D Adaptive sweep found eleven lifts on CommaSpiral and Kidney that
// rose 2 mm straight up and came straight back down at the same X Y before the next lead-in (moves 2848, 2881, ...).
// Nothing moved sideways, so nothing needed the height: the tool stays where it is.
it('a lift that comes straight back down where it rose is not emitted', () => {
  const bounds = { minX: -10, minY: -10, minZ: -5, maxX: 10, maxY: 10, maxZ: 0 }
  const stock = linkRuntime().stock({ stockBounds: bounds, proofResolutionMm: .05 })!
  const cutter = { kind: 'flat' as const, diameter: 4 }
  const cut = (x: number, y: number): IrMove => ({ x, y, z: -2, t: 'feed', role: 'cut', f: 1000 })
  const program: IrMove[] = [
    { x: -6, y: 0, z: 2, t: 'rapid', role: 'rapid' }, { x: -6, y: 0, z: -2, t: 'feed', role: 'plunge', f: 200 },
    cut(-3, 0), cut(0, 0),
    { x: 0, y: 0, z: 0, t: 'rapid', role: 'rapid' }, { x: 0, y: 0, z: 0, t: 'rapid', role: 'rapid' }, { x: 0, y: 0, z: -2, t: 'rapid', role: 'rapid' },
    { x: 0, y: 0, z: -2, t: 'feed', role: 'lead_in', f: 1000 }, cut(2, 0),
  ]
  const out = linkAdaptiveProgram(program, { adaptive3d: true, stock, cutter, clearanceZ: 5, materialTopZ: 0, stockProven: true, arcSagittaMm: .0005,
    machine: { rapidRate: 8000, feedRate: 1000, plungeRate: 200, floorHopMm: .3 },
    isCutting: m => m.role === 'cut' || m.role === 'plunge' || m.role === 'lead_in',
    sweeps: (a, m, visit) => forEachLinearSweep(a, m, .0005, visit) })
  const afterFirstCut = out.slice(out.findIndex(m => m.role === 'cut'))
  expect(afterFirstCut.filter(m => m.t === 'rapid'), 'rapids after the first cut').toEqual([])
  expect(afterFirstCut.at(-1)).toMatchObject({ x: 2, y: 0, z: -2 })
})

vi.hoisted(() => { vi.stubEnv('VITE_ADAPTIVE_3D', 'new') })
afterAll(() => vi.unstubAllEnvs())
