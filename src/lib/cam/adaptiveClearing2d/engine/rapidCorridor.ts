// SPDX-License-Identifier: LGPL-2.1-or-later
// FreeCAD Adaptive2d module; Copyright (c) 2018 Kresimir Tusek.
// WO-2835: a load-accepted feed route is not an empty rapid corridor.
// WO-3018: every sampling, steering, sharpening and cap number comes from the policy record.
import { ADAPTIVE_POLICY as AP } from '../../../../kernel/ops/adaptive/policy'
import type { ToolpathMove } from '../../../../types'
import { difference, offsetClosed, offsetOpenRound, union, type Loops, type Pt } from './clipperEngine'

// The adaptive worker has no controller-definition input. Use a stated conservative
// fallback, not the saved LienCNC profile's numbers. No exact-stop exemption is assumed.
export const FLOOR_HOP_FALLBACK_BAND_MM = AP.caps.floorHopFallbackBandMm
const ARC_TOL = 0.0001
// Clipper D uses four decimals. This exceeds endpoint rounding, Boolean rounding
// and arc sagitta together. Inner removal and outer query never share an edge.
const GEOMETRY_BOUND_MM = 0.001
const BOOLEAN_BOUND_MM = 0.0003

// Storage limits only: an uncached state executes the identical proof below.
const MAX_MEMO_STATES = 8192
const MAX_MEMO_ANSWERS = 8192
const MAX_MEMO_KEY_CHARS = 8_000_000

/** Exact finite coordinates, without quantization or ambiguous signed zero. */
function pathMemoKey(path: readonly Pt[]): string | undefined {
  let key = ''
  for (const p of path) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return undefined
    key += `${Object.is(p.x, -0) ? '-0' : p.x},${Object.is(p.y, -0) ? '-0' : p.y};`
  }
  return key
}

/** Trim transition ends: a rounded entry/departure can leave the horizontal plane
 * within the band of its junction. No such transitional sweep is credited. */
function trim(path: Pt[], distance: number): Pt[] {
  const trimStart = (input: Pt[]): Pt[] => {
    let remaining = distance
    for (let i = 1; i < input.length; i++) {
      const a = input[i - 1], b = input[i]
      const length = Math.hypot(b.x - a.x, b.y - a.y)
      if (length > remaining) {
        const t = remaining / length
        return [{ x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) }, ...input.slice(i)]
      }
      remaining -= length
    }
    return []
  }
  return trimStart(trimStart(path).reverse()).reverse()
}

/** Independent constructive removal ledger for each emission. Only actual horizontal fed
 * segments at/below the queried floor count; no planner belief, future pass,
 * helix approximation, or rapid is credited. Ignoring those sweeps is conservative.
 * The inner radius also reserves the junction's XY band on prior cuts. */
