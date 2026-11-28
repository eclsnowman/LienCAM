// WO-3302: the Tool library's pure rules, apart from React: the blank tool, the Browser's filter
// and sort, the cutting data derived from the preset, the profile as steps from the tip up, and
// the export shape. The window and its view-model hook only call these.
import { rpmInMachineRange, type SpindleRangeMachine } from '../../lib/machine/spindleRange'
import { normalizeToolCutHand } from '../../lib/tool/cutHand'
import { buildToolProfile } from '../../lib/tool/toolProfile'
import { TOOL_TYPE_ORDER } from '../../lib/tool/toolMeta'
import { serializeHolderForFusion } from '../../lib/fusionImporter'
import type { FeedsAndSpeeds, Tool, ToolHolder, ToolMaterial, ToolType } from '../../types'

export const TOOL_MATERIALS: readonly ToolMaterial[] = ['carbide', 'hss', 'cobalt', 'ceramic', 'diamond_coated']
export const TOOL_COATINGS = ['none', 'tin', 'ticn', 'tialn', 'dlc', 'zrn'] as const
export const COOLANTS = ['none', 'flood', 'mist', 'air'] as const
export const SORT_MODES = ['type', 'name', 'diameter', 'tnumber'] as const
export type SortMode = (typeof SORT_MODES)[number]

/** The cutting data a tool of this type and size starts with: the library's 6 mm defaults, scaled
 *  to the diameter (feed per tooth and depth stay in proportion), and the slower drill cycle for a
 *  drill (M3 B11: the Operation card's starter tools and the Tool library's type change share it). */
export function cuttingDataFor(type: ToolType, diameter: number, flutes: number, base: FeedsAndSpeeds): FeedsAndSpeeds {
  const scale = Math.max(0.25, Math.min(2, diameter / 6))
  const round = (v: number, step: number) => Math.max(step, Math.round(v / step) * step)
  if (type === 'drill') {
    return { ...base, rpm: Math.min(base.rpm, 3000), feedRate: 150, plungeRate: 150, depthOfCut: round(diameter, 0.5), stepover: 0 }
  }
  return {
    ...base,
    feedRate: round(base.feedRate * scale * (flutes / 2), 50),
    plungeRate: round(base.plungeRate * scale, 25),
    rampFeedrate: round((base.rampFeedrate ?? base.feedRate / 2) * scale, 25),
    leadInFeedrate: round((base.leadInFeedrate ?? base.feedRate) * scale, 50),
    leadOutFeedrate: round((base.leadOutFeedrate ?? base.feedRate) * scale, 50),
    depthOfCut: round(diameter * 0.25, 0.1),
    stepover: round(diameter * (type === 'v_bit' ? 0.2 : 0.5), 0.1),
  }
}

/** M3 B11 (audit round 3, O5): a tool turned into a drill, or a drill turned into a cutter, takes
 *  the cutting data of its new type (an end mill's 18000 rpm and 1500 mm/min are wrong for a drill),
 *  and a drill its 118° point. Any other type change keeps the tool's own data. */
export function withToolType(picked: Tool, type: ToolType, machine: SpindleRangeMachine | undefined): Tool {
  // choosing a type is the operator settling what an import could not read, so the unknown-type mark goes
  const { declaredTypeRaw: _settled, ...tool } = picked
  if ((tool.type === 'drill') === (type === 'drill')) return { ...tool, type }
  const base = blankTool(tool.name, tool.libraryId, machine).feedsAndSpeeds!.default
  const data = cuttingDataFor(type, tool.diameter, Math.max(1, tool.numberOfFlutes || 2), base)
  return {
    ...tool,
    type,
    ...(type === 'drill' ? { angleFromAxisDeg: 59 } : {}),
    feedsAndSpeeds: { ...tool.feedsAndSpeeds, default: data },
  }
}

