import { ISO_METRIC_PITCHES } from './isoMetricThreads'

// ── Thread-size presets ───────────────────────────────────────────────────────
//
// A plain data table of common standard thread sizes used to batch-fill the
// thread-milling params UI (majorDiameter + pitch). Selecting a preset is a
// convenience only; the user can still edit any field afterwards ("Custom").
//
// UNITS: every numeric field here is in MILLIMETRES (mm).
//   - majorDiameter: nominal thread major diameter in mm (e.g. 10 for M10).
//   - pitch:         mm advanced per revolution.
//   - tpi:           ONLY present for imperial (UNC/UNF/UNEF) entries, as the
//                    original spec value (threads per inch). For those entries
//                    pitch is DERIVED as pitch_mm = 25.4 / tpi. Metric entries
//                    omit tpi (they are pitch-native).
//   - tapDrill:      recommended tap-drill diameter in mm (~100% engagement
//                    approximation = majorDiameter - pitch). Optional.
//   - series:        which standard family the entry belongs to (e.g.
//                    'metric-coarse', 'metric-fine', 'UNC', 'UNF', 'UNEF').
//
// Imperial major diameters are likewise converted to mm from their nominal
// fractional-inch sizes (e.g. 1/4" = 6.35 mm, 3/8" = 9.525 mm).

export interface ThreadPreset {
  id: string
  label: string
  majorDiameter: number // mm
  pitch: number         // mm per revolution
  tpi?: number          // imperial spec value (threads per inch); pitch = 25.4 / tpi
  tapDrill?: number     // mm; recommended tap-drill (~major - pitch)
  series?: string       // 'metric-coarse' | 'metric-fine' | 'UNC' | 'UNF' | 'UNEF'
}

/** Inches -> millimetres. */
const INCH_MM = 25.4

/** Convert threads-per-inch to a metric pitch (mm per revolution). */
const tpiToPitchMm = (tpi: number): number => INCH_MM / tpi

// ──────────────────────────────────────────────────────────────────────────────
// CURATED dropdown list (DO NOT reorder / rename / change ids).
// This is the short hand-picked list the NewOperationModal preset dropdown maps
// over. findThreadPreset() resolves against THIS list. Keep it stable.
// ──────────────────────────────────────────────────────────────────────────────
export const THREAD_PRESETS: readonly ThreadPreset[] = [
  // ── Metric coarse (pitch-native, mm) ──
  { id: 'M3x0.5',   label: 'M3 x 0.5',   majorDiameter: 3,  pitch: 0.5 },
  { id: 'M4x0.7',   label: 'M4 x 0.7',   majorDiameter: 4,  pitch: 0.7 },
  { id: 'M5x0.8',   label: 'M5 x 0.8',   majorDiameter: 5,  pitch: 0.8 },
  { id: 'M6x1.0',   label: 'M6 x 1.0',   majorDiameter: 6,  pitch: 1.0 },
  { id: 'M8x1.25',  label: 'M8 x 1.25',  majorDiameter: 8,  pitch: 1.25 },
  { id: 'M10x1.5',  label: 'M10 x 1.5',  majorDiameter: 10, pitch: 1.5 },
  { id: 'M12x1.75', label: 'M12 x 1.75', majorDiameter: 12, pitch: 1.75 },
  { id: 'M16x2.0',  label: 'M16 x 2.0',  majorDiameter: 16, pitch: 2.0 },
  { id: 'M20x2.5',  label: 'M20 x 2.5',  majorDiameter: 20, pitch: 2.5 },
  { id: 'M24x3.0',  label: 'M24 x 3.0',  majorDiameter: 24, pitch: 3.0 },

  // ── Imperial UNC (coarse); pitch derived from tpi, diameter converted to mm ──
  { id: '1/4-20-UNC',  label: '1/4-20 UNC',  majorDiameter: 6.35,  pitch: tpiToPitchMm(20), tpi: 20 },
  { id: '5/16-18-UNC', label: '5/16-18 UNC', majorDiameter: 7.9375, pitch: tpiToPitchMm(18), tpi: 18 },
  { id: '3/8-16-UNC',  label: '3/8-16 UNC',  majorDiameter: 9.525, pitch: tpiToPitchMm(16), tpi: 16 },
  { id: '1/2-13-UNC',  label: '1/2-13 UNC',  majorDiameter: 12.7,  pitch: tpiToPitchMm(13), tpi: 13 },

  // ── Imperial UNF (fine); pitch derived from tpi, diameter converted to mm ──
  { id: '1/4-28-UNF',  label: '1/4-28 UNF',  majorDiameter: 6.35,  pitch: tpiToPitchMm(28), tpi: 28 },
  { id: '3/8-24-UNF',  label: '3/8-24 UNF',  majorDiameter: 9.525, pitch: tpiToPitchMm(24), tpi: 24 },
]

