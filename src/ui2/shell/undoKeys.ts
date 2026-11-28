// Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z for the New UI's project history (Setup, Toolpath, Design's 2D
// sketch home: every workspace whose history is the CAM project's). They ride the shell's one
// keydown listener (useWorkspaceKeys), so no listener is added. The classic window gets these keys
// from its top toolbar, which the New UI does not mount, so before this the New UI answered them
// only inside the part editor (that runtime owns its own capture-phase listener). A move in Setup
// showed a ready Undo button while Ctrl+Z did nothing.
//
// Same rules as the classic toolbar's listener:
//  - a key typed into a text field is the field's own undo, never the project's;
//  - the part editor's own capture-phase owner stops the event first, so one press is never two
//    undos (the G-code editor's Ctrl+Z is typed in its text area, a text field);
//  - only while the project history is the active one (store workspace 'cam'); the part editor
//    owns its history and Control has none.
// Undo and Redo step the same history the app bar's buttons and the edit.undo / edit.redo commands do.
import type { KeyChord, ShortcutManager } from '../../commands'
import { useCamStore } from '../../store'
import { stepActiveHistory } from '../home/commands'
// P7-16: installs the open-editor check every Undo route asks first
import './editorFirst'

/** Input types that take typed text: there Ctrl+Z belongs to the field. A focused checkbox or
 *  button does not take text, so the project's undo still answers. */
const TEXT_INPUTS = new Set(['text', 'number', 'search', 'email', 'url', 'tel', 'password', 'date', 'time', 'datetime-local', 'month', 'week', ''])

export function isTextEntry(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  if (!el || typeof el.tagName !== 'string') return false
  if (el.isContentEditable === true || el.tagName === 'TEXTAREA') return true
  if (el.tagName === 'INPUT') return TEXT_INPUTS.has(((el as HTMLInputElement).getAttribute('type') ?? '').toLowerCase())
  return false
}

/** Which history chord a key press is, or null. */
export function historyChord(e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>): 'undo' | 'redo' | null {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return null
  const key = e.key.toLowerCase()
  if (key === 'z') return e.shiftKey ? 'redo' : 'undo'
  if (key === 'y' && !e.shiftKey) return 'redo'
  return null
}

/** The shell's one key listener asks this first (useWorkspaceKeys wraps its shortcut manager, so
 *  the New UI keeps exactly one keydown listener). True when the chord was a history key it took;
 *  the listener then prevents the browser's own action. The part editor's capture-phase owner
 *  stops the event before it reaches the shell, so one press is never two undos. */
export function takeHistoryKey(chord: KeyChord, focused: Element | null = typeof document === 'undefined' ? null : document.activeElement): boolean {
  const step = historyChord({ key: chord.key, ctrlKey: chord.ctrlKey === true, metaKey: chord.metaKey === true, shiftKey: chord.shiftKey === true, altKey: chord.altKey === true })
  if (step === null) return false
  if (isTextEntry(focused)) return false
  if (useCamStore.getState().workspace !== 'cam') return false
  stepActiveHistory(step)
  return true
}

/** The manager the shell's listener drives: history keys first, then everything else as before. */
export function withHistoryKeys<M extends ShortcutManager>(manager: M): M {
  return { ...manager, handle: (chord: KeyChord) => takeHistoryKey(chord) || manager.handle(chord) }
}
