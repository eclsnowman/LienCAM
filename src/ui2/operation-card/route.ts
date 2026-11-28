// WO-3388 step 4: in the New UI every way to a new operation or an operation edit opens the
// Operation card, not the New Operation window: the Operations + button, the header's New
// operation, the N key, the setup row's New operation, the ribbon's fallback action, and every
// operation Edit. They all ask the store for the window ('new-operation' / 'edit-operation'); the
// New UI's host turns that ask into the card. The window opens only for an Edit on a field the card
// does not author (a 3D operation's faces or height plan). The card's own "Full editor" button is
// gone: Thread Mill's last window-only height fields came to the card in WO-3388 slice 6, and the
// Chamfer, Engrave and V-carve Picked surface in slice 7 (Architect YES on the Face precedent).
// Classic mounts the window itself and is untouched.
import { useCamStore } from '../../store'
import { isMachineActionKind, takeNewOperationCarry, takeNewOperationTypeHint } from '../../store/slices/toolpaths'
import { requestOperationCreate } from './createTarget'

/** The type a bare New operation starts on: the window's own first type. */
export const DEFAULT_NEW_TYPE = 'contour_2d'

let fullEditorAsked = false

/** An Edit on a field the card does not author (a 3D operation's faces or height plan): the next
 *  window ask opens the window itself. No card has a Full editor button any more (slice 7). */
export function openFullEditor(open: () => void): void {
  fullEditorAsked = true
  open()
}

/** True while the window open now was asked for by the card's Full editor. */
export const isFullEditor = (): boolean => fullEditorAsked

/** The window closed: the next ask routes to the card again. */
export function fullEditorClosed(): void {
  fullEditorAsked = false
}

/** Turns a window ask into the card: a new operation on the asked type (the selected operation's,
 *  or the window's first), an edit on that operation's card. */
export function routeWindowAskToCard(): void {
  const s = useCamStore.getState()
  if (s.activeModal === 'edit-operation') {
    const payload = s.editingOpPayload
    s.closeModal()
    if (!payload) return
    s.setActiveSetup(payload.setupId)
    s.setActiveOperation(payload.opId)
    return
  }
  if (s.activeModal !== 'new-operation') return
  const hint = takeNewOperationTypeHint()
  takeNewOperationCarry()
  const setupId = s.project.activeSetupId
  const selected = s.project.setups.find(x => x.id === setupId)?.operations.find(op => op.id === s.project.activeOperationId)
  const type = hint ?? (selected && !isMachineActionKind(selected.type) ? selected.type : DEFAULT_NEW_TYPE)
  s.closeModal()
  requestOperationCreate(type)
}