/** Look up a preset by its id. Returns undefined for unknown ids (incl. ""). */
export function findThreadPreset(id: string): ThreadPreset | undefined {
  return THREAD_PRESETS.find(p => p.id === id)
}

// ──────────────────────────────────────────────────────────────────────────────
// COMPREHENSIVE snap source.
//
// THREAD_STANDARDS is a broad, authoritative table of standard thread sizes used
// by the nearest-snap helpers (findThreadByMajor / findThreadByBore) so the UI
// can suggest a thread spec from a measured boss OD or bore diameter. It is kept
// SEPARATE from the curated THREAD_PRESETS dropdown above so that growing the
// snap table never disturbs the dropdown contents/order.
//
// tap-drill convention (uniform + testable): tapDrill = majorDiameter - pitch.
// This is the standard ~100%-engagement approximation. We apply it consistently
// to metric AND imperial entries (rather than gauge-letter drill charts) so the
// rule is a single formula everywhere. Spot-check examples that come out exact:
//   M10 x 1.5 -> 8.5,  M6 x 1.0 -> 5.0,  M16 x 2.0 -> 14.0.
// ──────────────────────────────────────────────────────────────────────────────

/** Build a metric entry; tapDrill derived as major - pitch. */
const metric = (
  id: string,
  label: string,
  major: number,
  pitch: number,
  series: 'metric-coarse' | 'metric-fine',
): ThreadPreset => ({
  id,
  label,
  series,
  majorDiameter: major,
  pitch,
  tapDrill: major - pitch,
})

/**
 * Build an imperial entry from a nominal inch size + tpi.
 * majorDiameter and tapDrill are converted to mm; pitch = 25.4 / tpi.
 */
const imperial = (
  size: string,        // display size, e.g. '#10', '1/4', '1'
  inch: number,        // nominal major diameter in inches
  tpi: number,
  series: 'UNC' | 'UNF' | 'UNEF',
): ThreadPreset => {
  const major = inch * INCH_MM
  const pitch = tpiToPitchMm(tpi)
  return {
    id: `${size}-${tpi}-${series}`,
    label: `${size}-${tpi} ${series}`,
    series,
    majorDiameter: major,
    pitch,
    tpi,
    tapDrill: major - pitch,
  }
}

/** Numbered imperial gauge -> nominal major diameter in inches: 0.060 + 0.013*N. */
const numberedInch = (n: number): number => 0.060 + 0.013 * n

