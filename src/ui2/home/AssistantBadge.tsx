// WO-3304: shows that assistant (MCP) clients can edit the model, and which client last connected,
// beside the machine pill. Nothing is drawn while the server is off.
import { Pill, Tooltip } from '../../components/kit'
import { textFor, useText } from '../../i18n'
import { useMcpState } from './homeModel'

export function AssistantBadge() {
  useText('app-shell-settings-menus')
  const state = useMcpState()
  if (state === null || !state.running) return null
  const shell = textFor('app-shell-settings-menus')
  const label = state.clientName === null || state.clientName === undefined
    ? shell('TopToolbar.mcpOn')
    : shell('TopToolbar.mcpConnected', { client: state.clientName })
  return (
    <Tooltip text={shell('TopToolbar.mcpTooltip')}>
      <span className="ui2-assistant" data-testid="ui2-assistant-badge" tabIndex={0}>
        <Pill tone="accent" label={label} />
      </span>
    </Tooltip>
  )
}
