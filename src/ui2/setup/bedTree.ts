// M3 B1: the Setup tab's Project tree as data: beds, the gear on each bed's table, and each
// setup's work origin, stock, part links, gear links, hold-downs and operations. Pure (same project,
// same tree) and read only through the bed contracts (src/lib/project/beds.ts), so a project with no
// beds reads as one bed holding every setup.
import type { Project, Setup, WorkholdingDefinition, WorkholdingInstance } from '../../types'
import type { Bed, PartLink, PartTurn } from '../../types/beds'
import {
  bedsOf, gearStateIn, holdDownsOf, machineOfBed, partLinksOf, setupsLinkingPart, setupsOfBed, tableItemsOf,
} from '../../lib/project/beds'
import { viseOpening } from '../../lib/workholding/vise'
import { edgeSpotAtFraction, resolveClampBoundary } from '../../lib/workholding/clamps'
import { geometryDisplayName } from '../../lib/operatorLabels'
import { stockMembersOf } from './stockMembers'
import { projectOnBed } from '../../lib/project/bedWorkspace'
import { activeBedOf } from '../../lib/project/bedMachines'

/** One A/B chip on a part row: a setup that links the part. `active` = the setup being worked on. */
export interface SetupChip {
  readonly setupId: string
  readonly letter: string
  readonly active: boolean
}

export interface BedTreeGear {
  readonly instance: WorkholdingInstance
  readonly definition: WorkholdingDefinition
}

export interface BedTreeTableItem extends BedTreeGear {
  readonly locked: boolean
}

export interface BedTreeGearLink extends BedTreeGear {
  /** Off in this setup (the gear stays on the bed). */
  readonly off: boolean
  /** The jaw opening in this setup, for gear with a moving jaw. */
  readonly openingMm: number | null
}

export interface BedTreeHoldDown extends BedTreeGear {
  /** Its number among this setup's hold-downs of the same kind (Toe clamp 1, 2 ...); null when it is the only one. */
  readonly number: number | null
  /** How far along its own edge of the stock or part outline it is pinned, 0..100; null when it is
   *  placed freely. */
  readonly alongPercent: number | null
}

export interface BedTreeLink {
  readonly link: PartLink
  readonly name: string
  readonly turn: PartTurn
  readonly chips: readonly SetupChip[]
}

/** A part in a setup's stock (the classic tree's Member parts). */
export interface BedTreeStockMember {
  readonly geometryId: string
  readonly name: string
  readonly chips: readonly SetupChip[]
}

export interface BedTreeSetup {
  readonly setup: Setup
  readonly letter: string
  readonly active: boolean
  readonly links: readonly BedTreeLink[]
  readonly gear: readonly BedTreeGearLink[]
  readonly holdDowns: readonly BedTreeHoldDown[]
  readonly operationCount: number
  /** The parts in the setup's stock. */
  readonly stockMembers: readonly BedTreeStockMember[]
}

export interface BedTreeBed {
  readonly project: Project
  readonly bed: Bed
  readonly machineName: string
  /** The bed the active setup runs on. */
  readonly active: boolean
  readonly tableItems: readonly BedTreeTableItem[]
  readonly setups: readonly BedTreeSetup[]
}

type TreeProject = Project

/** Read a bed without switching the live workspace or keeping a second active copy. */
export function treeProjectOnBed(project: Project, bedId: string): Project {
  return projectOnBed(project, bedId) ?? project
}

/** A setup's chip letter: A, B, C ... by its place in the project (AA, AB ... past Z). */
export function setupLetter(index: number): string {
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
  return index < letters.length ? letters[index] : `${letters[Math.floor(index / letters.length) - 1] ?? 'Z'}${letters[index % letters.length]}`
}

/** The A/B chips of a part: one per setup that links it, in project order. */
export function partChips(project: TreeProject, partId: string): SetupChip[] {
  const order = new Map(project.setups.map((s, i) => [s.id, i]))
  return setupsLinkingPart(project, partId).map(s => ({
    setupId: s.id, letter: setupLetter(order.get(s.id) ?? 0), active: s.id === project.activeSetupId,
  }))
}

function definitionOf(project: TreeProject, instance: WorkholdingInstance): WorkholdingDefinition | undefined {
  return project.workholding?.definitions.find(d => d.id === instance.definitionId)
}

