// Sampled finish passes (Parallel, Pencil, and Steep and Shallow's shallow half, which runs Parallel) linked by the ONE
// shared finish linker (linkProgram.ts, the one Waterline uses): the owner 11-20, "links are one shared
// type, with one shared logic". This file only states the passes as a candidate program: each
// pass's own entry (passEntry.ts) and its cuts, in order, with the family's lift-over-descend
// route between passes as one candidate. Every link decision (planner route, stay-down bridge,
// finish floor hop, retrace ride, stock replay) is the shared linker's.
import type { IrMove } from './ir'
import { validateInputs, TRAVERSE_STANDOFF_MM, type ConnectorSampler, type LinkPolicy, type PathBuildHeights } from './finishLinker3d'
import { linkFinishProgramAsync, type FinishBridgeOutcome } from './linkProgram'
import { enterPass, PASS_ENTRY_REPLAN } from './passEntry'
import { linkRuntime } from './runtime'

const DEFAULT_RAMP_ANGLE_DEG = 10
const travel = (m: IrMove) => m.t === 'rapid' || m.role === 'stepover' || m.role === 'link'

function reversedPass(p: Float64Array): Float64Array {
  const n = p.length / 3, out = new Float64Array(p.length)
  for (let j = 0; j < n; j++) out.set(p.subarray((n - 1 - j) * 3, (n - j) * 3), j * 3)
  return out
}

/**
 * The candidate program: the first approach, then for every pass either its cuts straight on
 * (it starts where the last one ended) or the family's retract entry (lift, over, down to the
 * entry height, reverse ramp onto its first sample) and its cuts, then the final lift. Entry
 * heights are proved against the stock as the operation starts; the finish only lowers it.
 */
export function finishPassCandidates(passes: readonly Float64Array[], heights: PathBuildHeights, policy: LinkPolicy): IrMove[] {
  validateInputs(passes, heights, policy)
  const { clearanceZ, feedZ, materialTopZ } = heights
  const traverseZ = materialTopZ === undefined ? clearanceZ : Math.max(clearanceZ, materialTopZ + TRAVERSE_STANDOFF_MM)
  const lowLinkZ = materialTopZ === undefined ? undefined : materialTopZ + TRAVERSE_STANDOFF_MM
  const rampTan = Math.tan(((policy.rampAngleDeg ?? DEFAULT_RAMP_ANGLE_DEG) * Math.PI) / 180)
  const context = policy.linking
  const stock = context ? linkRuntime().stock(context, policy.cutter) : undefined
  const env = { feedZ, materialTopZ, traverseZ, lowLinkZ, rampTan, stock, cutter: policy.cutter, context,
    onEntryNotice: policy.onEntryNotice, candidate: true }
  const zigzag = policy.zigzag ?? true
  const program: IrMove[] = []
  const push = (t: 'rapid' | 'feed', x: number, y: number, z: number, role: IrMove['role']): void => {
    const a = program.at(-1)
    if (a && a.x === x && a.y === y && a.z === z) return
    program.push({ t, x, y, z, role })
  }
  for (let i = 0; i < passes.length; i++) {
    const pass = zigzag && i % 2 === 1 ? reversedPass(passes[i]) : passes[i]
    const a = program.at(-1)
    if (a && a.x === pass[0] && a.y === pass[1] && a.z === pass[2]) {
      for (let j = 1; j < pass.length / 3; j++) push('feed', pass[j * 3], pass[j * 3 + 1], pass[j * 3 + 2], 'cut')
      continue
    }
    const at = a && { x: a.x, y: a.y, z: a.z }, start = program.length
    enterPass(env, pass, at, push)
    // The arrival (last travel move before the entry) re-plans against the stock as cut.
    let arrival = -1
    for (let k = start; k < program.length && program[k].role !== 'cut'; k++) if (travel(program[k])) arrival = k
    if (at && arrival >= 0) PASS_ENTRY_REPLAN.set(program[arrival], (from, live) => {
      const out: IrMove[] = []
      enterPass({ ...env, stock: live }, pass, from, (t, x, y, z, role) => {
        const b = out.at(-1)
        if (!(b && b.x === x && b.y === y && b.z === z)) out.push({ t, x, y, z, role })
      })
      return out.length ? out : undefined
    })
  }
  const end = program.at(-1)
  if (end) push('rapid', end.x, end.y, traverseZ, 'rapid')
  return program
}

/** Link sampled finish passes with the shared finish linker, its stay-down bridge and floor hop on. */
export function linkFinishPasses(
  passes: readonly Float64Array[], heights: PathBuildHeights, policy: LinkPolicy, sampleSurface: ConnectorSampler,
  onStep?: (outcome: FinishBridgeOutcome) => void,
): Promise<IrMove[]> {
  const program = finishPassCandidates(passes, heights, policy)
  const cutter = policy.cutter ?? { kind: 'ball' as const, diameter: 2 * policy.cutterContactRadiusMm }
  return linkFinishProgramAsync(program, heights, cutter, policy.linking, undefined, policy.onEntryNotice, {
    surface: sampleSurface, rampAngleDeg: policy.rampAngleDeg ?? DEFAULT_RAMP_ANGLE_DEG,
    hop: { stepover: policy.stepover, ...(policy.maxStayDownDeviationZ !== undefined ? { maxStayDownDeviationZ: policy.maxStayDownDeviationZ } : {}) },
    ...(onStep ? { onStep } : {}),
  })
}
