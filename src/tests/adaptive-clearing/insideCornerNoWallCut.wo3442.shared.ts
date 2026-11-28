import { expect } from 'vitest'
import type { Project, ToolpathMove } from '../../types'
import { defaultACParams, defaultHeights, defaultPasses, defaultLinking } from '../../kernel/parameterDefaults'
import { smartHeightAuthorityFixture } from '../helpers/smartHeightAuthorityFixture'
import { alpha3Chains, alpha3Tools } from '../benchmark/alpha3Registry'
import { chainScene, planChain } from '../benchmark/chainRunner'
import { adaptiveQualityOracle, polygonArea, type Region, type QualityLevel } from '../benchmark/adaptiveQualityOracle.wo3226'
import { effectiveMoveRole, isStockCuttingRole } from '../../lib/heights/moveRoles'
import { postProgram, GRBL_CONFIG } from '../../lib/post'
import { resolveFeedrates } from '../../lib/cam/feedrates'
import { resolveSpindle, resolveCoolant } from '../../lib/post/resolve'
import { makeMachine, makeOp, makeTool, makeWcs } from '../post/helpers'

// WO-3442 planning, shared by the three files that check the inside-corner wall property.
// The fixtures and the two chain groups are planned in separate files so each runs on its own
// worker with its own 240 s deadline, not one worker with their sum. Nothing is planned or
// asserted less than before; only the posted-program and move hashes, which no assertion read
// since the test prune, are no longer computed.
export const box = (x: number, y: number, w: number, h: number) => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }]
const round = Array.from({ length: 128 }, (_, i) => ({ x: 20 + 5 * Math.cos(i * Math.PI / 64), y: 20 + 5 * Math.sin(i * Math.PI / 64) }))
export const fixtures: { id: string; region: Region; analyticArea: number }[] = [
  { id: 'rectangle', region: { outer: box(0, 0, 60, 40), islands: [] }, analyticArea: 2400 },
  { id: 'inside-corner', region: { outer: [[0, 0], [60, 0], [60, 20], [30, 20], [30, 40], [0, 40]].map(([x, y]) => ({ x, y })), islands: [] }, analyticArea: 1800 },
  { id: 'islands', region: { outer: box(0, 0, 60, 40), islands: [round, box(38, 15, 10, 10)] }, analyticArea: 2300 - Math.PI * 25 },
  { id: 'neck', region: { outer: [[0, 0], [25, 0], [25, 15.8], [35, 15.8], [35, 0], [60, 0], [60, 40], [35, 40], [35, 24.2], [25, 24.2], [25, 40], [0, 40]].map(([x, y]) => ({ x, y })), islands: [] }, analyticArea: 2084 },
]
/** Every planned program must still post through the production GRBL post (the live check the old hash helper made). */
export function expectPosts(moves: ToolpathMove[], diameter = 6): void {
  const machine = makeMachine()
  const tool = makeTool({ id: 't1', name: 'Flat', type: 'flat_end_mill', diameter, toolNumber: 1 })
  const op = makeOp({ id: 'adaptive', name: 'Adaptive', type: 'adaptive_clearing_2d', toolId: tool.id, status: 'ready', toolpathMoves: moves })
  const posted = postProgram({ machine, setup: { wcs: makeWcs(), operations: [{ op, tool, moves,
    feeds: resolveFeedrates(tool, op.feedrateOverride, machine.rapidRate), spindle: resolveSpindle(op, tool, machine), coolant: resolveCoolant(tool, machine),
  }] } }, GRBL_CONFIG)
  expect(posted.ok, JSON.stringify(posted.diagnostics)).toBe(true)
}

export type Row = { fixture: string; levels: QualityLevel[]; moves: ToolpathMove[] }

