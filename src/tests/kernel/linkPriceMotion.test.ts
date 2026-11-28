// Architect 11-13: the shared link pricer prices travel through a real motion
// model (trapezoid, 1000 mm/s^2 per axis with no machine profile, the
// machine's own rapid rates). Owner 11-13:
// validated against the simulator. A retract-and-return priced by the link
// pricer lands within 15% of the simulator's run time for the same G-code.
import { describe, expect, it } from 'vitest'
import '../../lib/cam/rasterLinkRuntime'
import { linkRuntime } from '../../kernel/linking/runtime'
import { createSampleMachine } from '../../lib/machine/sampleMachine'
import { textProgramRunEstimate } from '../../lib/machine/programRunEstimate'
import { createDefaultAxisDefinition, machineVelocityCaps, type MachineConfig } from '../../types'
import { machineCutTimeMotion } from '../../lib/simulation/machineCutTimeMotion'
import { estimateRuntimeMs } from '../../lib/cam/runtime'
import { irToToolpathMoves } from '../../cam3d/ir/toToolpathMoves'
import type { IrMove } from '../../kernel/linking/ir'
import { planNonCuttingLink } from '../../kernel/linking/nonCuttingLink'
import { chooseFasterLinkRefinements } from '../../kernel/linking/timeChoice'
import { postProgram, UCCNC_CONFIG } from '../../lib/post'
import { makeOp, makeTool, makeWcs } from '../post/helpers'
import { resolveFeedrates } from '../../lib/cam/feedrates'
import { ZDexelField } from '../../cam3d/stock'

const ACCEL = 1000, XY = 5000, Z = 3000
const sample = createSampleMachine()
const MACHINE: MachineConfig = {
  ...sample,
  rapidRate: XY,
  axisLimits: undefined,
  controllerDefinition: {
    ...(sample.controllerDefinition ?? {}),
    axes: (['X', 'Y', 'Z'] as const).map(axis => ({ axis, acceleration: ACCEL, maxVelocity: axis === 'Z' ? Z : XY })),
    settings: [],
  } as unknown as MachineConfig['controllerDefinition'],
}
const facts = { rapidRate: XY, feedRate: 1200, plungeRate: 420, maxVelocityMmMin: { x: XY, y: XY, z: Z } }

describe('link pricer motion model', () => {
  it('prices a retract-and-return within 15% of the simulator', () => {
    // The engagement-pocket wall step's retract: up 4.2, across 9.9, down 4.2.
    const from = { x: 29.61, y: 45.65, z: 12.1 }
    const route = [{ ...from, z: 16.3 }, { x: 35.12, y: 37.42, z: 16.3 }, { x: 35.12, y: 37.42, z: 12.1 }]
    const priced = linkRuntime().price(from, route.map(p => ({ ...p, t: 'rapid' as const, role: 'rapid' as const })), facts)
    const text = ['G21 G90 G54', ...route.map(p => `G0 X${p.x} Y${p.y} Z${p.z}`)].join('\n')
    const simulated = textProgramRunEstimate(text, MACHINE, { dialect: 'grbl', sessionWcs: 'G54', initialPosition: from })!.totalMs
    console.log(`[link price] priced ${priced.toFixed(1)} ms, simulator ${simulated.toFixed(1)} ms`)
    expect(Math.abs(priced - simulated) / simulated).toBeLessThanOrEqual(0.15)
  })
})

// Architect 11-13: one acceleration default, in one place, read by the link pricer and the
// time estimate alike; the machine's own axis acceleration overrides it axis by axis.
describe('shared acceleration default', () => {
  it('the estimate and the link pricer use the same default, and the machine overrides it', async () => {
    const { DEFAULT_AXIS_ACCELERATION_MM_S2 } = await import('../../types')
    const { machineCutTimeMotion } = await import('../../lib/simulation/machineCutTimeMotion')
    const kernel = await import('../../kernel/estimators/time/machineMotion')
    expect(createDefaultAxisDefinition('Z').acceleration).toBe(DEFAULT_AXIS_ACCELERATION_MM_S2)
    const bare = { controller: 'uccnc' } as never
    const d = DEFAULT_AXIS_ACCELERATION_MM_S2
    expect(machineCutTimeMotion(bare)?.axisAccelerations).toEqual({ x: d, y: d, z: d })
    expect(kernel.machineCutTimeMotion(bare)?.axisAccelerations).toEqual({ x: d, y: d, z: d })
    const stated = { controller: 'uccnc', controllerDefinition: { axes: [{ axis: 'X', acceleration: 400 }] } } as never
    expect(machineCutTimeMotion(stated)?.axisAccelerations).toEqual({ x: 400, y: d, z: d })
    expect(kernel.machineCutTimeMotion(stated)?.axisAccelerations).toEqual({ x: 400, y: d, z: d })
    const from = { x: 0, y: 0, z: 0 }
    const arcs: IrMove[] = [{ x: 1, y: 1, z: 0, t: 'arc', role: 'link', i: 0, j: 1, cw: false, f: 5000 },
      { x: 0, y: 2, z: 0, t: 'arc', role: 'link', i: -1, j: 0, cw: false, f: 5000 }]
    const path = irToToolpathMoves({ moves: [{ ...from, t: 'rapid' }, ...arcs], meta: { strategyId: 'test', cutterId: 'test' } })
    expect(linkRuntime().price(from, arcs, { rapidRate: 5000, feedRate: 1200, plungeRate: 420 }))
      .toBeCloseTo(estimateRuntimeMs(path, 5000, 5000, 1200, machineCutTimeMotion(bare)), 8)
  })
})

