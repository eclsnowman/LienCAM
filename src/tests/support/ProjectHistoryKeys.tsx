// Owner 2026-10-31: history keys moved from Classic TopToolbar to the New UI
// shell's document listener. Mount that production listener/manager in UI rigs
// that omit the shell's viewport and kernel hosts.
import { useEffect } from 'react'
import { createCommandRegistry, createShortcutManager, dialogStack, installShortcutListener } from '../../commands'
import { withHistoryKeys } from '../../ui2/shell/undoKeys'

export function ProjectHistoryKeys() {
  useEffect(() => installShortcutListener(document, withHistoryKeys(createShortcutManager({
    registry: createCommandRegistry(), dialogs: dialogStack, context: () => ({ workspace: 'setup' }),
  }))), [])
  return null
}
