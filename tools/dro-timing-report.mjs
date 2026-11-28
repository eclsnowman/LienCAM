#!/usr/bin/env node
// DRO release gate report. Reads a recording saved with
// `liencamDroTiming.download()` (src/lib/machine/droTiming.ts) and prints:
// worst sample age from bridge read to DRO paint, the longest visible update
// gap during motion, the update rate, every display/offset mismatch, sequence
// order, and the same numbers per speed band.
//
//   node tools/dro-timing-report.mjs <recording.json> [--json] [--max-age-ms N] [--max-gap-ms N]
//
// Exit 1 when any mismatch is recorded, a bridge sequence number goes
// backwards, or a given limit is exceeded.
//
// CLOCKS. readAtMs is the bridge's own monotonic clock; the app times are
// performance.timeOrigin + performance.now(). They are aligned from the data:
// the offset is the lower envelope (lower convex hull) of worker receipt minus
// bridge read over the session, which follows slow drift between the clocks.
// Every age is therefore measured from the read plus the FASTEST observed
// socket transit, so it understates the true age by that minimum transit
// (well under a millisecond with bridge and app on the same PC).
import { readFileSync } from 'node:fs'
import { isMain } from './lib/is-main.mjs'

export const SPEED_BANDS = [
  { id: 'idle', label: 'idle (< 1 mm/min)', min: 0, max: 1 },
  { id: 'slow', label: '1-600 mm/min', min: 1, max: 600 },
  { id: 'feed', label: '600-3000 mm/min', min: 600, max: 3000 },
  { id: 'fast', label: '3000-6000 mm/min', min: 3000, max: 6000 },
  { id: 'rapid', label: '6000+ mm/min', min: 6000, max: Infinity },
]

function cross(o, a, b) {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)
}

/** Lower convex hull of points sorted by x: the tightest line under all of them. */
function lowerHull(points) {
  const hull = []
  for (const p of points) {
    while (hull.length >= 2 && cross(hull[hull.length - 2], hull[hull.length - 1], p) <= 0) hull.pop()
    hull.push(p)
  }
  return hull
}

/** Map a bridge read time onto the app clock. Null when no sample can align them. */
export function bridgeToAppClock(samples) {
  const points = []
  for (const s of samples) {
    if (typeof s.readAtMs !== 'number') continue
    const at = typeof s.receivedAt === 'number' ? s.receivedAt : s.deliveredAt
    if (typeof at !== 'number') continue
    points.push({ x: s.readAtMs, y: at - s.readAtMs })
  }
  if (points.length === 0) return null
  points.sort((a, b) => a.x - b.x || a.y - b.y)
  const hull = lowerHull(points)
  const offsetAt = (x) => {
    if (hull.length === 1 || x <= hull[0].x) return hull[0].y
    const last = hull[hull.length - 1]
    if (x >= last.x) return last.y
    let lo = 0, hi = hull.length - 1
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1
      if (hull[mid].x <= x) lo = mid; else hi = mid
    }
    const a = hull[lo], b = hull[hi]
    return a.y + (b.y - a.y) * (x - a.x) / (b.x - a.x)
  }
  return { toApp: (readAtMs) => readAtMs + offsetAt(readAtMs), hullPoints: hull.length,
    fromWorker: samples.some(s => typeof s.receivedAt === 'number') }
}

function quantile(sorted, q) {
  if (sorted.length === 0) return null
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))]
}

function stats(values) {
  const sorted = values.filter(v => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b)
  if (sorted.length === 0) return { n: 0, worst: null, p50: null, p95: null, p99: null }
  return { n: sorted.length, worst: sorted[sorted.length - 1], p50: quantile(sorted, 0.5),
    p95: quantile(sorted, 0.95), p99: quantile(sorted, 0.99) }
}

const AXES = ['x', 'y', 'z', 'a', 'b', 'c']
function samePos(a, b) {
  if (!a || !b) return a === b
  return AXES.every(k => a[k] === b[k])
}
function linearDistance(a, b) {
  if (!a || !b) return null
  return Math.hypot((b.x ?? 0) - (a.x ?? 0), (b.y ?? 0) - (a.y ?? 0), (b.z ?? 0) - (a.z ?? 0))
}
function bandOf(speed) {
  return SPEED_BANDS.find(b => speed >= b.min && speed < b.max) ?? SPEED_BANDS[0]
}

const round = (v, d = 1) => (v === null || v === undefined ? null : Math.round(v * 10 ** d) / 10 ** d)

