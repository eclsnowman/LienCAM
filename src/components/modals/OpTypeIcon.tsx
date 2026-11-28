// Architect capture review (11-04): in the New UI the New Operation dialog's type cards draw the same
// icon the Toolpath ribbon and the operations list draw for that operation (ui2/toolpath/opTypes.ts),
// so no two types share one picture (Pocket, Bore and Scallop were one circle; Engrave, Slot and Pencil
// one pen). Classic keeps the stock icon it always drew.
import type { ReactElement } from 'react'
import { Icon } from '../kit/actions/icon'
import type { IconId } from '../../commands/types'
import { useNewUi } from '../../ui2/newUiSwitch'
import './opTypeIcon.css'

export function OpTypeIcon({ id, stock }: { id: IconId; stock: ReactElement }): ReactElement {
  if (!useNewUi()) return stock
  return <span className="op-type-icon" data-op-icon={id}><Icon id={id} /></span>
}
