// UI M3 lane C1: the Shop library and the open project. A project COPIES what it uses: adding an
// entry is the same import as opening its .workholding.json file (the project gets its own
// definition and shape rows), so the project never depends on this computer's library. Saving
// goes the other way: a vise, clamp or fixture made in a project becomes a library entry through
// the same export a file gets. Table gear (vise, fixture) is placed for every setup on the bed;
// a clamp adds its definition only, and is placed on a stock edge with the clamp tools.
import { useCamStore } from '../../store'
import { parseWorkholdingFile } from '../../lib/workholding/reuse'
import type { Project, WorkholdingDefinition } from '../../types'
import { addShopItem, shopItemFile, shopItemFromFile, type ShopItem } from './library'
import { moveTableItemToBed } from '../../store/slices/setup'
import { useClampUi } from '../../components/workholding/ClampEditor'
import type { ShopPlaceTarget } from './windowState'
import { beginCardCreation } from '../../store/cardCreation'

/** The project's definition copied from this entry (same kind and name), if any. */
export function projectCopyOf(project: Pick<Project, 'workholding'>, item: ShopItem): WorkholdingDefinition | undefined {
  return project.workholding?.definitions.find(d => d.kind === item.kind && d.name === item.name)
}

/** Copy an entry into the open project. A vise or fixture is placed where the entry has it, for
 *  every setup; a clamp adds its definition. Null when the store could not read it (nothing is
 *  written). */
export async function addShopItemToProject(item: ShopItem): Promise<{ definitionId: string; instanceId: string | null } | null> {
  const out = await useCamStore.getState().importWorkholdingFile(JSON.stringify(shopItemFile(item)), null)
  return out ? { definitionId: out.definitionId, instanceId: out.instanceId } : null
}

/** M3 B8: copy an entry in and place it where the ribbon's Vise or Clamps asked: table gear on the
 *  bed's table (as the machine kit places it), a clamp onto the setup's stock edge with the clamp
 *  tools (as Make clamp does). Null when the store could not read it. */
export async function placeShopItem(item: ShopItem, place: ShopPlaceTarget): Promise<{ definitionId: string; instanceId: string | null } | null> {
  const done = beginCardCreation()
  const out = await addShopItemToProject(item)
  if (!out) return null
  if (item.kind === 'clamp') {
    if (place.setupId !== null && useCamStore.getState().project.activeSetupId !== place.setupId) useCamStore.getState().setActiveSetup(place.setupId)
    useClampUi.getState().startPlacing({ definitionId: out.definitionId, targetKind: 'stock' })
    return out
  }
  if (out.instanceId !== null) {
    // a project without beds is one bed holding every setup: the gear is on it already
    if (place.bedId !== null && (useCamStore.getState().project.beds ?? []).length > 0) moveTableItemToBed(out.instanceId, place.bedId)
    useClampUi.getState().selectClamp(out.instanceId)
    done()
  }
  return out
}

/** A placed vise, clamp or fixture of the open project, saved as a library entry. Null for an
 *  instance the project does not have. `notices` are the export's own lines (a shape written as its
 *  box). */
export async function saveInstanceToShopLibrary(instanceId: string): Promise<{ item: ShopItem; notices: readonly string[] } | null> {
  const out = await useCamStore.getState().exportWorkholdingFile(instanceId)
  const file = out ? parseWorkholdingFile(out.text) : null
  if (!out || !file) return null
  return { item: addShopItem(shopItemFromFile(file)), notices: out.notices }
}

/** One placed instance per definition of the open project (the first), for "Save to library". */
export function projectWorkholdingRows(project: Pick<Project, 'workholding'>): { instanceId: string; definition: WorkholdingDefinition }[] {
  const seen = new Set<string>()
  const rows: { instanceId: string; definition: WorkholdingDefinition }[] = []
  for (const instance of project.workholding?.instances ?? []) {
    if (seen.has(instance.definitionId)) continue
    const definition = project.workholding?.definitions.find(d => d.id === instance.definitionId)
    if (!definition) continue
    seen.add(instance.definitionId)
    rows.push({ instanceId: instance.id, definition })
  }
  return rows
}