export function makeFloorHopCorridorProof(toolRadius: number, assemblyRadius = toolRadius, cachePointBudget = 2_000_000) {
  interface State {
    readonly cleared: readonly (Loops | undefined)[]
    readonly next: Map<string, State>
    readonly answers: Map<string, boolean>
    readonly memoized: boolean
  }
  const state = (cleared: readonly (Loops | undefined)[], memoized: boolean): State =>
    ({ cleared, next: new Map(), answers: new Map(), memoized })
  const empty = state([], cachePointBudget > 0)
  let memoStates = 1, memoPoints = 0, stateKeyChars = 0, memoAnswers = 0, answerKeyChars = 0
  const ledgers = new WeakMap<ToolpathMove[], { z: number; processed: number; state: State }>()
  return (moves: ToolpathMove[], route: readonly Pt[], z: number): boolean => {
    const band = FLOOR_HOP_FALLBACK_BAND_MM
    const innerRadius = toolRadius - band - GEOMETRY_BOUND_MM
    if (!(innerRadius > 0) || !(assemblyRadius >= toolRadius) || route.length < 2) return false
    const at = moves[moves.length - 1]
    if (!at || at.z !== z) return false
    let ledger = ledgers.get(moves)
    if (!ledger || ledger.z !== z) {
      ledger = { z, processed: 1, state: empty }
      ledgers.set(moves, ledger)
    }
    let path: Pt[] = []
    const fold = () => {
      const interior = trim(path, band + GEOMETRY_BOUND_MM)
      if (interior.length >= 2) {
        const previous = ledger.state
        const key = previous.memoized ? pathMemoKey(interior) : undefined
        const known = key === undefined ? undefined : previous.next.get(key)
        if (known) {
          ledger.state = known
          path = []
          return
        }
        // Binary carry: bucket k holds 2^k fed runs. Merge only equal-sized
        // buckets, so an old run is folded O(log N) times instead of on every
        // append. Erode every new sweep and every union: four-decimal Boolean
        // rounding must never manufacture cleared material at a junction.
        let fresh = offsetClosed(offsetOpenRound(interior, innerRadius, ARC_TOL), -BOOLEAN_BOUND_MM, ARC_TOL)
        const cleared = previous.cleared.slice()
        let k = 0
        while (cleared[k]) {
          fresh = offsetClosed(union(cleared[k]!, fresh), -BOOLEAN_BOUND_MM, ARC_TOL)
          cleared[k++] = undefined
        }
        cleared[k] = fresh
        const points = fresh.reduce((sum, loop) => sum + loop.length, 0)
        const memoized = key !== undefined && memoStates < MAX_MEMO_STATES
          && memoPoints + points <= cachePointBudget && stateKeyChars + key.length <= MAX_MEMO_KEY_CHARS
        const next = state(cleared, memoized)
        if (memoized) {
          previous.next.set(key!, next)
          memoStates++; memoPoints += points; stateKeyChars += key!.length
        }
        ledger.state = next
      }
      path = []
    }
    for (let i = ledger.processed; i < moves.length; i++) {
      const a = moves[i - 1], b = moves[i]
      if (b.type === 'feed' && a.z === b.z && b.z <= z) {
        if (path.length === 0) path.push(a)
        path.push(b)
      } else fold()
    }
    fold()
    ledger.processed = moves.length
    const snapshot = ledger.state
    if (snapshot.cleared.length === 0) return false
    // Every ledger still scans and qualifies its own actual moves at this Z.
    // Only the exact qualified-run sequence and exact XY query are interned:
    // another depth or emission cannot borrow future or higher cutting moves.
    const queryKey = snapshot.memoized ? pathMemoKey(route) : undefined
    const known = queryKey === undefined ? undefined : snapshot.answers.get(queryKey)
    if (known !== undefined) return known
    const answer = (accepted: boolean): boolean => {
      if (queryKey !== undefined && memoAnswers < MAX_MEMO_ANSWERS
        && answerKeyChars + queryKey.length <= MAX_MEMO_KEY_CHARS) {
        snapshot.answers.set(queryKey, accepted)
        memoAnswers++; answerKeyChars += queryKey.length
      }
      return accepted
    }
    // Inflate the ENTIRE polyline, not its vertices/centreline. This includes
    // small inter-segment crescents and every incoming/outgoing XY junction.
    let remaining = offsetOpenRound([...route], assemblyRadius + band + GEOMETRY_BOUND_MM, ARC_TOL)
    if (remaining.length === 0) return answer(false)
    // Query the union by subtracting its O(log N) buckets, without rebuilding
    // the whole ledger. Grow the residual before each Boolean so repeated
    // rounded intersections cannot whittle away an uncleared sliver. This can
    // reject a marginal hop, never credit a rapid, ramp, or future cut.
    for (const cleared of snapshot.cleared) {
      if (!cleared?.length) continue
      remaining = difference(offsetClosed(remaining, BOOLEAN_BOUND_MM, ARC_TOL), cleared)
      if (remaining.length === 0) return answer(true)
    }
    return answer(false)
  }
}