export async function planFixtures(): Promise<Row[]> {
  const rows: Row[] = []
  const base = alpha3Chains().find(c => c.id === 'engagement-pocket-adaptive_clearing_2d-default')!
  for (const fixture of fixtures) {
    const scene = await chainScene({ ...base, steps: base.steps.slice(0, 1) })
    const setup = scene.setups[0]
    const loops = [fixture.region.outer, ...fixture.region.islands].map((points, i) => ({
      id: `${scene.geometryId}~${i}`, type: i ? 'hole' as const : 'contour' as const,
      closed: true, points, area: polygonArea(points), layerId: 'benchmark',
    }))
    const geometry = { ...scene.geometry, loops, boundingBox: {
      min: { x: 0, y: 0, z: -6 }, max: { x: 60, y: 40, z: 0 },
      size: { x: 60, y: 40, z: 6 }, center: { x: 30, y: 20, z: -3 },
    } }
    const stock = { ...scene.physicalStock, position: { x: 0, y: 0, z: -6 }, bounds: geometry.boundingBox }
    const params = { ...defaultACParams, geometryId: geometry.id, loopIds: loops.map(l => l.id), planeOffset: -6 }
    const heights = { ...defaultHeights, topHeight: 0, bottomHeight: -6 }
    const op = { ...setup.operations[0], params, heights, passes: { ...defaultPasses }, linking: { ...defaultLinking },
      geometrySelections: loops.map(l => l.id),
      smartHeight: smartHeightAuthorityFixture('adaptive_clearing_2d', { setupId: setup.id, heights, params, geometryIds: [geometry.id], explicitDepthMm: 6 }),
    }
    setup.operations = [op]
    const tool = scene.tools[0]
    expect(tool.diameter).toBe(6)
    const project = { geometry: [geometry], stocks: [stock], setups: [setup], toolLibrary: [tool],
      sceneStock: { ...scene.sceneStock, fixedWidth: 60, fixedHeight: 40, fixedDepth: 6,
        fixedStocks: [{ ...scene.stock, width: 60, height: 40, depth: 6, position: stock.position }] },
    } as Project
    const planned = await planChain({ ...base, alpha3: { material: 'aluminum', project }, steps: [{
      ...base.steps[0], authoredSetupId: setup.id, setupLabel: 'setup1-declared', parameterMode: 'declared',
      authoredOperation: op, params,
    }] })
    const result = planned.steps[0]
    expect(result.status, result.operatorText).toBe('ready')
    expect(result.moves.length).toBeGreaterThan(0)
    const levels = adaptiveQualityOracle({ moves: result.moves, radius: 3, region: fixture.region, targetEngagement: Math.PI / 2, levels: [-2,-4,-6] })
    expectPosts(result.moves)
    rows.push({ fixture: fixture.id, levels, moves: result.moves })
  }
  return rows
}

/** Census chains are recorded as `<chain id>/<step id>`; the four plain fixture names have no slash. */
export const isCensusRow = (fixture: string) => fixture.includes('/')
export const chainOf = (fixture: string) => fixture.split('/')[0]
export const isDeclaredChain = (chainId: string) => chainId.endsWith('-declared')

export async function planCensus(include: (chainId: string) => boolean): Promise<Row[]> {
  const rows: Row[] = []
  // Census the available 2D adaptive benchmark chains, including both tools and modes.
  for (const chain of alpha3Chains().filter(c => include(c.id) && c.steps.some(s => s.type === 'adaptive_clearing_2d') && !c.steps.every(s => s.unavailableReason))) {
    const planned = await planChain(chain)
    const picks = chain.alpha3!.planarPicks!
    const region = { outer: picks.find(p => p.type !== 'hole')!.points, islands: picks.filter(p => p.type === 'hole').map(p => p.points) }
    for (const result of planned.steps) {
      const step = chain.steps.find(s => s.id === result.stepId)!
      const radius = alpha3Tools().find(t => t.id === step.toolId)!.diameter / 2
      expect(result.status, result.operatorText).toBe('ready')
      const floors = [...new Set(result.moves.flatMap((m, i) => i && isStockCuttingRole(effectiveMoveRole(m)) && m.z === result.moves[i - 1].z
        && Math.hypot(m.x - result.moves[i - 1].x, m.y - result.moves[i - 1].y) > 1e-8 ? [m.z] : []))]
      expect(floors.length, `${chain.id}/${step.id}`).toBeGreaterThan(0)
      const levels = adaptiveQualityOracle({ moves: result.moves, radius, region, targetEngagement: Math.PI / 2, levels: floors })
      expectPosts(result.moves, 2 * radius)
      rows.push({ fixture: `${chain.id}/${step.id}`, levels, moves: result.moves })
    }
  }
  return rows
}

/** Every old fixture or chain that never cut its wall must still never cut it, at any floor. */
export function expectStillNeverCuts(old: Row[], rows: Row[], belongs: (fixture: string) => boolean) {
  // `belongs` must come from the OLD record, never from the new rows: a row the planner stopped
  // producing has to fail here, not drop out of the comparison.
  const safe = old.filter(r => belongs(r.fixture) && r.levels.every(l => l.maximumWallExcursionMm === 0))
  expect(safe.length, 'recorded wall-safe baseline rows').toBeGreaterThan(0)
  for (const previous of safe) {
    const current = rows.find(r => r.fixture === previous.fixture)!
    expect(current, previous.fixture).toBeDefined()
    for (const level of current.levels) expect(level.maximumWallExcursionMm, `${previous.fixture} z ${level.z}`).toBe(0)
  }
}