// Owner 2026-11-13 P1-T: prove the actual shared planner's emitted feed and price.
it('clamps a steep F5000 G1 link to the machine Z max and prices the posted feed', () => {
  const machine = { ...sample, rapidRate: 5000, controllerDefinition: undefined }
  const caps = machineVelocityCaps(machine)
  const motion = machineCutTimeMotion(machine)!
  const facts = { rapidRate: 5000, feedRate: 5000, plungeRate: 420, maxVelocityMmMin: caps, motion }
  const from = { x: 0, y: 0, z: 20 }, to = { x: 1, y: 0, z: 0 }
  const route = planNonCuttingLink({ from, to, cutter: { kind: 'flat', diameter: 2 }, clearanceZ: 20,
    machine: facts, preserveRetract: true, retractTravelCount: 1, materialTopZ: -1, allowLocalRoof: true,
    stock: ZDexelField.fromBox({ minX: -5, minY: -5, minZ: -5, maxX: 5, maxY: 5, maxZ: -1 }, .1),
    retract: [{ ...to, t: 'feed', role: 'link', f: 5000 }] })
  expect(route.moves).toHaveLength(1)
  const feed = route.moves[0].f!
  const moves = irToToolpathMoves({ moves: [{ ...from, t: 'rapid' }, ...route.moves],
    meta: { strategyId: 'test', cutterId: 'test' } })
  const tool=makeTool(),op=makeOp({toolpathMoves:moves})
  const posted=postProgram({machine,setup:{wcs:makeWcs(),operations:[{op,tool,moves,
    feeds:resolveFeedrates(tool,op.feedrateOverride,5000),spindle:{rpm:12000,dir:'cw'},coolant:'none'}]}},UCCNC_CONFIG)
  expect(posted.ok,JSON.stringify(posted.diagnostics)).toBe(true)
  const line=posted.gcode.split('\n').find(line=>/G1 X1\b/.test(line))!
  const postedFeed = Number(line.match(/F([0-9.]+)/)![1])
  expect(postedFeed * 20 / Math.hypot(1, 20)).toBeLessThanOrEqual(3000)
  expect(feed).toBeLessThan(5000)
  const path = irToToolpathMoves({ moves: [{ ...from, t: 'rapid' }, { ...route.moves[0], f: postedFeed }],
    meta: { strategyId: 'test', cutterId: 'test' } })
  expect(route.emittedTimeMs).toBeCloseTo(estimateRuntimeMs(path, 5000, 5000, 5000, motion), 6)
})

it('rejects an arc refinement that wins alone but slows the complete operation at its joins', () => {
  const p = (x: number, y: number, role: 'link' | 'cut' = 'link'): IrMove => ({ x, y, z: 0, t: 'feed', role, f: 5000 })
  const from = p(0, 0, 'cut'), end = p(1, 1)
  const original = [p(1.3575747215328247, 1.4686697639207642), end]
  const arcs: IrMove[] = [
    { x: .89973639833055, y: .010973062864616856, z: 0, t: 'arc', role: 'link', i: .44437177444138715, j: .45616593113867915, cw: false, f: 5000 },
    { ...end, t: 'arc', i: -.5701282569564908, j: .5573929565075996, cw: false },
  ]
  const machine = { rapidRate: 5000, feedRate: 5000, plungeRate: 300 }
  const runtime = linkRuntime()
  expect(runtime.price(from, arcs, machine)).toBeLessThan(runtime.price(from, original, machine))
  const program = [p(-7.163061830035246, 6.977861077657832, 'cut'), from, ...original,
    p(-4.41350076775231, 9.407972968411897, 'cut')]
  const changed = [...program.slice(0, 2), ...arcs, ...program.slice(4)]
  const time = (moves: IrMove[]) => runtime.price(moves[0], moves.slice(1), machine)
  expect(time(changed)).toBeGreaterThan(time(program))
  const selected = chooseFasterLinkRefinements(program, [{ start: 2, end: 4, moves: arcs }], machine)
  expect(selected).toEqual(program)
  expect(time(selected)).toBeLessThanOrEqual(time(program))
})
