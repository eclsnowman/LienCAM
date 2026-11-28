// Board #15 (C3): A/B mirror test per finishing family.
//
// Generate each finish on the feature block (A) and on the same block mirrored
// across x = 30 (B), through the same app-level compute function the store
// calls. Mirror A's cuts and compare with B:
//   - shape: every cut of mirror(A) lies on a cut of B and back (goal 0.01 mm;
//     each family's stated tolerance is in SHAPE_TOL_MM);
//   - direction: a mirror swaps left and right, so B must travel each matched
//     cut the opposite way to mirror(A) for both parts to be climb.
// The report for every family is printed as one JSON line ("[c3-mirror]").
// A family that fails is a RESULT for the Architect; this test does not fix
// strategy code. Pencil's shape is a known failing case under `it.fails`, so its
// fix shows up here as a red that asks to make it a plain test.

import { describe, expect, it } from 'vitest'
import { featureBlock } from '../../cam3d/fixtures'
import { BvhKernel } from '../../cam3d/kernel/bvhKernel'
import type { PartMesh } from '../../cam3d/kernel/types'
import { computeParallel3dMoves } from '../../cam3d/integration/parallel3dOperation'
import { computeScallop3dMoves } from '../../cam3d/integration/scallop3dOperation'
import { computeWaterline3dMoves } from '../../cam3d/integration/waterline3dOperation'
import { computePencil3dMoves } from '../../cam3d/integration/pencil3dOperation'
import { computeSteepShallow3dMoves } from '../../cam3d/integration/steepShallow3dOperation'
import {
  DEFAULT_PARALLEL3D_PARAMS, DEFAULT_PENCIL3D_PARAMS, DEFAULT_SCALLOP3D_PARAMS,
  DEFAULT_STEEP_SHALLOW3D_PARAMS, DEFAULT_WATERLINE_PARAMS,
} from '../../kernel/parameterDefaults'
import { Cam3dClient, type WorkerLike } from '../../cam3d/worker/client'
import { Cam3dDispatcher } from '../../cam3d/worker/dispatcher'
import type { Cam3dRequest, Cam3dResponse } from '../../cam3d/worker/protocol'
import type { Tool, ToolpathMove } from '../../types'
import { partTriangleIndex, type PartPoint } from '../../cam3d/kernel/partTriangleIndex'
import { compareMirrored, cutSegments, mirrorPartX, type MirrorReport } from '../helpers/mirrorAB'

const TOL_MM = 0.01
const MIRROR_X = 30 // the feature block spans x 0..60

function makeClient(): Cam3dClient {
  const kernel = new BvhKernel()
  const worker: WorkerLike = {
    onmessage: null,
    onerror: null,
    postMessage(message: unknown): void { dispatcher.handle(message as Cam3dRequest) },
    terminate(): void {},
  }
  const dispatcher = new Cam3dDispatcher(kernel, (message: Cam3dResponse) => {
    worker.onmessage?.({ data: message } as MessageEvent)
  })
  return new Cam3dClient(worker)
}

const BALL6: Tool = {
  id: 'c3-mirror-ball6', name: '6 mm ball', type: 'ball_end_mill', diameter: 6,
  fluteLength: 30, shankDiameter: 6, overallLength: 60, numberOfFlutes: 2,
  material: 'carbide', coating: 'none', notes: '', feedsAndSpeeds: {},
}

function heights(mesh: PartMesh) {
  const top = mesh.bounds.max[2]
  return { clearanceZ: top + 10, retractZ: top + 5, feedZ: top + 2, topZ: top, bottomZ: mesh.bounds.min[2], stockTopZ: top }
}

type Family = 'parallel' | 'scallop' | 'waterline' | 'pencil' | 'steep_shallow'

