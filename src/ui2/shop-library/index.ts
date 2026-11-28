// UI M3 lane C1: the Shop library and machine kit. The registry finds `registration.ts`; this file
// names what other lanes import (a new bed: addBedWithKit, or placeMachineKit for a bed made elsewhere; B3's menus: saveInstanceToShopLibrary,
// openShopLibrary).
export { ShopLibraryWindow } from './ShopLibraryWindow'
export { SHOP_OPEN, MACHINE_PLACE_KIT } from './registration'
export { openShopLibrary, openShopLibraryToPlace, closeShopLibrary } from './windowState'
export { addBedWithKit, placeKitOnBed, placeMachineKit, kitPlacements, kitItemFor, type KitResult } from './kit'
export { addShopItemToProject, saveInstanceToShopLibrary } from './project'
export { useShopLibrary, loadShopLibrary, type ShopItem } from './library'
