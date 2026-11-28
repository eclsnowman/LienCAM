// WO-1901: NO ADAPTIVE PASS SPIRALS DOWN BESIDE STANDING MATERIAL TO REACH A WALL RING.
//
// Operator ruling 2026-09-23: "we should NEVER be helixing into a corner for cleanup. We have talked
// about this many times and have fixed it multiple times... Get this fixed and ensure it
// doesn't return."
//
// WHAT IS COUNTED, and why it is exactly the defect. cam3d's emitter draws a helix in two
// places, and they are distinguishable in the emitted stream without any stock model:
//
//   - A REGION ENTRY (rough/emit.ts, case 'entry'): the tool spirals down to open a fresh
//     region and the LAST ramp move is still on the helix circle -- the mandatory full turn
//     at the floor ends where the cutting starts.
//   - A LIFT-AND-LAND RE-ENTRY (rough/emit.ts, case 'link', WO-400): the planner asked to
//     drop straight in at a landing point, the LIVE carved stock said that shaft is not
//     clear, so the emitter spirals down BESIDE the landing and then feeds across to it.
//     That last feed is a single ramp-role move at depth, OFF the helix circle. Its
//     existence is the emitter saying, in its own words, "there was material where I was
//     asked to descend" -- which is precisely "helixing beside standing material".
//
// So a run of ramp moves whose final point sits off its own circle IS a re-entry beside
// standing material; every adaptive benchmark row must keep this count at zero.
// The engagement pocket's two chambers used to contribute 6 (2 per level x 3): the wall
// ring of each chamber was ridden only after the whole walk, so the tool lifted out of one
// chamber, flew back to the other, and spiralled down next to the corner its clearing
// passes could not reach. It rides each chamber's ring in place now, at depth.
//
// Only the adaptive steps of each chain are planned (the parallel/pencil finishing steps
// emit no helix and cost minutes). Every adaptive benchmark row in the registry is
// covered. The 2D engine has independent live engagement and landing tests.
import { describe, expect, it } from 'vitest'

import { planChain } from '../benchmark/chainRunner'
import { CHAINS, type BenchmarkChain } from '../benchmark/registry'
import type { ToolpathMove } from '../../types'

/** Fewest ramp moves that can be a helix: emit draws 24 straight segments per turn. */
const MIN_HELIX_MOVES = 8
/** How far off its own circle a ramp move has to sit to be the at-depth landing feed. */
const OFF_CIRCLE_MM = 0.05

interface HelixRun {
  readonly startIndex: number
  readonly z: number
  readonly centre: { x: number; y: number }
  readonly radius: number
  /** True = a WO-400 lift-and-land re-entry (spiralled beside the requested landing). */
  readonly landsOffCircle: boolean
}

function helixRuns(moves: readonly ToolpathMove[]): HelixRun[] {
  const runs: HelixRun[] = []
  let i = 0
  while (i < moves.length) {
    if (moves[i].type !== 'feed' || moves[i].role !== 'ramp') { i++; continue }
    let j = i
    while (j < moves.length && moves[j].type === 'feed' && moves[j].role === 'ramp') j++
    if (j - i >= MIN_HELIX_MOVES) {
      // Fit the circle on every ramp move BUT the last: a lift-and-land run's final move is
      // the feed across to the landing, and letting it into the fit would hide itself.
      const circle = moves.slice(i, j - 1)
      const xs = circle.map((m) => m.x)
      const ys = circle.map((m) => m.y)
      const centre = {
        x: (Math.min(...xs) + Math.max(...xs)) / 2,
        y: (Math.min(...ys) + Math.max(...ys)) / 2,
      }
      const radius = (Math.max(...xs) - Math.min(...xs)) / 2
      const last = moves[j - 1]
      const off = Math.abs(Math.hypot(last.x - centre.x, last.y - centre.y) - radius)
      runs.push({
        startIndex: i,
        z: last.z,
        centre,
        radius,
        landsOffCircle: radius > OFF_CIRCLE_MM && off > OFF_CIRCLE_MM,
      })
    }
    i = j
  }
  return runs
}

/** Today's honest counts, measured on this branch 2026-09-23:
 *  reentries = unsafe WO-400 lift-and-land helices (every row must stay at zero). */
const PINNED: Record<string, { readonly reentries: number }> = {
  'feature-block-mesh-rough-finish/rough-6-flat': { reentries: 0 },
  'feature-block-step-rough-finish/rough-6-flat': { reentries: 0 },
  'engagement-pocket-rest-pencil/rough-6-flat': { reentries: 0 },
  'engagement-pocket-rest-pencil/second-adaptive-4-flat': { reentries: 0 },
  'engagement-pocket-rough-finish/rough-6-flat': { reentries: 0 },
  'stepped-boss-rough-finish/rough-6-flat': { reentries: 0 },
  'boss-taper-step-rough-finish/rough-6-flat': { reentries: 0 },
}

/** The chain with only its adaptive steps: nothing else in a chain emits a helix. */
function adaptiveOnly(chain: BenchmarkChain): BenchmarkChain {
  return { ...chain, steps: chain.steps.filter((step) => step.type.startsWith('adaptive')) }
}

describe('WO-1901 adaptive rides each region wall ring in place', () => {
  it('no adaptive benchmark row gains a helical re-entry beside standing material', async () => {
    const chains = CHAINS.filter((chain) => chain.steps.some((step) => step.type.startsWith('adaptive')))
    const observed: Record<string, { reentries: number }> = {}
    for (const chain of chains) {
      const planned = await planChain(adaptiveOnly(chain))
      for (const step of planned.steps) {
        const runs = helixRuns(step.moves)
        observed[`${chain.id}/${step.stepId}`] = {
          reentries: runs.filter((r) => r.landsOffCircle).length,
        }
      }
    }
    // Every registry row is covered: a row that vanishes from the plan is a silent hole.
    expect(Object.keys(observed).sort()).toEqual(Object.keys(PINNED).sort())
    const reentries = Object.fromEntries(
      Object.entries(observed).map(([key, row]) => [key, row.reentries]),
    )
    expect(reentries).toEqual(
      Object.fromEntries(Object.entries(PINNED).map(([key, row]) => [key, row.reentries])),
    )
    // Total legitimate entry-helix counts are not quality acceptance criteria (C10a).
  }, 1_200_000)
})