/** Build the gate report from a recording object. Pure: no I/O. */
export function buildDroTimingReport(session, limits = {}) {
  if (!session || session.kind !== 'liencam-dro-timing') throw new Error('not a LienCAM DRO timing recording')
  const samples = session.samples ?? []
  const clock = bridgeToAppClock(samples)
  // When to count a sample as read: the aligned bridge read, else first app receipt.
  const readTime = (s) => typeof s.readAtMs === 'number' && clock ? clock.toApp(s.readAtMs)
    : s.receivedAt ?? s.deliveredAt ?? s.appliedAt

  // Speed of each applied sample from its predecessor, on the bridge clock when present.
  const speedOf = new Array(samples.length).fill(0)
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1], b = samples[i]
    const dt = typeof a.readAtMs === 'number' && typeof b.readAtMs === 'number'
      ? b.readAtMs - a.readAtMs : b.appliedAt - a.appliedAt
    const d = linearDistance(a.machine ?? a.work, b.machine ?? b.work)
    speedOf[i] = d !== null && dt > 0 ? (d / dt) * 60_000 : speedOf[i - 1]
  }

  // Sequence order.
  let backwards = 0, gaps = 0, withSeq = 0, previousSeq = null
  for (const s of samples) {
    if (typeof s.seq !== 'number') continue
    withSeq++
    if (previousSeq !== null) {
      if (s.seq <= previousSeq) backwards++
      else gaps += s.seq - previousSeq - 1
    }
    previousSeq = s.seq
  }

  const painted = []
  for (let i = 0; i < samples.length; i++) if (typeof samples[i].paintedAt === 'number') painted.push(i)
  const ages = painted.map(i => samples[i].paintedAt - readTime(samples[i]))

  // Visible updates during motion: consecutive paints whose positions differ,
  // where the earlier paint was itself a change (the machine was already moving).
  const intervals = []   // { gap, displayedAge, band }
  let previousChanged = false
  for (let k = 1; k < painted.length; k++) {
    const a = samples[painted[k - 1]], b = samples[painted[k]]
    const changed = !samePos(a.machine, b.machine) || !samePos(a.work, b.work)
    if (changed && previousChanged) {
      intervals.push({ gap: b.paintedAt - a.paintedAt, displayedAge: b.paintedAt - readTime(a),
        band: bandOf(speedOf[painted[k - 1]]).id, at: a.paintedAt, seq: a.seq })
    }
    previousChanged = changed
  }

  const longestGap = intervals.reduce((m, iv) => (iv.gap > (m?.gap ?? -1) ? iv : m), null)
  const motionTime = intervals.reduce((t, iv) => t + iv.gap, 0)
  const stage = (from, to) => stats(samples.map(s =>
    typeof s[from] === 'number' && typeof s[to] === 'number' ? s[to] - s[from] : null))

  const bands = SPEED_BANDS.map(band => {
    const bandAges = painted.filter(i => bandOf(speedOf[i]).id === band.id)
      .map(i => samples[i].paintedAt - readTime(samples[i]))
    const bandIntervals = intervals.filter(iv => iv.band === band.id)
    const time = bandIntervals.reduce((t, iv) => t + iv.gap, 0)
    const age = stats(bandAges)
    return {
      band: band.id, label: band.label, painted: bandAges.length,
      worstAgeMs: round(age.worst), p95AgeMs: round(age.p95),
      longestGapMs: round(bandIntervals.reduce((m, iv) => Math.max(m, iv.gap), 0) || null),
      updatesPerSecond: time > 0 ? round(bandIntervals.length / (time / 1000), 2) : null,
    }
  })

  const mismatches = session.mismatches ?? []
  const byKind = {}
  for (const m of mismatches) {
    const key = `${m.kind} ${m.column} ${m.axis}`
    byKind[key] = (byKind[key] ?? 0) + 1
  }

  const age = stats(ages)
  const displayedAge = stats(intervals.map(iv => iv.displayedAge))
  const lastPainted = painted.length ? painted[painted.length - 1] : -1
  const report = {
    samples: samples.length,
    overflow: session.overflow ?? 0,
    painted: painted.length,
    superseded: samples.filter(s => s.superseded).length,
    notPaintedAtEnd: samples.length - 1 - lastPainted,
    clock: clock ? { aligned: true, from: clock.fromWorker ? 'worker receipt' : 'main-thread delivery',
      hullPoints: clock.hullPoints } : { aligned: false, from: 'no bridge readAtMs: ages start at app receipt' },
    sequence: { withSeq, backwards, skippedReads: gaps,
      workerReplaced: samples.reduce((t, s) => t + (s.replaced ?? 0), 0) },
    ageReadToPaintMs: { worst: round(age.worst), p50: round(age.p50), p95: round(age.p95), p99: round(age.p99) },
    worstDisplayedAgeMs: round(displayedAge.worst),
    longestVisibleGapMs: longestGap ? round(longestGap.gap) : null,
    longestVisibleGapAt: longestGap ? { seq: longestGap.seq, paintedAt: longestGap.at } : null,
    updatesPerSecond: motionTime > 0 ? round(intervals.length / (motionTime / 1000), 2) : null,
    stagesMs: {
      readToWorker: clock ? stats(samples.map(s => typeof s.receivedAt === 'number' && typeof s.readAtMs === 'number'
        ? s.receivedAt - clock.toApp(s.readAtMs) : null)) : null,
      workerToMain: stage('receivedAt', 'deliveredAt'),
      mainToStore: stage('deliveredAt', 'appliedAt'),
      storeToCommit: stage('appliedAt', 'committedAt'),
      commitToPaint: stage('committedAt', 'paintedAt'),
    },
    bands,
    mismatchCount: mismatches.length,
    mismatchesByKind: byKind,
    firstMismatches: mismatches.slice(0, 20),
    failures: [],
  }
  for (const k of Object.keys(report.stagesMs)) {
    const s = report.stagesMs[k]
    if (s) report.stagesMs[k] = { n: s.n, worst: round(s.worst), p50: round(s.p50), p95: round(s.p95) }
  }
  if (mismatches.length) report.failures.push(`${mismatches.length} display/offset mismatches`)
  if (backwards) report.failures.push(`${backwards} bridge sequence numbers went backwards`)
  if (typeof limits.maxAgeMs === 'number' && age.worst !== null && age.worst > limits.maxAgeMs)
    report.failures.push(`worst read-to-paint age ${round(age.worst)} ms > ${limits.maxAgeMs} ms`)
  if (typeof limits.maxGapMs === 'number' && longestGap && longestGap.gap > limits.maxGapMs)
    report.failures.push(`longest visible gap ${round(longestGap.gap)} ms > ${limits.maxGapMs} ms`)
  return report
}

