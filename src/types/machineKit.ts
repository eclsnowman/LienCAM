// UI M3 lane C1: the machine kit. The gear that always sits on this machine's table (a fixture
// plate, the usual vise in its usual spot, a corner square), saved with the machine and edited in
// the Machine window's "On the table" page. A new bed for the machine places every kit item as
// table gear. Each item is a recipe that carries its own workholding file (the definition and its
// shapes), so a kit places the same on any computer and never depends on that computer's Shop
// library; `shopItemId` only names the entry it was made from.
import type { WorkholdingFile } from '../lib/workholding/reuse'
import type { TableMate } from './beds'
import type { WorkholdingPose } from './index'

export interface MachineKitItem {
  id: string
  /** The Shop library entry this item was made from. */
  shopItemId: string
  /** The gear itself: its definition and shapes, as a .workholding.json file holds them. Absent
   *  only on an item made before kits carried their gear (then the Shop library entry is read). */
  file?: WorkholdingFile
  /** The name shown in the kit and given to the placed gear. */
  name: string
  /** Where the gear's definition frame sits, in machine-table coordinates (mm, degrees). */
  pose: WorkholdingPose
  /** What it is mated to on the table. Locked by default. */
  mate: TableMate
  /** Joint displacement in mm, keyed by component id (how far a vise stands open). Absent = as
   *  the library entry was saved. */
  jointValuesMm?: Record<string, number>
}
