// WO-3304: the commands this lane declares for the others (order "Seams"): settings.open, home.start,
// edit.undo, edit.redo. Undo and Redo go through today's active-history rule, so the app bar and a
// ribbon button reach the same history. No key is bound here: the shortcut manager runs Mod chords inside
// text fields too, which would take Ctrl+Z from the field. The keys are ../shell/undoKeys, which leaves a
// text field's own undo alone and calls stepActiveHistory.
import { READY, type CommandSpec } from '../../commands'
import { getPartWorkspaceHistory, resolveActiveWorkspaceHistory } from '../../lib/workspace/activeWorkspaceHistory'
import { useCamStore } from '../../store'
import { showStartPage } from './homeModel'
import { editorTakesUndo } from '../../lib/workspace/editorUndo'

function activeHistory() {
  const s = useCamStore.getState()
  return resolveActiveWorkspaceHistory(s.workspace, { undo: s.undo, redo: s.redo, canUndo: s.canUndo, canRedo: s.canRedo }, getPartWorkspaceHistory())
}

/** Undo or Redo on the active history, when it has a step: the app bar's buttons, the commands
 *  below and the shell's Ctrl+Z / Ctrl+Y keys (../shell/undoKeys) all come here. P7-16: Undo with
 *  an editor open closes that editor first and undoes nothing (../shell/editorFirst). */
export function stepActiveHistory(step: 'undo' | 'redo'): void {
  if (step === 'undo' && editorTakesUndo()) return
  const h = activeHistory()
  if (step === 'undo') { if (h?.canUndo === true) h.undo() } else if (h?.canRedo === true) h.redo()
}

export const HOME_COMMANDS: readonly CommandSpec[] = [
  {
    id: 'settings.open',
    labelKey: 'ui2-settings-home.wo3304:settingsTitle',
    place: 'global',
    group: 'app',
    kind: 'momentary',
    availability: () => READY,
    run: () => useCamStore.getState().openModal('settings'),
  },
  {
    id: 'home.start',
    labelKey: 'ui2-settings-home.wo3304:homeStart',
    place: 'global',
    group: 'app',
    kind: 'momentary',
    availability: () => READY,
    run: () => showStartPage('recent'),
  },
  {
    id: 'edit.undo',
    labelKey: 'app-shell-settings-menus:TopToolbar.undo',
    place: 'global',
    group: 'edit',
    kind: 'momentary',
    availability: () => READY,
    run: () => stepActiveHistory('undo'),
  },
  {
    id: 'edit.redo',
    labelKey: 'app-shell-settings-menus:TopToolbar.redo',
    place: 'global',
    group: 'edit',
    kind: 'momentary',
    availability: () => READY,
    run: () => stepActiveHistory('redo'),
  },
]
