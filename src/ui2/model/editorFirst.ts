// P7-16: Undo with a Design editor open closes it first (see ../shell/editorFirst). The part
// editor's running feature card, or the pick that starts one, closes the way Esc closes it
// (ui2/view/registration view.clearSelection): the runtime's cancelAction first, then the card's
// Cancel. Nothing the card held was applied, so nothing applied is lost.
import { modelPort, type ModelPort } from './modelPort'

/** True when a feature card or pick was open in the part editor and is now closed. */
export function closeModelEditor(port: ModelPort = modelPort()): boolean {
  if (port.actions.cancelAction?.() === true) return true
  if (port.snapshot().running !== null && port.actions.cancel !== undefined) {
    port.actions.cancel()
    return true
  }
  return false
}
