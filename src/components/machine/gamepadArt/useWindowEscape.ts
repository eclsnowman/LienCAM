import { useEffect, type KeyboardEvent, type RefObject } from 'react'
import { dialogStack, useDialogEntry } from '../../../commands/dialogStack'
import { createCommandRegistry } from '../../../commands/registry'
import { createShortcutManager } from '../../../commands/shortcuts/manager'
import { installShortcutListener } from '../../../commands/shortcuts/listener'
import { useNewUi } from '../../../ui2/newUiSwitch'

// WO-3439: these legacy windows share the key registry rather than each adding
// a keydown handler. The new shell already installs its own shortcut listener.
// Reference counting also covers two open windows and StrictMode cleanup.
let legacyWindows = 0
let uninstall: (() => void) | undefined
const manager = createShortcutManager({
  registry: createCommandRegistry(), dialogs: dialogStack,
  context: () => ({ workspace: 'setup' as const }),
})

export function useWindowEscape(open: boolean, id: string, onClose: () => void, frame: RefObject<HTMLDivElement | null>) {
  const newUi = useNewUi()
  useDialogEntry(open, id, onClose)
  // The new shell's workspace manager uses its own stack. Deliver this
  // focused window's Escape to the shared window stack before it bubbles.
  useEffect(() => { if (open && newUi) frame.current?.focus() }, [open, newUi, frame])
  useEffect(() => {
    if (!open || newUi) return undefined
    if (legacyWindows++ === 0) uninstall = installShortcutListener(window, manager)
    return () => {
      if (--legacyWindows === 0) { uninstall?.(); uninstall = undefined }
    }
  }, [open, newUi])
  return (event: KeyboardEvent<HTMLDivElement>) => {
    if (newUi && event.key === 'Escape' && dialogStack.handleEscape()) {
      event.preventDefault()
      event.stopPropagation()
    }
  }
}
