// Golden outputs (LESSONS-2026-11-19 S1): the pure half. No browser, no app, no file system:
// packing moves, the scorecard, the 0.01 mm identity rule and the one-line verdicts.
import { createHash } from 'node:crypto'

/** Owner ruling 11-12: moves are IDENTICAL when count and types match and every coordinate is within 0.01 mm. */
export const TOLERANCE_MM = 0.01
/** Feeds are compared too (a feed change changes the program); within 0.01 mm/min counts as the same. */
export const FEED_TOLERANCE = 0.01
export const SCHEMA = 1

const TYPES = ['rapid', 'feed', 'arc_cw', 'arc_ccw']
/** Non-cutting roles: a run of these (or of rapids) is one link. */
const LINK_ROLES = new Set(['rapid', 'link', 'retract', 'fast_traverse', 'loop_back'])
const NAME = /^[a-z0-9][a-z0-9._]*(-[a-z0-9._]+)*-\d{4}-\d{2}-\d{2}$/i

/** `<op>-<date>`, e.g. `adaptive-bootl-2026-11-19`. Also the file name, so no spaces or slashes. */
export function validateName(name) {
  if (typeof name !== 'string' || !NAME.test(name)) {
    throw new Error(`Golden name must look like <op>-<YYYY-MM-DD> with letters, digits, '.', '_' or '-' (got ${JSON.stringify(name)})`)
  }
  const date = name.slice(-10)
  if (Number.isNaN(Date.parse(`${date}T00:00:00Z`)) || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) {
    throw new Error(`Golden name ends in an impossible date: ${date}`)
  }
  return name
}

const round = v => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 1e5) / 1e5 : v ?? null)

/** Compact rows [type, x, y, z, role, feed, cx, cy, cz] (1e-5 mm, well under the 0.01 mm rule). */
export function packMoves(moves) {
  const roles = []
  const rows = moves.map(m => {
    const t = TYPES.indexOf(m.type)
    if (t < 0) throw new Error(`Unknown move type ${JSON.stringify(m.type)}`)
    let r = -1
    if (m.role) { r = roles.indexOf(m.role); if (r < 0) { roles.push(m.role); r = roles.length - 1 } }
    const row = [t, round(m.x), round(m.y), round(m.z), r, round(m.feed)]
    if (m.cx !== undefined || m.cy !== undefined || m.cz !== undefined) row.push(round(m.cx), round(m.cy), round(m.cz))
    return row
  })
  return { roles, rows }
}

export function unpackMoves({ roles, rows }) {
  return rows.map(([t, x, y, z, r, feed, cx, cy, cz]) => {
    const m = { type: TYPES[t], x, y, z }
    if (r >= 0) m.role = roles[r]
    if (feed !== null && feed !== undefined) m.feed = feed
    if (cx !== null && cx !== undefined) m.cx = cx
    if (cy !== null && cy !== undefined) m.cy = cy
    if (cz !== null && cz !== undefined) m.cz = cz
    return m
  })
}

const isLink = m => m.type === 'rapid' || LINK_ROLES.has(m.role)

/**
 * The scorecard. Definitions (one place, both sides of a check use them):
 * - lifts: every rise on a non-cutting connector (a run of rapids or link-role moves), whatever its height, feed or
 *   slope; a climb split over several moves counts once. The very first move is the approach, not a lift.
 * - entryStandoffs: rises that are NOT lifts: the connector's last climb, at most 0.05 mm, with no roof above its
 *   arrival, handing straight into a ramp, helix or plunge entry.
 *   Both are src/kernel/linking/liftTags.ts liftCensus, mirrored here (tools cannot import the TS);
 *   src/tests/kernel/liftCensus.test.ts holds the two equal.
 * - longestLinkMm: the longest run of consecutive non-cutting moves, 3D path length.
 * - rapidXyMm: total XY length of rapid moves.
 * - cycleS: the app's own estimate (the operation's estimatedCutTimeMs), seconds; null when the app gave none.
 */