async function generate(family: Family, partMesh: PartMesh, client: Cam3dClient): Promise<ToolpathMove[]> {
  const common = { partMesh, tool: BALL6, resolvedHeights: heights(partMesh), client }
  switch (family) {
    case 'parallel':
      // One way (climb) so direction is checkable; zigzag alternates by design (DI2).
      return (await computeParallel3dMoves({ ...common, params: { ...DEFAULT_PARALLEL3D_PARAMS, direction: 'climb', stepover: 1.5 } })).moves
    case 'scallop':
      return (await computeScallop3dMoves({ ...common, params: { ...DEFAULT_SCALLOP3D_PARAMS, scallopHeight: 0.05 } })).moves
    case 'waterline':
      return (await computeWaterline3dMoves({ ...common, params: { ...DEFAULT_WATERLINE_PARAMS, stepdown: 1.5 } })).moves
    case 'pencil':
      return (await computePencil3dMoves({ ...common, params: { ...DEFAULT_PENCIL3D_PARAMS } })).moves
    case 'steep_shallow':
      return (await computeSteepShallow3dMoves({ ...common, params: { ...DEFAULT_STEEP_SHALLOW3D_PARAMS, direction: 'climb', stepover: 1.5, stepdown: 1.5 } })).moves
  }
}

/** Distance from p to triangle abc (Ericson, Real-Time Collision Detection 5.1.5). */
function pointTriangleDistance(px: number, py: number, pz: number, t: readonly PartPoint[]): number {
  const [a, b, c] = t
  const abx = b.x - a.x, aby = b.y - a.y, abz = b.z - a.z
  const acx = c.x - a.x, acy = c.y - a.y, acz = c.z - a.z
  const apx = px - a.x, apy = py - a.y, apz = pz - a.z
  const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz
  const at = (u: number, v: number) => Math.hypot(a.x + abx * u + acx * v - px, a.y + aby * u + acy * v - py, a.z + abz * u + acz * v - pz)
  if (d1 <= 0 && d2 <= 0) return at(0, 0)
  const bpx = px - b.x, bpy = py - b.y, bpz = pz - b.z
  const d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz
  if (d3 >= 0 && d4 <= d3) return at(1, 0)
  const vc = d1 * d4 - d3 * d2
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return at(d1 / (d1 - d3), 0)
  const cpx = px - c.x, cpy = py - c.y, cpz = pz - c.z
  const d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz
  if (d6 >= 0 && d5 <= d6) return at(0, 1)
  const vb = d5 * d2 - d1 * d6
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return at(0, d2 / (d2 - d6))
  const va = d3 * d6 - d5 * d4
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const w = (d4 - d3) / ((d4 - d3) + (d5 - d6)); return at(1 - w, w) }
  const den = 1 / (va + vb + vc)
  return at(vb * den, vc * den)
}

/** How far the 6 mm ball with its tip at (x, y, z) reaches into the part: radius minus the
 *  distance from its centre to the part's triangles (negative = clear by that much). A true 3D
 *  measure, so a tip a hair short of a vertical wall's tangent line reads as the hair it is, not
 *  as the wall's height (which a vertical drop would report). */
function ballDepth(part: PartMesh): (x: number, y: number, z: number) => number {
  const index = partTriangleIndex(part)
  if (!index) throw new Error('part mesh has no valid triangles')
  const r = BALL6.diameter / 2
  return (x, y, z) => {
    let dist = Infinity
    index.near(x - r, y - r, x + r, y + r, tri => { dist = Math.min(dist, pointTriangleDistance(x, y, z + r, tri)); return false })
    return r - dist
  }
}

/** Deepest a cut goes into its own part over the footprint box, cut segments sampled every `stepMm`. */
function maxIntoPart(moves: readonly ToolpathMove[], part: PartMesh, box: { minX: number; maxX: number; minY: number; maxY: number }, stepMm = 0.1): { mm: number; at: { x: number; y: number; z: number } } {
  const depth = ballDepth(part)
  let mm = 0, at = { x: 0, y: 0, z: 0 }
  for (const s of cutSegments(moves)) {
    const n = Math.max(1, Math.ceil(Math.hypot(s.bx - s.ax, s.by - s.ay, s.bz - s.az) / stepMm))
    for (let k = 0; k <= n; k++) {
      const t = k / n, x = s.ax + (s.bx - s.ax) * t, y = s.ay + (s.by - s.ay) * t, z = s.az + (s.bz - s.az) * t
      if (x < box.minX || x > box.maxX || y < box.minY || y > box.maxY) continue
      const d = depth(x, y, z)
      if (d > mm) { mm = d; at = { x, y, z } }
    }
  }
  return { mm, at }
}

