// WO-3300 (UI M2 W2-7a): a tool dialog's values as the New UI's feature card shows them. The open
// dialog stays the one owner of its values and its OK/Cancel: it publishes its fields here (in the
// Model port's CardSection shape) with the handlers that change them, and the runtime's Model port
// (useModelPort) hands them to the card. Edits from the card and from the dialog are the same edits.
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import type { MessageKey } from '../../../notices/types'
import type { CardSection } from '../../../ui2/model/modelPort'
import type { HandleSpec } from '../inview/handleSpec'

export interface RunningCard {
  /** The dialog's tool (the runtime's dialog kind, 'extrude', ...). */
  readonly kind: string
  readonly sections: readonly CardSection[]
  /** Why OK cannot run now, in words the dialog already shows; absent = OK is ready. */
  readonly applyBlocked?: MessageKey
  /** What the dialog waits for in the view now, in the words it already shows; absent = nothing. */
  readonly prompt?: string
  /** The dialog shows something the card cannot (an Apply or preview refusal), so the New UI keeps
   *  the dialog in view; otherwise the card stands in for it. */
  readonly needsDialog?: boolean
  /** In-view handles: the card's values the view lets the operator drag or type beside the geometry
   *  (inview/). Optional: a card without them behaves exactly as before. */
  readonly handles?: readonly HandleSpec[]
  setField(id: string, value: string | number | boolean | null): void
  /** B-04: bind a formula to a drivable number field; null when taken, else why not. */
  setFieldFormula?(id: string, text: string | null): string | null
  activateField?(id: string): void
  apply(): void
  cancel(): void
}

let current: RunningCard | null = null
const listeners = new Set<() => void>()

export function getRunningCard(): RunningCard | null {
  return current
}

/** Under the New UI's runtime (ModelSceneRuntime): the kind of the dialog the runtime has open, whose
 *  card the feature card shows. Null on the old page, which draws every dialog as today. */
export const CardHostContext = createContext<string | null>(null)

/** Whether a dialog that publishes a card of `kind` is drawn: not when the New UI's card stands in
 *  for it, unless it shows a refusal the card cannot carry. It stays mounted either way (it owns
 *  the values). */
export function useDialogDrawn(kind: string, needsDialog: boolean): boolean {
  const open = useContext(CardHostContext)
  return open === null || open !== kind || needsDialog
}

/** The open dialog's card, for a React view. */
export function useRunningCard(): RunningCard | null {
  return useSyncExternalStore(subscribeRunningCard, getRunningCard, getRunningCard)
}

/** P2-31: whether the open dialog's card of `kind` stands in for the dialog (published, and no refusal
 *  only the dialog can show). A boolean snapshot, so the host re-renders only when it flips, not on
 *  every value a handle drag publishes (that re-rendered the whole Model screen several times per
 *  preview). */
export function useCardStandsIn(kind: string): boolean {
  const get = (): boolean => cardStandsIn(current, kind)
  return useSyncExternalStore(subscribeRunningCard, get, get)
}

export function cardStandsIn(card: RunningCard | null, kind: string): boolean {
  return card !== null && card.kind === kind && card.needsDialog !== true
}

export function subscribeRunningCard(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

function publish(card: RunningCard | null): void {
  current = card
  for (const listener of [...listeners]) listener()
}

/** Publish an open dialog's card after every render; the handlers always run the latest render's
 *  closures. Withdrawn when the dialog closes. */
export function usePublishRunningCard(card: RunningCard): void {
  const latest = useRef(card)
  useLayoutEffect(() => { latest.current = card })
  const stable = useRef<RunningCard | null>(null)
  useEffect(() => {
    const handlers = {
      setField: (id: string, value: string | number | boolean | null) => latest.current.setField(id, value),
      setFieldFormula: (id: string, text: string | null) => latest.current.setFieldFormula?.(id, text) ?? null,
      activateField: (id: string) => latest.current.activateField?.(id),
      apply: () => latest.current.apply(),
      cancel: () => latest.current.cancel(),
    }
    const next: RunningCard = { kind: card.kind, sections: card.sections, applyBlocked: card.applyBlocked, prompt: card.prompt, needsDialog: card.needsDialog, ...(card.handles === undefined || card.handles.length === 0 ? {} : { handles: card.handles }), ...handlers }
    if (stable.current !== null && JSON.stringify(stable.current) === JSON.stringify(next)) return
    stable.current = next
    publish(next)
  })
  // withdrawn on unmount; forgetting what was published lets a remount (StrictMode runs effects
  // twice in development) publish it again
  useEffect(() => () => {
    if (current === stable.current) publish(null)
    stable.current = null
  }, [])
}