export function scorecard(moves, cycleMs = null) {
  let longestLinkMm = 0, rapidXyMm = 0, link = 0
  for (let i = 1; i < moves.length; i++) {
    const a = moves[i - 1], m = moves[i]
    const dx = m.x - a.x, dy = m.y - a.y, dz = m.z - a.z
    const xy = Math.hypot(dx, dy)
    if (m.type === 'rapid') rapidXyMm += xy
    if (isLink(m)) {
      link += Math.hypot(xy, dz)
      longestLinkMm = Math.max(longestLinkMm, link)
    } else link = 0
  }
  const { lifts, entryStandoffs } = riseCounts(moves)
  return {
    moves: moves.length,
    lifts,
    entryStandoffs,
    longestLinkMm: Math.round(longestLinkMm * 100) / 100,
    rapidXyMm: Math.round(rapidXyMm * 100) / 100,
    cycleS: typeof cycleMs === 'number' && Number.isFinite(cycleMs) ? Math.round(cycleMs / 100) / 10 : null,
  }
}

const RISE_EPS_MM = 1e-6
const ENTRY_STANDOFF_MAX_MM = 0.05
const ENTRY_ROLES = new Set(['ramp', 'helix', 'plunge'])

/** liftCensus (src/kernel/linking/liftTags.ts) counts: { lifts, entryStandoffs }. */
export function riseCounts(moves) {
  let lifts = 0, entryStandoffs = 0
  for (let i = 1; i < moves.length; i++) {
    if (!isLink(moves[i])) continue
    let last = i
    while (last + 1 < moves.length && isLink(moves[last + 1])) last++
    let peakZ = moves[i - 1].z
    for (let k = i; k <= last; k++) peakZ = Math.max(peakZ, moves[k].z)
    const next = moves[last + 1]
    const climbs = []
    for (let k = i; k <= last; k++) {
      if (!(moves[k].z > moves[k - 1].z + RISE_EPS_MM)) continue
      let end = k
      while (end + 1 <= last && moves[end + 1].z > moves[end].z + RISE_EPS_MM) end++
      climbs.push(moves[end].z - moves[k - 1].z); k = end
    }
    climbs.forEach((rise, n) => {
      const standoff = n === climbs.length - 1 && rise <= ENTRY_STANDOFF_MAX_MM + RISE_EPS_MM
        && peakZ <= moves[last].z + RISE_EPS_MM && !!next && ENTRY_ROLES.has(next.role)
      if (standoff) entryStandoffs++; else lifts++
    })
    i = last
  }
  return { lifts, entryStandoffs }
}

/** A hash of the moves snapped to the 0.01 mm grid: a quick label, not the verdict (the verdict is compareMoves). */
export function fingerprint(moves) {
  const h = createHash('sha256')
  const g = v => (typeof v === 'number' ? Math.round(v / TOLERANCE_MM) : '')
  for (const m of moves) h.update(`${m.type},${g(m.x)},${g(m.y)},${g(m.z)},${g(m.cx)},${g(m.cy)},${g(m.cz)};`)
  return h.digest('hex').slice(0, 16)
}

const close = (a, b, tol) => (a === undefined || a === null) && (b === undefined || b === null)
  ? true : typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tol

/** null when identical under the 0.01 mm rule, else the first difference in plain words. */
export function compareMoves(golden, current) {
  const n = Math.min(golden.length, current.length)
  for (let i = 0; i < n; i++) {
    const a = golden[i], b = current[i]
    if (a.type !== b.type) return `move ${i + 1} type ${a.type} -> ${b.type}`
    for (const k of ['x', 'y', 'z', 'cx', 'cy', 'cz']) {
      if (!close(a[k], b[k], TOLERANCE_MM)) return `move ${i + 1} ${k} ${fmt(a[k], 3)} -> ${fmt(b[k], 3)}`
    }
    if (!close(a.feed, b.feed, FEED_TOLERANCE)) return `move ${i + 1} feed ${fmt(a.feed, 1)} -> ${fmt(b.feed, 1)}`
  }
  if (golden.length !== current.length) return `move count ${golden.length} -> ${current.length}`
  return null
}