function passes(r: MirrorReport): boolean {
  return r.aToB.maxMm <= TOL_MM && r.bToA.maxMm <= TOL_MM && r.sameWayMm === 0
}

/**
 * Shape tolerances (Fable's rule, Architect 11-20 on #1436). Over the part's footprint every
 * family is held to the operation tolerance, OVER_PART_TOL_MM. The looser per-family figure in
 * OVERRUN_TOL_MM applies only to cuts outside the footprint (the stock-edge overrun). Climb must
 * be kept on every matched cut (no tolerance on direction). Measured on main 95c8c51cc.
 */
const OVER_PART_TOL_MM = 0.05
const OVERRUN_TOL_MM: Record<Exclude<Family, 'pencil'>, number> = {
  // 0.017 at the stock-edge overrun corner (x -2.9, y 40.5); nothing over the part above 0.01.
  parallel: 0.02,
  // 0.031 on the dome and the drafted pocket wall.
  steep_shallow: 0.05,
  // 0.031 since the slicer's small loops are refined (the through-bore mouth); 0.08 before.
  waterline: 0.1,
  // 0.161 in the edge overrun past the open pocket mouth.
  scallop: 0.2,
}
/**
 * KNOWN FAILING over the part, run under `it.fails` so a fix turns them red until they are
 * deleted from here:
 *   (none at present).
 */
const KNOWN_OVER_PART: ReadonlySet<Family> = new Set([])
/**
 * In the air on both paths (Fable on #1458): Scallop's rings step down vertical walls (the
 * feature block's y = 8 pocket wall is a 9 mm cutter-location step at y = 11), and the pass
 * thinning keeps a different in-between point on that step on each mirrored part (0.075 mm apart
 * at 6.4, 11.0, z 8.7), with the ball clear of the part on both. Over the part, a sample that
 * diverges by more than OVER_PART_TOL_MM is excused only when the ball is clear of the part by
 * more than OVER_PART_TOL_MM at the sample AND at the nearest point of the other path; a pass
 * that touches the part on either side still has to mirror within OVER_PART_TOL_MM. The ball
 * may also never reach more than OVER_PART_TOL_MM into its own part (maxIntoPart).
 */
const AIR_EXCUSED: ReadonlySet<Family> = new Set(['scallop'])

const FAMILIES: Family[] = ['parallel', 'scallop', 'waterline', 'pencil', 'steep_shallow']

describe('C3 mirror harness reads shape and direction from geometry', () => {
  type P = [number, number]
  /** A rapid to the first point, then cutting feeds through the rest. */
  const program = (pts: readonly P[], dy = 0): ToolpathMove[] => pts.map(([x, y], i) =>
    ({ type: i === 0 ? 'rapid' : 'feed', role: i === 0 ? 'rapid' : 'cut', x, y: y + dy, z: 0 }))
  // A climb loop round an island (M3: material on the right = clockwise), on the part side x < 30.
  const loop: P[] = [[10, 10], [10, 20], [20, 20], [20, 10], [10, 10]]
  const mirrored = (pts: readonly P[]): P[] => pts.map(([x, y]) => [2 * MIRROR_X - x, y])
  it('passes an exact mirror that keeps climb (the loop runs the other way round)', () => {
    const r = compareMirrored(program(loop), program(mirrored([...loop].reverse())), MIRROR_X)
    expect(passes(r)).toBe(true)
    expect(r.reversedShare).toBe(1)
  })
  it('flags a mirror that travels the same way (climb on one part, conventional on the other)', () => {
    const r = compareMirrored(program(loop), program(mirrored(loop)), MIRROR_X)
    expect(r.aToB.maxMm).toBe(0)
    expect(r.sameWayMm).toBeGreaterThan(39)
    expect(passes(r)).toBe(false)
  })
  it('flags a cut 0.02 mm off the mirror', () => {
    const r = compareMirrored(program(loop), program(mirrored([...loop].reverse()), 0.02), MIRROR_X)
    expect(r.aToB.maxMm).toBeCloseTo(0.02, 3)
    expect(passes(r)).toBe(false)
  })
})

