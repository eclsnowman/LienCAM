// WO-3394 (design C1): the New UI's Connect notes (M3 B13, new-user audit item 14), lifted out of
// ControlPage. Null with the New UI off, so Classic says nothing new.
import { textFor } from '../../i18n'
import { isNewUiOn } from '../newUiSwitch'

/** While the browser's port list is open: what Connect is waiting for (serial only). */
export function connectPickPortNote(kind: string): string | null {
  return kind === 'serial' && isNewUiOn() ? textFor('ui2-control-view.m3b13')('connectPickPort') : null
}

/** A Connect that found no port says so, gently, in the panel and the console. */
export function connectNoPortNote(): string | null {
  return isNewUiOn() ? textFor('ui2-control-view.m3b13')('connectNoPort') : null
}
