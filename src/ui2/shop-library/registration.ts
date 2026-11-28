// UI M3 lane C1: the Shop library's registration with the workspace registry: the window, the
// `shop.open` command (command search, other lanes' menus) and `machine.placeKit`, which places
// the project machine's kit; and the right-click entries on placed gear (./objectCommands). The
// beds lane's New bed places the kit through addBedWithKit.
import { READY, type CommandId, type CommandSpec } from '../../commands'
import { useCamStore } from '../../store'
import { textFor } from '../../i18n'
import type { WorkspaceRegistration } from '../registry'
import { openMachineKit } from '../machine/windowState'
import { placeMachineKit } from './kit'
import { SHOP_OBJECT_COMMANDS } from './objectCommands'
import { ShopLibraryWindow } from './ShopLibraryWindow'
import { openShopLibrary } from './windowState'

export const SHOP_OPEN: CommandId = 'shop.open'
export const MACHINE_PLACE_KIT: CommandId = 'machine.placeKit'

const words = textFor('ui2-shop-library.m3c1')

const openCommand: CommandSpec = {
  id: SHOP_OPEN,
  labelKey: 'ui2-shop-library.m3c1:openCommand',
  helpKey: 'ui2-shop-library.m3c1:openHelp',
  icon: 'vise',
  place: 'global',
  group: 'project',
  kind: 'momentary',
  availability: () => READY,
  run: () => { openShopLibrary() },
}

/** Place the project machine's kit; with no kit yet, the Machine window's "On the table" page,
 *  where one is made. */
export async function runPlaceKit(): Promise<void> {
  const machine = useCamStore.getState().project.machine
  if ((machine.kit ?? []).length === 0) { openMachineKit(); return }
  const { placed, missing } = await placeMachineKit(machine)
  const say = (message: string) => useCamStore.getState().addConsoleEvent({ severity: 'info', source: 'workholding', message })
  const names = (ids: readonly string[]) => (machine.kit ?? []).filter(k => ids.includes(k.id)).map(k => k.name).join(', ')
  if (placed.length > 0) say(words('kitPlaced', { names: names(placed.map(p => p.kitItemId)) }))
  if (missing.length > 0) say(words('kitMissing', { names: missing.map(k => k.name).join(', ') }))
}

const placeKitCommand: CommandSpec = {
  id: MACHINE_PLACE_KIT,
  labelKey: 'ui2-shop-library.m3c1:kitCommand',
  helpKey: 'ui2-shop-library.m3c1:kitCommandHelp',
  icon: 'vise',
  place: 'global',
  group: 'machine',
  kind: 'momentary',
  availability: () => READY,
  run: () => { void runPlaceKit() },
}

export const registration: WorkspaceRegistration = {
  owner: 'shop-library',
  commands: [openCommand, placeKitCommand],
  objectCommands: SHOP_OBJECT_COMMANDS,
  windows: [{ id: 'shop-library', Component: ShopLibraryWindow }],
}