interface Measured extends MirrorReport { intoPart?: { a: { mm: number; at: { x: number; y: number; z: number } }; b: { mm: number; at: { x: number; y: number; z: number } } } }

const PART_BOX = { minX: 0, maxX: 60, minY: 0, maxY: 40 }

describe('C3 into-part measure finds a cut into the part', () => {
  // The feature block's pocket floor is z 8 (x 0..28, y 8..32). A ball run along y = 20 at the
  // floor touches it; the same run 0.1 mm lower is 0.1 mm into the part.
  const run = (z: number): ToolpathMove[] => [
    { type: 'rapid', role: 'rapid', x: 10, y: 20, z: 30 },
    { type: 'feed', role: 'cut', x: 10, y: 20, z },
    { type: 'feed', role: 'cut', x: 20, y: 20, z },
  ]
  it('reads 0 for a run on the floor and 0.1 for a run 0.1 mm below it', () => {
    const part = featureBlock()
    expect(maxIntoPart(run(8), part, PART_BOX).mm).toBeLessThan(1e-6)
    expect(maxIntoPart(run(7.9), part, PART_BOX).mm).toBeCloseTo(0.1, 6)
  })
})

const generated = new Map<Family, Promise<{ part: PartMesh; mirrored: PartMesh; a: ToolpathMove[]; b: ToolpathMove[]; ms: number }>>()

/** Each family is generated once on each part and shared by its rows. */
function generatedPair(family: Family) {
  let pair = generated.get(family)
  if (!pair) {
    pair = (async () => {
      const part = featureBlock()
      const mirrored = mirrorPartX(part, MIRROR_X)
      const client = makeClient()
      try {
        const t0 = performance.now()
        const a = await generate(family, part, client)
        const b = await generate(family, mirrored, client)
        return { part, mirrored, a, b, ms: Math.round(performance.now() - t0) }
      } finally {
        await client.dispose()
      }
    })()
    generated.set(family, pair)
  }
  return pair
}

/** `tamperA` edits part A's moves before the comparison (revert proofs only). */
async function measure(family: Family, tamperA?: (moves: ToolpathMove[]) => ToolpathMove[]): Promise<Measured> {
  const { part, mirrored, a: a0, b, ms } = await generatedPair(family)
  const a = tamperA ? tamperA(a0.map(m => ({ ...m }))) : a0
  const air = AIR_EXCUSED.has(family) ? { depthAt: ballDepth(mirrored), clearMm: OVER_PART_TOL_MM } : undefined
  const report: Measured = compareMirrored(a, b, MIRROR_X, { tolMm: TOL_MM, partBox: PART_BOX, air })
  if (AIR_EXCUSED.has(family)) report.intoPart = { a: maxIntoPart(a, part, PART_BOX), b: maxIntoPart(b, mirrored, PART_BOX) }
  if (!tamperA) console.log(`[c3-mirror] ${JSON.stringify({ family, pass: passes(report), ms, ...report })}`)
  expect(report.cutsA).toBeGreaterThan(0)
  expect(report.cutsB).toBeGreaterThan(0)
  return report
}

/** Moves both ends of one floor cut (z 8, a pocket-floor pass over 1 mm long) by `dz`: a tampered part A. */
function shiftFloorCut(dz: number) {
  return (moves: ToolpathMove[]): ToolpathMove[] => {
    const onFloor = (m: ToolpathMove | undefined) => !!m && m.role === 'cut' && m.type === 'feed' && Math.abs(m.z - 8) < 1e-6 && m.x > 2 && m.x < 26 && m.y > 10 && m.y < 30
    const i = moves.findIndex((m, k) => onFloor(m) && onFloor(moves[k + 1]) && Math.hypot(moves[k + 1].x - m.x, moves[k + 1].y - m.y) > 1)
    if (i < 0) throw new Error('no floor cut to tamper with')
    moves[i] = { ...moves[i], z: moves[i].z + dz }
    moves[i + 1] = { ...moves[i + 1], z: moves[i + 1].z + dz }
    return moves
  }
}