/** A new tool: the spindle speed reads the machine the project is on, through the one in-range helper. */
export function blankTool(name: string, libraryId: string | undefined, machine: SpindleRangeMachine | undefined): Tool {
  return {
    id: crypto.randomUUID(),
    name,
    type: 'flat_end_mill',
    diameter: 6,
    shankDiameter: 6,
    overallLength: 50,
    fluteLength: 18,
    shoulderLength: 0,
    lengthBelowHolder: undefined,
    numberOfFlutes: 2,
    cornerRadius: 0,
    angleFromAxisDeg: 59,
    material: 'carbide',
    coating: 'none',
    vendor: '',
    productId: '',
    toolNumber: undefined,
    cutHand: 'right',
    notes: '',
    libraryId,
    feedsAndSpeeds: {
      default: {
        rpm: rpmInMachineRange(18000, machine),
        feedRate: 1500,
        plungeRate: 500,
        depthOfCut: 1.5,
        stepover: 3,
        rampFeedrate: 750,
        leadInFeedrate: 1500,
        leadOutFeedrate: 1500,
        fastTraverseFeedrate: 3000,
        rampAngle: 2,
        coolant: 'none',
      },
    },
  }
}

export interface BrowserFilter {
  /** A library id, or 'all'. */
  readonly scope: string
  readonly search: string
  readonly material: ToolMaterial | 'all'
  readonly sort: SortMode
}

const byName = (a: Tool, b: Tool) => (a.name ?? '').localeCompare(b.name ?? '')
const typeRank = (type: ToolType) => TOOL_TYPE_ORDER.indexOf(type)

/** The tools in the scope that the search and the material filter keep, in the chosen order. */
export function visibleTools(tools: readonly Tool[], filter: BrowserFilter, typeLabel: (type: ToolType) => string): Tool[] {
  const q = filter.search.trim().toLowerCase()
  return tools
    .filter(t => t && typeof t === 'object' && t.id)
    .filter(t => filter.scope === 'all' || t.libraryId === filter.scope)
    .filter(t => filter.material === 'all' || t.material === filter.material)
    .filter(t => {
      if (q === '') return true
      const tNumber = t.toolNumber !== undefined ? `t${t.toolNumber}` : ''
      return (t.name ?? '').toLowerCase().includes(q) || tNumber.includes(q) || typeLabel(t.type).toLowerCase().includes(q)
    })
    .sort((a, b) => {
      switch (filter.sort) {
        case 'name': return byName(a, b)
        case 'diameter': return (a.diameter ?? 0) - (b.diameter ?? 0) || byName(a, b)
        case 'tnumber': {
          const an = a.toolNumber ?? Number.POSITIVE_INFINITY
          const bn = b.toolNumber ?? Number.POSITIVE_INFINITY
          return an - bn || byName(a, b)
        }
        default: return typeRank(a.type) - typeRank(b.type) || byName(a, b)
      }
    })
}

/** Consecutive same-type runs of a list already sorted by type. */
export function groupByType(tools: readonly Tool[]): { type: ToolType; tools: Tool[] }[] {
  const groups: { type: ToolType; tools: Tool[] }[] = []
  for (const t of tools) {
    const last = groups[groups.length - 1]
    if (last && last.type === t.type) last.tools.push(t)
    else groups.push({ type: t.type, tools: [t] })
  }
  return groups
}

/** The values the preset implies: surface speed (m/min), feed per tooth (mm) and plunge per rev (mm). */
export interface DerivedCutting {
  readonly surfaceSpeed: number
  readonly feedPerTooth: number
  readonly plungePerRev: number
}

export function derivedCutting(tool: Pick<Tool, 'diameter' | 'numberOfFlutes'>, feeds: FeedsAndSpeeds): DerivedCutting {
  const diameter = tool.diameter ?? 6
  const flutes = tool.numberOfFlutes ?? 2
  return {
    surfaceSpeed: feeds.rpm > 0 && diameter > 0 ? (Math.PI * diameter * feeds.rpm) / 1000 : 0,
    feedPerTooth: feeds.rpm > 0 && flutes > 0 ? feeds.feedRate / (feeds.rpm * flutes) : 0,
    plungePerRev: feeds.rpm > 0 ? feeds.plungeRate / feeds.rpm : 0,
  }
}

/** The rpm, feed or plunge that gives the typed derived value; null when the entry cannot be used. */
export function rpmForSurfaceSpeed(tool: Pick<Tool, 'diameter'>, metersPerMin: number): number | null {
  if (!(tool.diameter > 0) || !(metersPerMin > 0)) return null
  return Math.max(1, Math.round((metersPerMin * 1000) / (Math.PI * tool.diameter)))
}

export function feedForFeedPerTooth(tool: Pick<Tool, 'numberOfFlutes'>, feeds: FeedsAndSpeeds, mmPerTooth: number): number | null {
  if (!(feeds.rpm > 0) || !(tool.numberOfFlutes > 0) || !(mmPerTooth > 0)) return null
  return Math.max(1, Math.round(mmPerTooth * feeds.rpm * tool.numberOfFlutes))
}