export const THREAD_STANDARDS: readonly ThreadPreset[] = [
  // ── Metric coarse (ISO 261) ── tapDrill = major - pitch ──
  metric('M1.6x0.35', 'M1.6 x 0.35', 1.6, 0.35, 'metric-coarse'),
  metric('M2x0.4',    'M2 x 0.4',    2,    0.4,  'metric-coarse'),
  metric('M2.5x0.45', 'M2.5 x 0.45', 2.5,  0.45, 'metric-coarse'),
  metric('M3x0.5',    'M3 x 0.5',    3,    0.5,  'metric-coarse'),
  metric('M4x0.7',    'M4 x 0.7',    4,    0.7,  'metric-coarse'),
  metric('M5x0.8',    'M5 x 0.8',    5,    0.8,  'metric-coarse'),
  metric('M6x1.0',    'M6 x 1.0',    6,    1.0,  'metric-coarse'),
  metric('M8x1.25',   'M8 x 1.25',   8,    1.25, 'metric-coarse'),
  metric('M10x1.5',   'M10 x 1.5',   10,   1.5,  'metric-coarse'),
  metric('M12x1.75',  'M12 x 1.75',  12,   1.75, 'metric-coarse'),
  metric('M14x2.0',   'M14 x 2.0',   14,   2.0,  'metric-coarse'),
  metric('M16x2.0',   'M16 x 2.0',   16,   2.0,  'metric-coarse'),
  metric('M20x2.5',   'M20 x 2.5',   20,   2.5,  'metric-coarse'),
  metric('M24x3.0',   'M24 x 3.0',   24,   3.0,  'metric-coarse'),
  metric('M30x3.5',   'M30 x 3.5',   30,   3.5,  'metric-coarse'),
  metric('M36x4.0',   'M36 x 4.0',   36,   4.0,  'metric-coarse'),
  metric('M42x4.5',   'M42 x 4.5',   42,   4.5,  'metric-coarse'),
  metric('M48x5.0',   'M48 x 5.0',   48,   5.0,  'metric-coarse'),
  metric('M56x5.5',   'M56 x 5.5',   56,   5.5,  'metric-coarse'),
  metric('M64x6.0',   'M64 x 6.0',   64,   6.0,  'metric-coarse'),

  // ── Metric fine (common) ── tapDrill = major - pitch ──
  metric('M8x1.0',    'M8 x 1.0',    8,    1.0,  'metric-fine'),
  metric('M10x1.0',   'M10 x 1.0',   10,   1.0,  'metric-fine'),
  metric('M10x1.25',  'M10 x 1.25',  10,   1.25, 'metric-fine'),
  metric('M12x1.0',   'M12 x 1.0',   12,   1.0,  'metric-fine'),
  metric('M12x1.25',  'M12 x 1.25',  12,   1.25, 'metric-fine'),
  metric('M12x1.5',   'M12 x 1.5',   12,   1.5,  'metric-fine'),
  metric('M16x1.5',   'M16 x 1.5',   16,   1.5,  'metric-fine'),
  metric('M20x1.5',   'M20 x 1.5',   20,   1.5,  'metric-fine'),
  metric('M24x2.0',   'M24 x 2.0',   24,   2.0,  'metric-fine'),

  // ── Imperial UNC (coarse) ── numbered major = 0.060 + 0.013*N inch ──
  imperial('#4',   numberedInch(4),  40, 'UNC'),
  imperial('#6',   numberedInch(6),  32, 'UNC'),
  imperial('#8',   numberedInch(8),  32, 'UNC'),
  imperial('#10',  numberedInch(10), 24, 'UNC'),
  imperial('1/4',  1 / 4,  20, 'UNC'),
  imperial('5/16', 5 / 16, 18, 'UNC'),
  imperial('3/8',  3 / 8,  16, 'UNC'),
  imperial('7/16', 7 / 16, 14, 'UNC'),
  imperial('1/2',  1 / 2,  13, 'UNC'),
  imperial('5/8',  5 / 8,  11, 'UNC'),
  imperial('3/4',  3 / 4,  10, 'UNC'),
  imperial('1',    1,       8, 'UNC'),

  // ── Imperial UNF (fine) ──
  imperial('#6',   numberedInch(6),  40, 'UNF'),
  imperial('#8',   numberedInch(8),  36, 'UNF'),
  imperial('#10',  numberedInch(10), 32, 'UNF'),
  imperial('1/4',  1 / 4,  28, 'UNF'),
  imperial('5/16', 5 / 16, 24, 'UNF'),
  imperial('3/8',  3 / 8,  24, 'UNF'),
  imperial('1/2',  1 / 2,  20, 'UNF'),
  imperial('5/8',  5 / 8,  18, 'UNF'),
  imperial('3/4',  3 / 4,  16, 'UNF'),

  // ── Imperial UNEF (extra fine, common) ──
  imperial('1/4',  1 / 4,  32, 'UNEF'),
  imperial('5/16', 5 / 16, 32, 'UNEF'),
  imperial('3/8',  3 / 8,  32, 'UNEF'),
]

