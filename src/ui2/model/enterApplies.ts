// Part editor audit (11-04): Enter applies the running feature card, the way OK does. Esc still
// cancels (the runtime's own key). Typing in one of the card's fields still works: Enter there
// commits the field (the field's own key) and then applies. Enter anywhere else that has its own
// use for it (a button, a menu, a list, a text area, a dialog, another panel's field) is left alone.
// It rides the shell's one key listener (withEnterApply, like ../shell/undoKeys), so no listener
// is added: the card only says what is running.
import { useEffect } from 'react'
import type { KeyChord, ShortcutManager } from '../../commands'
import type { ModelActions, RunningFeature } from './modelPort'

const CARD = '[data-testid="model-feature-card"]'
const OWN_ENTER = 'button, a[href], select, textarea, [contenteditable="true"], [role="menu"], [role="menuitem"], [role="listbox"], [role="option"], [role="dialog"], [role="alertdialog"]'

/** Whether Enter on `target` is the card's OK: the card's own field, or nothing else has focus. */
export function enterIsOk(target: EventTarget | null, doc: Document = document): boolean {
  if (!(target instanceof Element)) return true
  if (target === doc.body || target === doc.documentElement) return true
  // a ribbon button keeps focus after the press that started the tool: Enter is then the card's OK,
  // never a second press of the tool (E2E audit 11-04: Extrude, then Enter, did nothing)
  if (target.closest('[data-testid="ui2-ribbon"]') !== null && target.closest('[role="menu"], [role="listbox"], [role="dialog"]') === null) return true
  if (target.closest(OWN_ENTER) !== null) return false
  if (target.closest(CARD) !== null) return true
  // a field of another panel (the command search, the Browser's rename) keeps its Enter
  if (target.closest('input') !== null) return false
  // the view, or a non-field spot of the shell: no focused control of its own
  return true
}

let current: { running: RunningFeature; act: ModelActions } | null = null

/** The feature card says what is running while it is shown; Enter reads it. */
export function useEnterApplies(running: RunningFeature | null, act: ModelActions): void {
  useEffect(() => {
    if (running === null) return
    const mine = { running, act }
    current = mine
    return () => { if (current === mine) current = null }
  }, [running, act])
}

/** The shell's one key listener asks this first. True when Enter applied the running card. */
export function takeEnterApply(chord: KeyChord, focused: Element | null = typeof document === 'undefined' ? null : document.activeElement): boolean {
  if (chord.key !== 'Enter' || chord.shiftKey === true || chord.altKey === true || chord.ctrlKey === true || chord.metaKey === true) return false
  const c = current
  if (c === null || c.act.apply === undefined || c.running.applyBlocked !== undefined) return false
  // while the tool asks for a pick, the prompt bar owns its keys
  if (c.running.prompt !== undefined && c.running.prompt !== '') return false
  if (!enterIsOk(focused)) return false
  // a field commits on its own Enter first; apply once the runtime has taken the value
  if (focused instanceof Element && focused.closest('input') !== null) {
    requestAnimationFrame(() => requestAnimationFrame(() => current?.act.apply?.()))
  } else c.act.apply()
  return true
}

/** The manager the shell's listener drives: Enter-applies first, then everything else as before. */
export function withEnterApply<M extends ShortcutManager>(manager: M): M {
  return { ...manager, handle: (chord: KeyChord) => takeEnterApply(chord) || manager.handle(chord) }
}
