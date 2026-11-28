// UI M3 lane C1: whether the Shop library window is open and which entry it shows. One small
// external store, so the command, the Machine window's kit page and other lanes' menus open the
// same window.
import { useSyncExternalStore } from 'react'
import type { ShopItemKind } from './library'

/** M3 B8: the window opened from the ribbon's Vise or Clamps with nothing selected: it shows one
 *  kind, and its primary button places the pick there (`label`) instead of only adding it.
 *  `empty` is the line shown when the library holds none of that kind. */
export interface ShopPlaceTarget {
  readonly kind: ShopItemKind
  readonly bedId: string | null
  readonly setupId: string | null
  readonly label: string
  readonly empty: string
}

export interface ShopWindowState {
  readonly open: boolean
  /** The entry shown; null = the first in the list. */
  readonly selectedId: string | null
  /** The kind chip that is on; 'all' shows every kind. */
  readonly focus: ShopItemKind | 'all'
  readonly place: ShopPlaceTarget | null
}

let state: ShopWindowState = { open: false, selectedId: null, focus: 'all', place: null }
const listeners = new Set<() => void>()

function set(next: ShopWindowState): void {
  state = next
  for (const l of [...listeners]) l()
}

export function getShopWindowState(): ShopWindowState { return state }
export function subscribeShopWindow(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
export function useShopWindowState(): ShopWindowState {
  return useSyncExternalStore(subscribeShopWindow, getShopWindowState, getShopWindowState)
}

/** `shop.open`: the window, on `selectedId` when named. */
export function openShopLibrary(selectedId: string | null = null): void { set({ open: true, selectedId, focus: 'all', place: null }) }
/** M3 B8: the window on one kind, placing the pick at `place`. */
export function openShopLibraryToPlace(place: ShopPlaceTarget): void { set({ open: true, selectedId: null, focus: place.kind, place }) }
export function closeShopLibrary(): void { set({ open: false, selectedId: null, focus: 'all', place: null }) }
export function setShopFocus(focus: ShopItemKind | 'all'): void { set({ ...state, focus }) }
export function selectShopItem(selectedId: string | null): void { set({ ...state, selectedId }) }