/**
 * Pick the THREAD_STANDARDS entry nearest some measured value, within `tol` mm.
 * `key` selects which field to compare (majorDiameter or tapDrill).
 * Tie rule: smallest absolute difference first; on an exact diff tie, the
 * coarsest pitch (largest pitch) wins.
 */
function nearestStandard(
  value: number,
  tol: number,
  key: 'majorDiameter' | 'tapDrill',
): ThreadPreset | undefined {
  let best: ThreadPreset | undefined
  let bestDiff = Infinity
  for (const entry of THREAD_STANDARDS) {
    const ref = entry[key]
    if (ref === undefined) continue
    const diff = Math.abs(ref - value)
    if (diff > tol) continue
    if (
      diff < bestDiff ||
      // tie on distance -> prefer the coarsest pitch (largest pitch)
      (diff === bestDiff && best !== undefined && entry.pitch > best.pitch)
    ) {
      best = entry
      bestDiff = diff
    }
  }
  return best
}

/**
 * Given a measured OUTER diameter (boss OD), return the THREAD_STANDARDS entry
 * whose majorDiameter is nearest within `tol` mm; undefined if none within tol.
 */
export function findThreadByMajor(diameter: number, tol = 0.4): ThreadPreset | undefined {
  return nearestStandard(diameter, tol, 'majorDiameter')
}

/**
 * Given a measured BORE (tap-drill hole) diameter, return the THREAD_STANDARDS
 * entry whose tapDrill is nearest within `tol` mm; undefined if none within tol.
 */
export function findThreadByBore(diameter: number, tol = 0.4): ThreadPreset | undefined {
  return nearestStandard(diameter, tol, 'tapDrill')
}

// ──────────────────────────────────────────────────────────────────────────────
// WO-3344: PIPE threads and the TAPPED-HOLE designation catalogue.
//
// The subset and its rules follow SolidCraft's thread catalogue (upstream pin
// 29acaf8642e987f02679ead4c3bde7f57e4cb514, docs/thread-catalogue.md and
// docs/hole-presets.md, MIT OR Apache-2.0); the numbers are the standards'
// own (ISO 261/262 metric, ASME B1.1 unified, ISO 228-1 G, ISO 7-1 Rp):
//   - unified pitch is exactly 25.4 / TPI;
//   - pipe labels are NOMINAL bore sizes, not diameters (G 1/4 has a 13.157 mm
//     major, not 6.35);
//   - unified pilot drills are the published 75% cut-tap column;
//   - metric pilot = major - pitch;
//   - pipe pilots are the usual tap-drill chart values.
// A pilot is a starting recommendation the operator can override everywhere.
//
// Kept SEPARATE from THREAD_STANDARDS so the bore/boss snap helpers above
// (findThreadByMajor / findThreadByBore) answer exactly what they answered
// before pipe sizes existed.
// ──────────────────────────────────────────────────────────────────────────────

export type TappedThreadSeries = 'metric-coarse' | 'metric-fine' | 'UNC' | 'UNF' | 'G' | 'Rp'

export interface TappedThread extends ThreadPreset {
  series: TappedThreadSeries
  /** mm; the drill the hole is made with before it is threaded */
  pilotDiameter: number
}

/** Pipe-thread entry (55 deg Whitworth form): nominal size, TPI, true major (mm), pilot (mm). */
const pipe = (series: 'G' | 'Rp', size: string, tpi: number, major: number, pilot: number): TappedThread => ({
  id: `${series}${size}`,
  label: `${series} ${size}`,
  series,
  majorDiameter: major,
  pitch: tpiToPitchMm(tpi),
  tpi,
  tapDrill: pilot,
  pilotDiameter: pilot,
})