const fmt = (v, d) => (typeof v === 'number' ? v.toFixed(d) : 'none')

/** Every op of the setup, or the ones `specs` names (id, exact name, or a unique part of the name). */
export function selectOperations(setup, specs) {
  if (!specs?.length) return setup.operations.filter(o => o.enabled !== false)
  return specs.map(spec => {
    const want = spec.toLowerCase()
    const exact = setup.operations.filter(o => o.id === spec || o.name.toLowerCase() === want)
    const found = exact.length ? exact : setup.operations.filter(o => o.name.toLowerCase().includes(want))
    if (found.length !== 1) {
      throw new Error(`--op ${JSON.stringify(spec)} matches ${found.length} operations in setup "${setup.name}"` +
        (found.length ? `: ${found.map(o => o.name).join(', ')}` : `; it has: ${setup.operations.map(o => o.name).join(', ')}`))
    }
    return found[0]
  })
}

export function selectSetup(project, spec) {
  if (!spec) {
    if (project.setups.length === 1) return project.setups[0]
    throw new Error(`--setup is required: this project has ${project.setups.length} setups (${project.setups.map(s => s.name).join(', ')})`)
  }
  const found = project.setups.filter(s => s.id === spec || s.name.toLowerCase() === spec.toLowerCase())
  if (found.length !== 1) throw new Error(`--setup ${JSON.stringify(spec)} matches ${found.length} setups (${project.setups.map(s => s.name).join(', ')})`)
  return found[0]
}

/** The input as the user saved it, minus saved motion and the preview picture: Generate makes the motion. */
export function stripProject(project) {
  const copy = structuredClone(project)
  delete copy.thumbnail
  for (const setup of copy.setups) for (const op of setup.operations) {
    delete op.toolpathMoves
    delete op.estimatedCutTimeMs
    delete op.estimatedCutTimeMsError
  }
  return copy
}

const n2 = v => (v === null || v === undefined ? '-' : Number.isInteger(v) ? String(v) : v.toFixed(2))
/** Cycle as the app shows a time: just the numbers, 6:49 or 1:03:04. */
export const clock = s => {
  if (s === null || s === undefined) return '-'
  const t = Math.round(s), h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, sec = String(t % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`
}
const pair = (label, a, b, unit = '', f = n2) => `${label} ${f(a)}${a === b ? '' : ` -> ${f(b)}`}${unit}`

/** One verdict per operation. `golden` and `current` are { name, moves, cycleMs } (current may be missing or failed). */
export function verdict(goldenName, golden, current) {
  const before = scorecard(golden.moves, golden.cycleMs)
  if (!current || current.error) {
    const why = current?.error ?? 'operation is gone from the project'
    return { status: 'CHANGED', golden: goldenName, op: golden.name, before, after: null, difference: why,
      line: `CHANGED ${golden.name} [${goldenName}]: ${why}` }
  }
  const after = scorecard(current.moves, current.cycleMs)
  const difference = compareMoves(golden.moves, current.moves)
  const numbers = [pair('moves', before.moves, after.moves), pair('lifts', before.lifts, after.lifts), pair('entry standoffs', before.entryStandoffs, after.entryStandoffs),
    pair('longest link', before.longestLinkMm, after.longestLinkMm, ' mm'), pair('rapid XY', before.rapidXyMm, after.rapidXyMm, ' mm'),
    pair('cycle', before.cycleS, after.cycleS, '', clock)].join(', ')
  const status = difference ? 'CHANGED' : 'SAME'
  return { status, golden: goldenName, op: golden.name, before, after, difference,
    line: `${status === 'SAME' ? 'SAME   ' : 'CHANGED'} ${golden.name} [${goldenName}]: ${numbers}${difference ? `; first difference: ${difference}` : ''}` }
}
