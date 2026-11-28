// M3-B4: every control in the New UI that shows no text names itself in the kit tooltip on hover,
// and every data-tooltip shows its text there too (useTooltipDelegate, mounted on the New UI
// root). That replaces the classic UI's tooltip bubble here, so the two never show together.
import type { WorkspaceRegistration } from '../registry/types'

function RootTooltips() {
  return null
}

export const registration: WorkspaceRegistration = {
  owner: 'tooltips',
  windows: [{ id: 'tooltips', Component: RootTooltips, replaces: 'tooltip' }],
}
