// P7-16 (WO-3523, the owner 11-13: "Undo with an editor open cancels the editor first, with nothing
// stuck"). Undo with an editor open closes that editor, exactly as Esc closes it, and changes
// nothing else; the next Undo undoes the last change. Before this, Ctrl+Z (and the app bar's Undo)
// stepped the history BEHIND the open editor: a new operation's card stayed up over a project that
// had just lost its last change, and the part editor's Undo removed features under a running card.
//
// The editors, by where they live (every route, rule 4):
//  - Setup, Toolpath and Simulate: the new operation card, the setup card and the view's picks
//    (lay on face, project to plane): the same exit Esc takes (ui2/view/exitSelection).
//  - any open dialog or window over the project (Post, a library, a confirm): Undo changes nothing
//    behind it; the dialog keeps its own keys.
//  - Design (the part editor): the running feature card (Extrude, Fillet, a datum...) and the
//    picks that start one: the same exit Esc takes (the runtime's cancelAction, then the card's
//    Cancel). The runtime's own Ctrl+Z listener and its Undo button ask closeModelEditor too.
//  - a sketch on a model plane or face keeps its own Undo (one sketch line per step; closing the
//    sketch would throw the drawing away), but stops at the sketch's start: never the model behind
//    it (components/model3d/runtime/useHistoryAndTree).
//  - the 2D sketch editor and a drawing keep their own Undo, as ruled before (WO-2871, drawings).
// Cancel never loses a saved change: every editor above holds its edit until OK / Create / Save.
import { dialogStack } from '../../commands'
import { setEditorUndoGuard } from '../../lib/workspace/editorUndo'
import { useCamStore } from '../../store'
import { closeModelEditor } from '../model/editorFirst'
import { exitWorkspaceAction } from '../view/exitSelection'
import { workspaceIdFor } from './workspaces'

/** Undo asks this first. True when an editor was open: it is closed (or, for a dialog, left to
 *  itself) and Undo stops there. */
export function editorTakesUndo(): boolean {
  const s = useCamStore.getState()
  if (s.workspace === 'part') return closeModelEditor()
  if (s.workspace !== 'cam') return false
  const ws = workspaceIdFor(s.workspace, s.viewer.mode)
  if ((ws === 'setup' || ws === 'toolpath' || ws === 'simulate') && exitWorkspaceAction()) return true
  return dialogStack.size > 0 || s.activeModal !== null
}

// The shell's Undo routes (stepActiveHistory) ask this through the seam; installed on load, since
// the shell's key module imports this one.
setEditorUndoGuard(editorTakesUndo)