/** G (BSPP, ISO 228-1) parallel pipe threads. */
export const G_PIPE_THREADS: readonly TappedThread[] = [
  pipe('G', '1/8', 28, 9.728, 8.8),
  pipe('G', '1/4', 19, 13.157, 11.8),
  pipe('G', '3/8', 19, 16.662, 15.25),
  pipe('G', '1/2', 14, 20.955, 19),
  pipe('G', '3/4', 14, 26.441, 24.5),
  pipe('G', '1', 11, 33.249, 30.75),
]

/** Rp (ISO 7-1 parallel internal, mates a taper R) pipe threads: same major and
 *  pitch as G, the smaller pilot the taper-sealing fit is drilled with. */
export const RP_PIPE_THREADS: readonly TappedThread[] = [
  pipe('Rp', '1/8', 28, 9.728, 8.4),
  pipe('Rp', '1/4', 19, 13.157, 11.2),
  pipe('Rp', '3/8', 19, 16.662, 14.75),
  pipe('Rp', '1/2', 14, 20.955, 18.25),
  pipe('Rp', '3/4', 14, 26.441, 23.75),
  pipe('Rp', '1', 11, 33.249, 30),
]

/** Every G and Rp row. */
export const PIPE_THREAD_STANDARDS: readonly TappedThread[] = [...G_PIPE_THREADS, ...RP_PIPE_THREADS]

/** '0.8', '1.0', '1.25': the pitch the way the ids above spell it. */
const pitchText = (pitch: number): string => (Number.isInteger(pitch) ? pitch.toFixed(1) : String(pitch))

const tappedMetric = (major: number, pitch: number, series: 'metric-coarse' | 'metric-fine'): TappedThread => ({
  id: `M${major}x${pitchText(pitch)}`,
  label: `M${major} x ${pitchText(pitch)}`,
  series,
  majorDiameter: major,
  pitch,
  tapDrill: major - pitch,
  pilotDiameter: Math.round((major - pitch) * 1000) / 1000,
})

/** Unified entry; `pilotInch` is the 75% cut-tap drill from the published chart. */
const tappedUnified = (size: string, inch: number, tpi: number, series: 'UNC' | 'UNF', pilotInch: number): TappedThread => ({
  id: `${size}-${tpi}-${series}`,
  label: `${size}-${tpi} ${series}`,
  series,
  majorDiameter: inch * INCH_MM,
  pitch: tpiToPitchMm(tpi),
  tpi,
  tapDrill: pilotInch * INCH_MM,
  pilotDiameter: pilotInch * INCH_MM,
})