export function plungeForPerRev(feeds: FeedsAndSpeeds, mmPerRev: number): number | null {
  if (!(feeds.rpm > 0) || !(mmPerRev > 0)) return null
  return Math.max(1, Math.round(mmPerRev * feeds.rpm))
}

/** One step of the tool's profile, from the tip up (spec 5.1 "Tool profile"). */
export interface ProfileStep {
  readonly lowerDiameter: number
  readonly upperDiameter: number
  readonly length: number
}

const EPSILON = 1e-9

/** The tool's drawn profile as steps from the tip up. A radial jump (zero length) is a boundary, not
 *  a step; two neighbours that continue the same line are one step. */
export function profileSteps(tool: Tool): ProfileStep[] {
  const profile = buildToolProfile(tool)
  const vertices = profile.vertices
  // the cutting edge and the flute top are real boundaries: a step never runs across them
  const boundaries = [profile.cuttingMaxZ, profile.fluteTopZ]
  const steps: ProfileStep[] = []
  let lastTop = 0
  for (let i = 1; i < vertices.length; i++) {
    const from = vertices[i - 1]
    const to = vertices[i]
    const length = to.z - from.z
    if (length <= EPSILON) continue
    const step = { lowerDiameter: 2 * from.r, upperDiameter: 2 * to.r, length }
    const last = steps[steps.length - 1]
    if (last) {
      const slope = (s: ProfileStep) => (s.upperDiameter - s.lowerDiameter) / s.length
      const crossesBoundary = boundaries.some(z => Math.abs(z - lastTop) < EPSILON)
      if (!crossesBoundary && Math.abs(last.upperDiameter - step.lowerDiameter) < EPSILON && Math.abs(slope(last) - slope(step)) < EPSILON) {
        steps[steps.length - 1] = { lowerDiameter: last.lowerDiameter, upperDiameter: step.upperDiameter, length: last.length + length }
        lastTop = to.z
        continue
      }
    }
    steps.push(step)
    lastTop = to.z
  }
  return steps
}

/** The step the taper callout names: the longest one whose two diameters differ and that is not a
 *  short arc piece (a ball or corner radius is drawn as many short steps). */
export function taperStep(tool: Tool) {
  const steps = profileSteps(tool)
  let z = 0
  let best: { lower: number; upper: number; length: number; z: number } | null = null
  for (const s of steps) {
    const change = Math.abs(s.upperDiameter - s.lowerDiameter)
    if (change > 1e-6 && s.length >= 0.25 * Math.max(s.lowerDiameter, s.upperDiameter) && (!best || s.length > best.length)) {
      best = { lower: s.lowerDiameter, upper: s.upperDiameter, length: s.length, z }
    }
    z += s.length
  }
  return best
}

/** A tool as written to a file: the cut hand is made explicit and a resolvable holder is embedded. */
export function serializeToolForExport(tool: Tool, holders: readonly ToolHolder[]): Record<string, unknown> {
  const portable = { ...tool, cutHand: normalizeToolCutHand(tool.cutHand) }
  if (!tool.holderId) return portable
  const holder = holders.find(h => h.id === tool.holderId)
  return holder ? { ...portable, holder: serializeHolderForFusion(holder) } : portable
}

/** Coating names as printed on tool boxes; chemical names, the same in every language. */
const COATING_SHORT: Record<string, string> = { tin: 'TiN', ticn: 'TiCN', tialn: 'TiAlN', dlc: 'DLC', zrn: 'ZrN' }

type Words = (key: string, params?: Record<string, unknown>) => string

/** The line under a tool's name: flutes and material, and with `withCoating` its coating. */
export function toolSubline(tool: Tool, own: Words, shipped: Words, withCoating = false): string {
  const parts: string[] = []
  if (tool.type !== 'probe') parts.push(own('flutesCount', { count: tool.numberOfFlutes }))
  parts.push(shipped(`ToolLibraryModal.${tool.material}`))
  if (withCoating && tool.coating && tool.coating !== 'none') parts.push(COATING_SHORT[tool.coating] ?? tool.coating)
  return parts.join(' · ')
}

/** A file-name stem from a name: runs of white space become one underscore. */
export function fileStem(name: string): string {
  return name.replace(/\s+/g, '_')
}
