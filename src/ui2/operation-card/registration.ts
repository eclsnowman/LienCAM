// WO-3295: what the Operation card adds to the New UI, through the workspace registry (WO-3306):
// the Toolpath workspace's Properties cards for the operation being created, the selected
// operation or machine action, and the selected move, and the create commands. Each card draws
// its own header, as M1 does, so the shell shows it without the slot's frame.
import { useOperationCreateTarget } from './createTarget'
import { OPERATION_CARD_COMMANDS } from './commands'
import { MoveCard } from './MoveCard'
import { OperationCreateCard, OperationPropertiesCard } from './OperationCard'
import { selectedItem } from '../../store/slices/toolpaths'
import { getPlayScope } from '../toolpath/play'
import type { WorkspaceRegistration } from '../registry'

export const registration: WorkspaceRegistration = {
  owner: 'operation-card',
  propertiesCards: [
    // creating wins over the selection while the card is open
    { id: 'operation-card.create', workspace: 'toolpath', kind: 'operation-create', order: 0, ownHeader: true,
      matches: () => useOperationCreateTarget.getState() !== null, Component: OperationCreateCard },
    { id: 'operation-card.move', workspace: 'toolpath', kind: 'move', order: 1, ownHeader: true,
      matches: state => state.viewer.selectedMove !== null, Component: MoveCard },
    { id: 'operation-card.operation', workspace: 'toolpath', kind: 'operation', order: 2, ownHeader: true,
      matches: state => selectedItem(state) !== null, Component: OperationPropertiesCard },
    // M3 B7: an operation played in place keeps its card in Play mode, ahead of the Simulation card
    { id: 'operation-card.playing', workspace: 'simulate', kind: 'operation', order: 50, ownHeader: true,
      matches: state => getPlayScope()?.kind === 'operation' && selectedItem(state) !== null, Component: OperationPropertiesCard },
  ],
  commands: OPERATION_CARD_COMMANDS,
}
