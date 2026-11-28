// W1: the ribbon's New bed opens the machines to make the bed on, as a menu under its button.
import { useSyncExternalStore } from 'react'
import { ContextMenu } from '../../components/kit'
import { textFor } from '../../i18n'
import { W1_BEDS_AREA, machineItems, newBedMenu } from './newBed'

export function NewBedMenuHost() {
  const open = useSyncExternalStore(newBedMenu.subscribe, newBedMenu.at)
  if (open === null) return null
  return (
    <ContextMenu
      title={textFor(W1_BEDS_AREA)('newBedOn')}
      titleIcon="bed"
      items={machineItems()}
      at={open}
      onClose={newBedMenu.close}
      returnFocus={newBedMenu.opener()}
      testId="new-bed-menu"
      look="command"
    />
  )
}