export function formatDroTimingReport(r) {
  const ms = v => (v === null || v === undefined ? '-' : `${v} ms`)
  const lines = [
    `DRO timing: ${r.samples} samples applied, ${r.painted} painted, ${r.superseded} replaced before paint, ${r.notPaintedAtEnd} not painted at the end${r.overflow ? `, ${r.overflow} over the cap` : ''}`,
    `Clock: ${r.clock.aligned ? `bridge read aligned by ${r.clock.from} (${r.clock.hullPoints} envelope points)` : r.clock.from}`,
    `Sequence: ${r.sequence.withSeq} numbered, ${r.sequence.backwards} backwards, ${r.sequence.skippedReads} reads not delivered, ${r.sequence.workerReplaced} replaced in the worker`,
    `Worst age read to paint: ${ms(r.ageReadToPaintMs.worst)} (p50 ${ms(r.ageReadToPaintMs.p50)}, p95 ${ms(r.ageReadToPaintMs.p95)}, p99 ${ms(r.ageReadToPaintMs.p99)})`,
    `Worst displayed age before the next update: ${ms(r.worstDisplayedAgeMs)}`,
    `Longest visible update gap in motion: ${ms(r.longestVisibleGapMs)}`,
    `Update rate in motion: ${r.updatesPerSecond ?? '-'} per second`,
    `Mismatches: ${r.mismatchCount}${r.mismatchCount ? ' ' + JSON.stringify(r.mismatchesByKind) : ''}`,
    '',
    'Stage (worst / p95):',
    ...Object.entries(r.stagesMs).map(([k, s]) => `  ${k.padEnd(14)} ${s ? `${ms(s.worst)} / ${ms(s.p95)} (n ${s.n})` : '-'}`),
    '',
    'Speed band            painted  worst age  p95 age  longest gap  updates/s',
    ...r.bands.map(b => `  ${b.label.padEnd(20)} ${String(b.painted).padStart(6)}  ${ms(b.worstAgeMs).padStart(9)}  ${ms(b.p95AgeMs).padStart(7)}  ${ms(b.longestGapMs).padStart(11)}  ${String(b.updatesPerSecond ?? '-').padStart(9)}`),
  ]
  for (const m of r.firstMismatches) {
    lines.push(`  mismatch seq ${m.seq ?? '-'} ${m.kind} ${m.column} ${m.axis}: shows "${m.shown}", expected "${m.expected}" (${m.detail})`)
  }
  lines.push('', r.failures.length ? `FAIL: ${r.failures.join('; ')}` : 'PASS')
  return lines.join('\n')
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2)
  const file = args.find(a => !a.startsWith('--') && !/^\d+(\.\d+)?$/.test(a))
  const limitArg = (name) => {
    const i = args.indexOf(name)
    return i >= 0 ? Number(args[i + 1]) : undefined
  }
  if (!file) {
    console.error('usage: node tools/dro-timing-report.mjs <recording.json> [--json] [--max-age-ms N] [--max-gap-ms N]')
    process.exit(2)
  }
  const report = buildDroTimingReport(JSON.parse(readFileSync(file, 'utf8')),
    { maxAgeMs: limitArg('--max-age-ms'), maxGapMs: limitArg('--max-gap-ms') })
  console.log(args.includes('--json') ? JSON.stringify(report, null, 2) : formatDroTimingReport(report))
  process.exit(report.failures.length ? 1 : 0)
}
