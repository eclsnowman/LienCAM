// WO-3378: what the corner-and-gap readout measures, and the operation card's note on a tool that
// will not cut those loops cleanly. Pure reads of the project; nothing here changes an operation.
import { textFor } from '../../i18n'
import { cornerGapReport, toolFit, type CornerGapReport } from '../../lib/geometry/cornerGap'
import { units } from '../../lib/units'
import type { ImportedGeometry, Loop2D, Operation, Project, Tool } from '../../types'

/** What is picked now: the part and the loops of it to measure, or null. */
interface PickedLoops {
  readonly geometry: ImportedGeometry
  readonly loops: readonly Loop2D[]
}

function closedLoops(g: ImportedGeometry): Loop2D[] {
  return (g.loops ?? []).filter(l => l.closed && l.type !== 'open')
}

function selectedOperation(project: Project, opId: string | null | undefined): Operation | undefined {
  if (!opId) return undefined
  for (const s of project.setups) {
    const op = s.operations.find(o => o.id === opId)
    if (op) return op
  }
  return undefined
}

/** The selected operation's loops, else the selected part's closed loops. */
export function pickedLoops(project: Project, selectedOperationId: string | null | undefined, selectedGeometryId: string | null | undefined): PickedLoops | null {
  const op = selectedOperation(project, selectedOperationId)
  const own = op ? operationLoops(project, op) : null
  if (own) return own
  const geometry = selectedGeometryId ? project.geometry.find(g => g.id === selectedGeometryId) : undefined
  if (!geometry) return null
  const loops = closedLoops(geometry)
  return loops.length > 0 ? { geometry, loops } : null
}

/** The cutters that mill along a wall, the ones a corner or a gap limits (not drills, taps,
 *  chamfer or engraving tools, probes). */
const WALL_CUTTERS: ReadonlySet<string> = new Set(['flat_end_mill', 'ball_end_mill', 'bull_nose', 'tapered_endmill', 'face_mill'])
const millsWalls = (t: Pick<Tool, 'type' | 'diameter'>) => t.diameter > 0 && WALL_CUTTERS.has(t.type)

/** A length in the operator's unit, to the measure's own precision (0.01 mm; 0.0001 in). */
export const mm = (n: number) => units.formatLength(n, { precision: units.unitLabel('length') === 'mm' ? 2 : 4 })

/** The operation's own loops (its part and the loops it cuts), when it names them. */
function operationLoops(project: Project, op: Operation): PickedLoops | null {
  const params = (op.params ?? {}) as { geometryId?: unknown; loopIds?: unknown }
  if (typeof params.geometryId !== 'string') return null
  const geometry = project.geometry.find(g => g.id === params.geometryId)
  if (!geometry) return null
  const ids = Array.isArray(params.loopIds) ? new Set(params.loopIds.filter((x): x is string => typeof x === 'string')) : null
  const loops = closedLoops(geometry).filter(l => ids === null || ids.size === 0 || ids.has(l.id))
  return loops.length > 0 ? { geometry, loops } : null
}

/** The last report measured, kept while the same loops are asked about (the tool list asks once
 *  per tool). */
let last: { loops: readonly Loop2D[]; report: CornerGapReport } | null = null
function reportFor(picked: PickedLoops): CornerGapReport {
  const same = last !== null && last.loops.length === picked.loops.length && last.loops.every((l, i) => l === picked.loops[i])
  if (!same) last = { loops: picked.loops, report: cornerGapReport(picked.loops) }
  return last!.report
}

/** For the operation card's tool list: why this tool will not cut the operation's loops cleanly
 *  (it leaves material in the corners, or it is wider than the gap), or '' when it fits. */
export function cornerToolNote(project: Project, op: Operation, tool: Pick<Tool, 'diameter' | 'type'>): string {
  const picked = operationLoops(project, op)
  if (!picked || !millsWalls(tool)) return ''
  const report = reportFor(picked)
  const fit = toolFit(report, tool.diameter)
  const t = textFor('ui2-corner-gap.wo3378') as unknown as (key: string, params?: Record<string, string>) => string
  if (!fit.fitsGap && report.gap) return t('toolTooWide', { w: mm(report.gap.width) })
  if (!fit.clearsCorners && report.corner) return t('toolLeavesCorners', { r: mm(report.corner.radius) })
  return ''
}