/** The designations a Model hole can be tapped with, in dialog order. */
export const TAPPED_HOLE_THREADS: readonly TappedThread[] = [
  // ISO 261 Table 2, grouped as the dialog's coarse/fine sections.
  ...ISO_METRIC_PITCHES.filter(([, coarse]) => coarse > 0)
    .map(([major, coarse]) => tappedMetric(major, coarse, 'metric-coarse')),
  ...ISO_METRIC_PITCHES.flatMap(([major, , ...fine]) =>
    fine.map(pitch => tappedMetric(major, pitch, 'metric-fine'))),
  // ── UNC, pilot = 75% cut-tap drill (number/letter drills as decimal inch) ──
  tappedUnified('#4', numberedInch(4), 40, 'UNC', 0.089),     // #43
  tappedUnified('#6', numberedInch(6), 32, 'UNC', 0.1065),    // #36
  tappedUnified('#8', numberedInch(8), 32, 'UNC', 0.136),     // #29
  tappedUnified('#10', numberedInch(10), 24, 'UNC', 0.1495),  // #25
  tappedUnified('#12', numberedInch(12), 24, 'UNC', 0.177),   // #16
  tappedUnified('1/4', 1 / 4, 20, 'UNC', 0.201),              // #7
  tappedUnified('5/16', 5 / 16, 18, 'UNC', 0.257),            // F
  tappedUnified('3/8', 3 / 8, 16, 'UNC', 5 / 16),
  tappedUnified('7/16', 7 / 16, 14, 'UNC', 0.368),            // U
  tappedUnified('1/2', 1 / 2, 13, 'UNC', 27 / 64),
  tappedUnified('5/8', 5 / 8, 11, 'UNC', 17 / 32),
  tappedUnified('3/4', 3 / 4, 10, 'UNC', 21 / 32),
  tappedUnified('7/8', 7 / 8, 9, 'UNC', 49 / 64),
  tappedUnified('1', 1, 8, 'UNC', 7 / 8),
  // ── UNF ──
  tappedUnified('#4', numberedInch(4), 48, 'UNF', 0.0935),    // #42
  tappedUnified('#6', numberedInch(6), 40, 'UNF', 0.113),     // #33
  tappedUnified('#8', numberedInch(8), 36, 'UNF', 0.136),     // #29
  tappedUnified('#10', numberedInch(10), 32, 'UNF', 0.159),   // #21
  tappedUnified('#12', numberedInch(12), 28, 'UNF', 0.182),   // #14
  tappedUnified('1/4', 1 / 4, 28, 'UNF', 0.213),              // #3
  tappedUnified('5/16', 5 / 16, 24, 'UNF', 0.272),            // I
  tappedUnified('3/8', 3 / 8, 24, 'UNF', 0.332),              // Q
  tappedUnified('7/16', 7 / 16, 20, 'UNF', 25 / 64),
  tappedUnified('1/2', 1 / 2, 20, 'UNF', 29 / 64),
  tappedUnified('5/8', 5 / 8, 18, 'UNF', 37 / 64),
  tappedUnified('3/4', 3 / 4, 16, 'UNF', 11 / 16),
  tappedUnified('7/8', 7 / 8, 14, 'UNF', 13 / 16),
  tappedUnified('1', 1, 12, 'UNF', 59 / 64),
  // ── pipe ──
  ...G_PIPE_THREADS,
  ...RP_PIPE_THREADS,
]

/** Look up a tapped-hole designation by id ('M5x0.8', '1/4-20-UNC', 'G1/4', ...). */
export function findTappedThread(id: string): TappedThread | undefined {
  return TAPPED_HOLE_THREADS.find(t => t.id === id)
}

/** What a tapped Model hole stores beside its (pilot-sized) hole style. The
 *  solid is the pilot hole; this is metadata, drawn cosmetically, never a helix. */
export interface HoleThread {
  /** a TAPPED_HOLE_THREADS id */
  designation: string
  /** mm of full thread below the hole's top, independent of the drill depth */
  tapDepth: number
  /** included angle of the drill point, degrees (118 for a jobber drill) */
  drillPointDeg: number
}

export const DEFAULT_DRILL_POINT_DEG = 118

/** What is wrong with a stored thread, as a code the caller words. */
export type HoleThreadProblem = 'missing' | 'designation' | 'tapDepth' | 'tapDeeperThanHole' | 'drillPoint'

/** Why a stored thread cannot be used, or undefined. `drillDepth` is the
 *  blind drill depth (undefined for a through hole): a thread can only be cut
 *  where the hole is. */
export function holeThreadProblem(thread: unknown, drillDepth: number | undefined): HoleThreadProblem | undefined {
  if (typeof thread !== 'object' || thread === null) return 'missing'
  const t = thread as Partial<HoleThread>
  if (typeof t.designation !== 'string' || findTappedThread(t.designation) === undefined) return 'designation'
  if (typeof t.tapDepth !== 'number' || !Number.isFinite(t.tapDepth) || t.tapDepth <= 0) return 'tapDepth'
  if (drillDepth !== undefined && t.tapDepth > drillDepth + 1e-9) return 'tapDeeperThanHole'
  if (typeof t.drillPointDeg !== 'number' || !Number.isFinite(t.drillPointDeg) || t.drillPointDeg <= 0 || t.drillPointDeg >= 180) return 'drillPoint'
  return undefined
}
