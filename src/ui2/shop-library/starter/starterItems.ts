// Owner 11-06 (beta M8): a fresh install's Shop library holds one starter vise, so a vise can be
// placed with no import. It is the soft-jaw example's two jaws (examples/03-soft-jaws, Apache-2.0)
// as one vise. To swap it for another vise: export that vise from the Shop library (a
// .workholding.json file) and save it over starter-vise.workholding.json. Nothing else changes.
import { parseWorkholdingFile } from '../../../lib/workholding/reuse'
import type { ShopItem } from '../library'
import starterVise from './starter-vise.workholding.json'

/** The id a starter entry keeps, so a library can tell it from the shop's own items. */
export const STARTER_VISE_ID = 'shop-starter-vise'

/** What a fresh install's Shop library holds. */
export function starterShopItems(now = new Date()): ShopItem[] {
  const file = parseWorkholdingFile(JSON.stringify(starterVise))
  if (!file) return []
  return [{ id: STARTER_VISE_ID, name: file.definition.name, kind: file.definition.kind, file, addedAt: now.toISOString() }]
}
