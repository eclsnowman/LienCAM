// UI M3 lane A2: what the new Setup screens show about a piece of workholding (plan-bed.png and
// plan-clamps.png): the tree row's meta ("plate C3", "25 %"), the table gear card (mounted to,
// turn, lock, the jaws in each setup, used by) and the hold-down card (edge, along, reach over,
// turn). Read-only; every number comes from the same records the resolver places the gear from.

import type { Project, Setup, WorkholdingInstance } from '../../types'
import type { TableMateTarget, WorkholdingRole } from '../../types/beds'
import { bedsOf, workholdingRoleOf } from '../project/beds'
import { edgeSpotAtFraction, resolveClampBoundary } from './clamps'
import { gearInSetup } from './scope'
import { resolveJointValue, setupScopeIncludes } from './resolveWorkholding'

type FactsProject = Pick<Project, 'workholding' | 'setups' | 'geometry' | 'machine' | 'modelItemPlacements'>
  & Partial<Pick<Project, 'beds' | 'stocks'>>

const CORNER_WORDS: Record<Extract<TableMateTarget, { kind: 'table-corner' }>['corner'], string> = {
  'x-min-y-min': 'front left', 'x-max-y-min': 'front right', 'x-min-y-max': 'back left', 'x-max-y-max': 'back right',
}

/** What gear is mated to, in a few words: "hole C3", "Fixture plate · hole C3", "T-slot 2",
 *  "table corner, front left". `project` names the gear a hole is on. */
export function mateLabel(target: TableMateTarget | undefined, project?: Pick<Project, 'workholding'>): string {
  if (!target || target.kind === 'typed') return 'placed by numbers'
  if (target.kind === 'grid-hole') {
    const hole = `hole ${target.hole.trim().toUpperCase()}`
    if (!target.onEquipmentId) return hole
    const on = project?.workholding?.instances.find((i) => i.id === target.onEquipmentId)
    const name = project?.workholding?.definitions.find((d) => d.id === on?.definitionId)?.name
    return name ? `${name} · ${hole}` : hole
  }
  if (target.kind === 't-slot') return `T-slot ${Math.round(target.slot) + 1}`
  return `table corner, ${CORNER_WORDS[target.corner]}`
}

/** A turn about Z in [0, 360), to the nearest 0.001 degree. */
export function turnOf(instance: WorkholdingInstance): number {
  const z = instance.worldPose.rotation.z
  const t = ((Number.isFinite(z) ? z : 0) % 360 + 360) % 360
  return Math.round(t * 1000) / 1000 % 360
}

export interface SetupJaw {
  readonly setupId: string
  readonly setupName: string
  /** The gear is on in this setup (Used by). */
  readonly used: boolean
  /** The opening of the gear's moving jaw here, mm; null for gear with no moving jaw. */
  readonly openingMm: number | null
}

export interface TableGearFacts {
  readonly role: WorkholdingRole
  readonly name: string
  /** "hole C3", "T-slot 2", ... */
  readonly mountedTo: string
  readonly locked: boolean
  readonly turnDeg: number
  /** Every setup on the gear's bed, in run order. */
  readonly setups: readonly SetupJaw[]
}

function setupsOnGearBed(project: FactsProject, instance: WorkholdingInstance): Setup[] {
  const bed = bedsOf(project).find((b) => b.tableItemIds.includes(instance.id))
  const ids = bed ? bed.setupIds : project.setups.map((s) => s.id)
  return ids.map((id) => project.setups.find((s) => s.id === id)).filter((s): s is Setup => s !== undefined)
    .filter((s) => setupScopeIncludes(instance.setupScope, s.id))
}

/** The table gear card and tree row: null for an unknown id. */
export function tableGearFacts(project: FactsProject, instanceId: string): TableGearFacts | null {
  const instance = project.workholding?.instances.find((i) => i.id === instanceId)
  const definition = project.workholding?.definitions.find((d) => d.id === instance?.definitionId)
  if (!instance || !definition) return null
  const moving = definition.components.find((c) => c.joint)
  return {
    role: workholdingRoleOf(project, instance),
    name: definition.name || definition.id,
    mountedTo: mateLabel(instance.tableMate?.target, project),
    locked: instance.tableMate?.locked === true,
    turnDeg: turnOf(instance),
    setups: setupsOnGearBed(project, instance).map((setup) => {
      const here = gearInSetup(project, instance, setup.id)
      return {
        setupId: setup.id,
        setupName: setup.name,
        used: here.included,
        openingMm: moving?.joint ? resolveJointValue(moving.joint, here.jointValuesMm[moving.id]).valueMm : null,
      }
    }),
  }
}

export interface HoldDownFacts {
  /** "Stock · outline", or null for a clamp placed freely. */
  readonly edgeOf: string | null
  /** 0..100 along the clamp's own edge of the outline (the whole outline when the edge is lost). */
  readonly alongPercent: number | null
  readonly reachOverMm: number | null
  readonly turnDeg: number
  /** The edge it was pinned to is gone; it keeps its last pose. */
  readonly edgeLost: boolean
  /** Follow (moves with the stock or part) or Stay. */
  readonly follows: boolean
  /** Extra keep-out all round, mm. */
  readonly keepOutMm: number
}

/** The hold-down card and its tree row meta ("25 %"): null for an unknown id. */
export function holdDownFacts(project: FactsProject, instanceId: string): HoldDownFacts | null {
  const instance = project.workholding?.instances.find((i) => i.id === instanceId)
  if (!instance) return null
  const p = instance.placement
  if (p?.kind !== 'boundary') {
    return { edgeOf: null, alongPercent: null, reachOverMm: null, turnDeg: turnOf(instance), edgeLost: false, follows: false, keepOutMm: instance.keepOutMm ?? 0 }
  }
  const edge = resolveClampBoundary({ ...project, stocks: project.stocks ?? [] }, p.target)
  return {
    edgeOf: edge ? `${edge.name} · ${p.target.loopId}` : null,
    alongPercent: Math.round((edge ? edgeSpotAtFraction(edge, p.fraction).along : p.fraction) * 1000) / 10,
    reachOverMm: p.normalOffsetMm,
    turnDeg: ((p.yawOffsetDeg % 360) + 360) % 360,
    edgeLost: edge === null,
    follows: p.follow !== false,
    keepOutMm: instance.keepOutMm ?? 0,
  }
}

/** The short meta a tree row shows: "hole C3 · locked" for table gear, "25 %" for a pinned clamp. */
export function gearRowMeta(project: FactsProject, instanceId: string): string {
  const instance = project.workholding?.instances.find((i) => i.id === instanceId)
  if (!instance) return ''
  if (workholdingRoleOf(project, instance) === 'hold-down') {
    const facts = holdDownFacts(project, instanceId)
    return facts?.alongPercent != null ? `${facts.alongPercent} %` : ''
  }
  const target = instance.tableMate?.target
  const parts = target && target.kind !== 'typed' ? [mateLabel(target, project)] : []
  if (instance.tableMate?.locked) parts.push('locked')
  return parts.join(' · ')
}
