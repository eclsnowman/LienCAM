// UI M3 contracts (new-UI lead, ui/m2): beds, part links, workholding roles and mates.
// Plan: Project > Beds (one machine each) > Setups (work origin, stock, linked parts,
// hold-downs) > Operations. These are the shapes every lane builds against. Lane A1 (beds and
// part links) and lane A2 (workholding scope and mates) fill in the behaviour; a lane may add an
// optional field, never rename or remove one without the lead.
import type { MachineConfig, WorkholdingPose } from './index'

/** A machine bed: one machine, the gear that stays on its table, and the setups run on it. */
export interface Bed {
  id: string
  name: string
  /** Absent = the project's machine. */
  machine?: MachineConfig
  /** The setups run on this bed, in run order. Every setup is on exactly one bed. */
  setupIds: string[]
  /** Workholding instances with role 'table' on this bed (vise, fixture plate, corner square). */
  tableItemIds: string[]
  /** Inactive bed's scene and CAM document. The active bed lives on Project. */
  workspace?: import('../lib/project/bedWorkspace').BedWorkspace
  /** Hidden in the 3D view (an eye in the tree). */
  hidden?: boolean
}

/** How a linked part sits in a setup compared with how it was designed. A flip is the same link
 *  turned over about X or Y; the bed and the view never turn, and Z is always up. */
export type PartTurn = 'none' | 'x' | 'y'

/** A grid of copies of one linked part (a sheet of nested parts). */
export interface PartLinkPattern {
  columns: number
  rows: number
  pitchXMm: number
  pitchYMm: number
}

/** A part made once (in Design) and used in a setup. The same part may be linked into several
 *  setups, each with its own pose. */
export interface PartLink {
  id: string
  /** The part: an ImportedGeometry id or a model item id. */
  partId: string
  partKind: 'geometry' | 'model-item'
  /** Where the part sits in this setup, in project coordinates, before `turn`. */
  pose: WorkholdingPose
  turn: PartTurn
  /** The nest placement that made this link. Display ancestry only; poses and toolpaths keep
   *  their existing contracts. Absent on links saved before nest ancestry was recorded. */
  nestPlacement?: { nestId: string; instanceId: string }
  pattern?: PartLinkPattern
  /** Hidden in the 3D view (an eye in the tree). */
  hidden?: boolean
  /** A 2D part has no height of its own: where it sits in Z in this setup. Absent = stock top.
   *  Ignored for a 3D part (its body says where it is). */
  zAnchor?: PartZAnchor
  /** B-05: which of the part's configurations this placed copy uses (PartDefinition.configurations).
   *  Absent = the part's default, so a project with one configuration per part writes nothing here. */
  configurationId?: string
}

/** Where a 2D part sits in Z in a setup: on the stock's top, on its bottom, or at a typed height
 *  (mm, in the setup's work coordinates). */
export interface PartZAnchor {
  at: 'stock-top' | 'stock-bottom' | 'height'
  /** Used when `at` is 'height'. */
  heightMm?: number
}

/** Where a workholding instance belongs: on the bed's table, shared by every setup on that bed,
 *  or a hold-down inside one setup. */
export type WorkholdingRole = 'table' | 'hold-down'

/** What a piece of table gear is mated to. 'typed' = numbers typed into Properties. */
export type TableMateTarget =
  /** A hole of the table grid, or with `onEquipmentId` a hole of another piece of table gear
   *  (a vise on "Fixture plate · hole C3"). */
  | { kind: 'grid-hole'; hole: string; onEquipmentId?: string }
  | { kind: 't-slot'; slot: number; alongMm: number }
  | { kind: 'table-corner'; corner: 'x-min-y-min' | 'x-max-y-min' | 'x-min-y-max' | 'x-max-y-max' }
  | { kind: 'typed' }

export interface TableMate {
  target: TableMateTarget
  /** Locked gear does not move by drag; on by default. */
  locked: boolean
}

/** The stock seated against a piece of table gear. The stock moves; the gear stays. */
export interface StockMate {
  equipmentId: string
  /** The gear's face the stock sits against (a component face id from the definition). */
  equipmentFace: string
  /** The stock face that touches it. */
  stockFace: 'x-min' | 'x-max' | 'y-min' | 'y-max' | 'z-min'
}

/** Per-setup settings of a piece of table gear: shown or not, and the vise opening. */
export interface SetupGearState {
  equipmentId: string
  /** Off in this setup (the gear stays on the bed for the other setups). */
  off?: boolean
  /** Joint displacement in mm, keyed by component id (a vise's moving jaw). */
  jointValuesMm?: Record<string, number>
}

/** A reference to anything in the project tree: the right-click menu, selection and eye toggles
 *  use it. */
export type ProjectObjectRef =
  | { kind: 'project' }
  | { kind: 'bed'; bedId: string }
  /** `setupId` = the item as seen in that setup (its eye there); absent = the bed's row. */
  | { kind: 'table-item'; bedId: string; instanceId: string; setupId?: string }
  | { kind: 'setup'; setupId: string }
  | { kind: 'work-origin'; setupId: string }
  | { kind: 'stock'; setupId: string }
  | { kind: 'part-link'; setupId: string; linkId: string }
  | { kind: 'hold-down'; setupId: string; instanceId: string }
  | { kind: 'operation'; setupId: string; operationId: string }
  | { kind: 'part'; partId: string; partKind: PartLink['partKind'] }

export type ProjectObjectKind = ProjectObjectRef['kind']

/** Show or hide one tree object in the 3D view (the eye on its row). Lane A1 implements it as
 *  the store action `setObjectHidden`; screens read the result with `isObjectHidden`. */
export type SetObjectHidden = (ref: ProjectObjectRef, hidden: boolean) => void
