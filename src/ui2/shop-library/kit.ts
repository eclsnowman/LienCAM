// UI M3 lane C1: the machine kit placed on a bed. Each kit item is a recipe: it carries its own
// gear (the workholding file, definition and shapes) and says where the gear sits, so the kit
// places the same on any computer. Placing the kit copies each item's gear into the project (the same import a
// file gets) at the kit's pose and opening, for every setup on the bed, so a new bed starts with
// the vise in its usual spot. A kit item mated to a grid hole, a T-slot or the table corner is
// mated again on placing (lane A2's mateGearToTable, against the project machine's table), and
// locked as the kit says. addBedWithKit is "new bed": lane A1's addBed, then the kit placed and
// moved onto the new bed's table.
import { useCamStore } from '../../store'
import { addBed, moveTableItemToBed } from '../../store/slices/setup'
import { mateGearToTable, setGearMateLocked } from '../../store/slices/workholding'
import { cacheSTL } from '../../lib/stlCache'
import { prepareWorkholdingImport, type WorkholdingFile } from '../../lib/workholding/reuse'
import type { MachineConfig, WorkholdingInstance } from '../../types'
import type { MachineKitItem } from '../../types/machineKit'
import { loadShopLibrary, getShopLibrary, shopItemFile, type ShopItem } from './library'
import { focusBed } from '../beds/bedMachineSync'

/** The gear a kit item places, as a library entry: the item's own file, else (an item made before
 *  kits carried their gear) the Shop library entry it names; undefined when neither has it. */
export function kitItemGear(kitItem: MachineKitItem, items: readonly ShopItem[]): ShopItem | undefined {
  if (kitItem.file) {
    return { id: kitItem.shopItemId, name: kitItem.name, kind: kitItem.file.definition.kind, file: kitItem.file, addedAt: '' }
  }
  return items.find(i => i.id === kitItem.shopItemId)
}

/** A kit item and the library entry it places, as the file to import (null: not in this library). */
export interface KitPlacement {
  readonly kitItem: MachineKitItem
  readonly file: WorkholdingFile | null
}

/** What each kit item would place: the entry's file, named as the kit names it, at the kit's pose
 *  and opening. */
export function kitPlacements(kit: readonly MachineKitItem[], items: readonly ShopItem[]): KitPlacement[] {
  return kit.map(kitItem => {
    const item = kitItemGear(kitItem, items)
    if (!item) return { kitItem, file: null }
    const file = shopItemFile({ ...item, name: kitItem.name || item.name })
    return {
      kitItem,
      file: {
        ...file,
        placedAt: {
          worldPose: { position: { ...kitItem.pose.position }, rotation: { ...kitItem.pose.rotation } },
          jointValuesMm: { ...(file.placedAt?.jointValuesMm ?? {}), ...(kitItem.jointValuesMm ?? {}) },
        },
      },
    }
  })
}

export interface KitResult {
  /** Kit item id -> the placed instance. */
  readonly placed: readonly { readonly kitItemId: string; readonly instanceId: string }[]
  /** Kit items that carry no gear and whose library entry is not on this computer. */
  readonly missing: readonly MachineKitItem[]
}

/** Place `machine`'s kit (default: the project's machine) in the open project, for every setup.
 *  With `bedId`, hole, slot and corner mates read that bed's table. One undo step per item. */
export async function placeMachineKit(machine?: MachineConfig, bedId?: string): Promise<KitResult> {
  const kit = (machine ?? useCamStore.getState().project.machine).kit ?? []
  if (kit.some(k => !k.file)) await loadShopLibrary()
  const placed: { kitItemId: string; instanceId: string }[] = []
  const missing: MachineKitItem[] = []
  for (const { kitItem, file } of kitPlacements(kit, getShopLibrary().items)) {
    if (!file) { missing.push(kitItem); continue }
    const prepared = await prepareWorkholdingImport(file, kind => (kind === 'definition' ? `wh-def-${crypto.randomUUID()}` : crypto.randomUUID()))
    if (!prepared) { missing.push(kitItem); continue }
    // A cache that cannot be written still places: the shape then reads as its box.
    for (const [id, bytes] of prepared.bytes) await cacheSTL(id, bytes).catch(() => {})
    const out = useCamStore.getState().importWorkholding(prepared, null)
    if (!out.instanceId) continue
    if (kitItem.mate.target.kind !== 'typed') mateGearToTable(out.instanceId, kitItem.mate.target, null, bedId)
    setGearMateLocked(out.instanceId, kitItem.mate.locked)
    placed.push({ kitItemId: kitItem.id, instanceId: out.instanceId })
  }
  return { placed, missing }
}

/** A new bed with its machine's kit on its table (the project's machine unless one is given).
 *  Returns the bed and what was placed. */
export async function addBedWithKit(init: { name?: string; machine?: MachineConfig } = {}): Promise<KitResult & { bedId: string }> {
  const bedId = addBed(init)
  focusBed(bedId)
  return { ...(await placeKitOnBed(bedId, init.machine)), bedId }
}

/** Place a machine's kit (the project's machine unless one is given) on the table of bed `bedId`,
 *  a bed just made. Nothing to place for a machine without a kit. */
export async function placeKitOnBed(bedId: string, machine?: MachineConfig): Promise<KitResult> {
  const result = await placeMachineKit(machine, bedId)
  for (const p of result.placed) moveTableItemToBed(p.instanceId, bedId)
  return result
}

/** Write a machine's kit to both its carriers: the library entry and, when it is the project's
 *  machine, the project's copy (the same pair the Machine window's Save writes). */
export function writeMachineKit(machine: MachineConfig, kit: NonNullable<MachineConfig['kit']>): void {
  const s = useCamStore.getState()
  if (s.machineLibrary.some(m => m.id === machine.id)) s.updateMachineInLibrary(machine.id, { kit })
  if (s.project.machine.id === machine.id) s.setProjectMachine({ ...s.project.machine, kit })
}

/** A new kit item for a library entry: at the pose the entry was saved at (else the table
 *  origin), mated by typed numbers, locked. */
export function kitItemFor(item: ShopItem, id = `kit-${crypto.randomUUID()}`): MachineKitItem {
  const at = item.file.placedAt?.worldPose
  return {
    id,
    shopItemId: item.id,
    name: item.name,
    file: shopItemFile(item),
    pose: at
      ? { position: { ...at.position }, rotation: { ...at.rotation } }
      : { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } },
    mate: { target: { kind: 'typed' }, locked: true },
    ...(item.file.placedAt ? { jointValuesMm: { ...item.file.placedAt.jointValuesMm } } : {}),
  }
}

/** A kit item for gear placed in the project, saved as library entry `item`: where the gear sits
 *  now, at its opening, mated as it is (typed numbers when it has no mate), locked. */
export function kitItemFromInstance(item: ShopItem, instance: WorkholdingInstance, id = `kit-${crypto.randomUUID()}`): MachineKitItem {
  const pose = instance.worldPose
  return {
    id,
    shopItemId: item.id,
    name: item.name,
    file: shopItemFile(item),
    pose: { position: { ...pose.position }, rotation: { ...pose.rotation } },
    mate: instance.tableMate ? { target: { ...instance.tableMate.target }, locked: instance.tableMate.locked } : { target: { kind: 'typed' }, locked: true },
    jointValuesMm: { ...instance.jointValuesMm },
  }
}

/** Kit gear is table gear: vises and fixtures. */
export function isKitKind(item: ShopItem): boolean {
  return item.kind !== 'clamp'
}
