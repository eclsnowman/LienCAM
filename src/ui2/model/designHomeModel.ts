// Design redo step 3 (Design home and the part switcher): what Design shows with no part open, read
// from the project. Pure (same project, same answer): every part grouped by bed, each bed's setups
// side by side, then the parts no setup links. A part in two setups shows in both. The part switcher
// in the part bar reads the same groups, each part once (under its first setup).
import { bedOfSetup, bedsOf, machineOfBed, setupsOfBed } from '../../lib/project/beds'
import type { ImportedGeometry, Project, Vec2 } from '../../types'
import type { LibraryPart } from './partsLibraryModel'
import { setupLetter } from './partsLibraryModel'

export type HomeProject = Pick<Project, 'beds' | 'setups' | 'machine' | 'geometry' | 'workholding'> & { readonly activeSetupId?: string | null }

export interface HomeSetup {
  readonly id: string
  readonly letter: string
  readonly name: string
  readonly parts: readonly LibraryPart[]
}

export interface HomeBed {
  readonly id: string
  readonly name: string
  readonly machine: string
  /** The setup New part and Import on this bed land in: the active setup when it is on this bed,
   *  else the bed's first setup. Null for a bed with no setups. */
  readonly targetSetupId: string | null
  readonly setups: readonly HomeSetup[]
}

export interface DesignHomeGroups {
  readonly beds: readonly HomeBed[]
  /** The parts no setup links ("Not in a setup yet"). */
  readonly loose: readonly LibraryPart[]
}

/** Does `p` match the Find field (its name holds the words; case does not matter)? */
export function matchesFind(p: LibraryPart, find: string): boolean {
  const words = find.trim().toLowerCase()
  return words === '' || p.name.toLowerCase().includes(words)
}

/** The setup New part and Import on `bedId` land in (see HomeBed.targetSetupId). */
export function targetSetupOfBed(project: HomeProject, bedId: string): string | null {
  const bed = bedsOf(project).find(b => b.id === bedId)
  if (bed === undefined || bed.setupIds.length === 0) return null
  const active = project.activeSetupId ?? null
  return active !== null && bed.setupIds.includes(active) ? active : bed.setupIds[0]
}

/** Design home: every bed with its setups and their parts, then the loose parts. With a Find, a
 *  setup keeps only its matching parts; beds always show (each bed starts with New part and
 *  Import). */
export function designHomeGroups(project: HomeProject, parts: readonly LibraryPart[], find = ''): DesignHomeGroups {
  const shown = parts.filter(p => matchesFind(p, find))
  const letters = new Map(project.setups.map((s, i) => [s.id, setupLetter(i)]))
  const beds = bedsOf(project).map((bed): HomeBed => ({
    id: bed.id,
    name: bed.name,
    machine: machineOfBed(project, bed).name,
    targetSetupId: targetSetupOfBed(project, bed.id),
    setups: setupsOfBed(project, bed).map(setup => ({
      id: setup.id,
      letter: letters.get(setup.id) ?? '',
      name: setup.name,
      parts: shown.filter(p => p.usedIn.some(c => c.setupId === setup.id)),
    })),
  }))
  return { beds, loose: shown.filter(p => p.usedIn.length === 0) }
}

export interface SwitcherGroup {
  /** "Bed 1 › Setup A", or null for the parts no setup links. */
  readonly bed: string | null
  readonly setup: string | null
  readonly key: string
  readonly parts: readonly LibraryPart[]
}

/** The part switcher's groups: bed › setup, each part once, under the first setup that uses it; then
 *  the parts no setup links. Empty groups are left out. */
export function switcherGroups(project: HomeProject, parts: readonly LibraryPart[], find = ''): SwitcherGroup[] {
  const shown = parts.filter(p => matchesFind(p, find))
  const out: SwitcherGroup[] = []
  for (const setup of project.setups) {
    const own = shown.filter(p => p.usedIn[0]?.setupId === setup.id)
    if (own.length === 0) continue
    out.push({ bed: bedOfSetup(project, setup.id)?.name ?? null, setup: setup.name, key: setup.id, parts: own })
  }
  const loose = shown.filter(p => p.usedIn.length === 0)
  if (loose.length > 0) out.push({ bed: null, setup: null, key: 'loose', parts: loose })
  return out
}

// ---------------------------------------------------------------- card pictures

/** A part's 2D outline for its card: polylines fitted into a 100 x 64 box (y down), at most
 *  `budget` points in all. Null when the part has no loops to draw (a 3D part whose rows hold only
 *  a body). */
export interface Outline {
  /** `color` is the line's layer colour ('#rrggbb'), as the open part draws it; absent when its
   *  layer has none (the card's own colour then). */
  readonly lines: readonly { readonly points: string; readonly closed: boolean; readonly hole: boolean; readonly color?: string }[]
}

const BOX_W = 100
const BOX_H = 64
const PAD = 6

const HEX = /^#[0-9a-f]{6}$/i

function loopsOfPart(geometry: readonly ImportedGeometry[], p: LibraryPart): { points: Vec2[]; closed: boolean; hole: boolean; color?: string }[] {
  const rows = new Set(p.geometryIds)
  const own = geometry.filter(g => rows.has(g.id) || (p.kind === 'model-item' && g.configurationId === undefined && (g.modelItemId === p.id || g.partItemId === p.id)))
  return own.flatMap(g => {
    const colors = new Map((g.layers2d ?? []).filter(l => HEX.test(l.color)).map(l => [l.id, l.color]))
    return (g.loops ?? [])
      .filter(l => p.layerId === undefined || l.layerId === p.layerId)
      .filter(l => l.points.length > 1)
      .map(l => ({ points: l.points, closed: l.closed, hole: l.type === 'hole', color: colors.get(l.layerId) }))
  })
}

/** An SVG coordinate to a tenth of a card unit (picture data, not a length shown to anyone). */
const tenth = (v: number) => Math.round(v * 10) / 10

export function partOutline(geometry: readonly ImportedGeometry[], p: LibraryPart, budget = 600): Outline | null {
  const loops = loopsOfPart(geometry, p)
  if (loops.length === 0) return null
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const l of loops) for (const pt of l.points) {
    if (pt.x < minX) minX = pt.x
    if (pt.x > maxX) maxX = pt.x
    if (pt.y < minY) minY = pt.y
    if (pt.y > maxY) maxY = pt.y
  }
  const w = maxX - minX
  const h = maxY - minY
  if (!(w > 0 || h > 0)) return null
  const scale = Math.min((BOX_W - 2 * PAD) / (w || 1), (BOX_H - 2 * PAD) / (h || 1))
  const ox = (BOX_W - w * scale) / 2
  const oy = (BOX_H - h * scale) / 2
  const total = loops.reduce((n, l) => n + l.points.length, 0)
  const step = Math.max(1, Math.ceil(total / budget))
  const lines = loops.map(l => {
    const kept = l.points.filter((_, i) => i % step === 0 || i === l.points.length - 1)
    return {
      points: kept.map(pt => `${tenth(ox + (pt.x - minX) * scale)},${tenth(oy + (maxY - pt.y) * scale)}`).join(' '),
      closed: l.closed,
      hole: l.hole,
      ...(l.color === undefined ? {} : { color: l.color }),
    }
  })
  return { lines }
}