function partName(project: TreeProject, link: PartLink): string {
  if (link.partKind === 'model-item') return project.modelItems?.find(m => m.id === link.partId)?.name ?? link.partId
  const geo = project.geometry.find(g => g.id === link.partId)
  return geo ? geometryDisplayName(geo, project.modelItems, project.geometry) : link.partId
}

/** A link the Parts list also lists: a model item, or a body that is not a sketch or a nest's own copy. */
function isListedPart(project: TreeProject, link: PartLink): boolean {
  if (link.partKind === 'model-item') return true
  const geo = project.geometry.find(g => g.id === link.partId)
  return geo !== undefined && geo.format !== 'sketch' && !geo.ownerNestId && geo.workholding !== true
}

function gearLinks(project: TreeProject, bed: Bed, setup: Setup): BedTreeGearLink[] {
  const out: BedTreeGearLink[] = []
  for (const instance of tableItemsOf(project, bed)) {
    const definition = definitionOf(project, instance)
    if (!definition) continue
    // a setup sees the bed's gear unless the gear is scoped to other setups only
    if (instance.setupScope.kind === 'setups' && !instance.setupScope.setupIds.includes(setup.id)) continue
    const state = gearStateIn(setup, instance)
    const moving = definition.components.find(c => c.joint) ?? null
    const opening = moving ? viseOpening({ ...instance, jointValuesMm: state.jointValuesMm }, moving) : null
    out.push({ instance, definition, off: state.off, openingMm: opening?.valueMm ?? null })
  }
  return out
}

function alongOwnEdge(project: TreeProject, p: Extract<WorkholdingInstance['placement'], { kind: 'boundary' }>): number {
  const edge = resolveClampBoundary({ ...project, stocks: project.stocks ?? [] }, p.target)
  return Math.round((edge ? edgeSpotAtFraction(edge, p.fraction).along : p.fraction) * 100)
}

function holdDowns(project: TreeProject, setup: Setup): BedTreeHoldDown[] {
  const out: BedTreeHoldDown[] = []
  for (const instance of holdDownsOf(project, setup.id)) {
    const definition = definitionOf(project, instance)
    if (!definition) continue
    const p = instance.placement
    out.push({ instance, definition, number: null, alongPercent: p?.kind === 'boundary' ? alongOwnEdge(project, p) : null })
  }
  const counts = new Map<string, number>()
  for (const h of out) counts.set(h.definition.id, (counts.get(h.definition.id) ?? 0) + 1)
  const seen = new Map<string, number>()
  return out.map(h => {
    if ((counts.get(h.definition.id) ?? 0) < 2) return h
    const n = (seen.get(h.definition.id) ?? 0) + 1
    seen.set(h.definition.id, n)
    return { ...h, number: n }
  })
}

/** The Project tree of the Setup tab. */
export function buildBedTree(project: TreeProject): BedTreeBed[] {
  const activeBedId = activeBedOf({ ...project, id: '' }).id
  const root = project
  return bedsOf(root).map(bed => {
    // Legacy projects still keep all setups in the root; independent beds keep
    // their inactive working documents on the bed record.
    const project = root.activeBedId ? treeProjectOnBed(root, bed.id) : root
    const order = new Map(project.setups.map((s, i) => [s.id, i]))
    const all = setupsOfBed(project, bed)
    const active = bed.id === activeBedId
    return {
      project, bed,
      machineName: machineOfBed(project, bed).name,
      active,
      tableItems: tableItemsOf(project, bed).flatMap(instance => {
        const definition = definitionOf(project, instance)
        return definition ? [{ instance, definition, locked: instance.tableMate?.locked ?? false }] : []
      }),
      setups: all.map(setup => ({
        setup,
        letter: setupLetter(order.get(setup.id) ?? 0),
        active: active && setup.id === project.activeSetupId,
        links: partLinksOf(project, setup).filter(link => isListedPart(project, link)).map(link => ({ link, name: partName(project, link), turn: link.turn, chips: partChips(project, link.partId) })),
        gear: gearLinks(project, bed, setup),
        holdDowns: holdDowns(project, setup),
        operationCount: setup.operations.length,
        stockMembers: stockMembersOf(project, setup.wcs.stockId).map(g => ({
          geometryId: g.id, name: geometryDisplayName(g, project.modelItems, project.geometry), chips: partChips(project, g.id),
        })),
      })),
    }
  })
}