describe('C3 A/B mirror: finishing families on the feature block', () => {
  for (const family of FAMILIES) {
    if (family === 'pencil') continue
    const tol = OVERRUN_TOL_MM[family]
    it(`${family}: mirrored part gives the mirrored path (overrun within ${tol} mm), climb kept on every cut`, { timeout: 600_000 }, async () => {
      const report = await measure(family)
      expect(report.sameWayMm, `${family} cuts the same way on both parts: climb lost on one`).toBe(0)
      expect(report.reversedShare).toBe(1)
      expect(Math.max(report.aToB.maxMm, report.bToA.maxMm)).toBeLessThanOrEqual(tol)
      if (AIR_EXCUSED.has(family)) {
        const into = report.intoPart!
        expect(Math.max(into.a.mm, into.b.mm), `${family} cuts into the part: ${JSON.stringify(into)}`).toBeLessThanOrEqual(OVER_PART_TOL_MM)
      }
      if (!KNOWN_OVER_PART.has(family)) {
        expect(Math.max(report.aToB.maxOverPartMm, report.bToA.maxOverPartMm)).toBeLessThanOrEqual(OVER_PART_TOL_MM)
      }
    })
    if (AIR_EXCUSED.has(family)) {
      // Revert proofs for the in-the-air excuse: a touching pass is never excused, either way.
      it(`${family}: one floor cut RAISED 0.08 mm on one part fails the over-part mirror rule`, { timeout: 600_000 }, async () => {
        const report = await measure(family, shiftFloorCut(0.08))
        expect(Math.max(report.aToB.maxOverPartMm, report.bToA.maxOverPartMm)).toBeGreaterThan(OVER_PART_TOL_MM)
      })
      it(`${family}: one floor cut LOWERED 0.08 mm on one part fails the into-part rule`, { timeout: 600_000 }, async () => {
        const report = await measure(family, shiftFloorCut(-0.08))
        expect(report.intoPart!.a.mm).toBeGreaterThan(OVER_PART_TOL_MM)
      })
    }
    if (KNOWN_OVER_PART.has(family)) {
      it.fails(`${family}: KNOWN FAILING over the part - mirrored path within ${OVER_PART_TOL_MM} mm over the footprint`, { timeout: 600_000 }, async () => {
        const report = await measure(family)
        expect(Math.max(report.aToB.maxOverPartMm, report.bToA.maxOverPartMm)).toBeLessThanOrEqual(OVER_PART_TOL_MM)
      })
    }
  }

  // DI4 (TOOLPATH-SPEC.md: "scallop and pencil orient by which side is uncut"), P1-17. Measured on
  // main 99fccc1de: climb kept on 46% of matched cut length, 210.9 mm the same way on both parts (the
  // depth-first walk cut every branch out and back). Each corner edge is now cut once and turned by
  // its own wall side: climb on every matched cut.
  it('pencil: mirrored part keeps climb on every matched cut (DI4)', { timeout: 600_000 }, async () => {
    const report = await measure('pencil')
    expect(report.sameWayMm, 'DI4: pencil cuts the same way on both parts: climb lost on one').toBe(0)
    expect(report.reversedShare).toBe(1)
  })
  // KNOWN FAILING (shape). After P1-17: 34.6 of 196.1 mm of mirror(A) is more than 0.01 mm off B, up
  // to 2 mm, at the pocket's top corners (x 31-33, y 11 and 29, z 13-19, where the drafted wall meets
  // the side wall and the deck), plus 0.01-0.05 mm along the rings from the shared fit. The thinning
  // reads the grid in one order, so the scaffold near a three-face junction is not the mirror of the
  // other part's. `it.fails` goes red the moment the shape mirrors; then make it a plain `it`.
  it.fails('pencil: KNOWN FAILING shape - mirrored part gives the mirrored path within 0.01 mm', { timeout: 600_000 }, async () => {
    const report = await measure('pencil')
    expect(Math.max(report.aToB.maxMm, report.bToA.maxMm)).toBeLessThanOrEqual(TOL_MM)
  })
})
