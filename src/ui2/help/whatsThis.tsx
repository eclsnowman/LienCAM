// M3 Help (H2): What's this? A pick mode (the Help menu's row, or Shift+F1). The control under the
// pointer is outlined with a short "<section> · click for Help" chip; a click opens that section
// and leaves the mode, and Escape leaves it too. While the mode is on, a press reaches no control:
// a pick never runs a command or moves the machine. The stop controls are the exception: E-STOP,
// Stop and Feed hold take the press as always and the mode ends (rule 11: nothing new blocks them).
//
// What a pick opens, most specific first:
//   1. a Properties field with its own help glyph: that glyph's help;
//   2. the nearest `data-help-key` (a registry button carries `command:<id>`, a Properties card
//      `card:<id>`): its section in the one help-topic map (src/help/topicMap.ts);
//   3. otherwise, Help for what is in front of you (contextHelp, as F1).
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import { useText } from '../../i18n'
import { useDialogEntry } from '../../commands'
import { helpFor, type HelpKey, type HelpRef } from '../../help/topicMap'
import { openHelpTopic } from '../../help/helpOpen'
import type { WorkspaceRegistry } from '../registry/types'
import { contextHelp, topicTitle } from './contextHelp'
import './help.css'

export const useWhatsThis = create<{ on: boolean }>(() => ({ on: false }))
export const startWhatsThis = (): void => useWhatsThis.setState({ on: true })
export const stopWhatsThis = (): void => useWhatsThis.setState({ on: false })

/** The stop controls: a press on one is never taken by the pick. */
const STOPS = '[data-testid="control-estop"], [data-transport="stop"], [data-transport="hold"], [data-safety-stop]'

export type Pick =
  | { readonly kind: 'stop' }
  | { readonly kind: 'field'; readonly label: string; readonly glyph: HTMLElement }
  | { readonly kind: 'topic'; readonly ref: HelpRef; readonly key: HelpKey | null }

/** What a click on `el` would open. */
export function pickAt(el: Element | null, registry: WorkspaceRegistry): Pick {
  if (el?.closest(STOPS)) return { kind: 'stop' }
  const row = el?.closest('[data-kit="PropRow"]')
  const glyph = row?.querySelector<HTMLElement>('[data-kit="FieldHelp"][data-opens="true"]')
  if (row && glyph) return { kind: 'field', label: row.querySelector('.kit-proprow-labeltext')?.textContent ?? '', glyph }
  for (let at = el?.closest('[data-help-key]'); at; at = at.parentElement?.closest('[data-help-key]') ?? null) {
    const key = at.getAttribute('data-help-key') as HelpKey
    const ref = helpFor(key)
    if (ref !== undefined) return { kind: 'topic', ref, key }
  }
  return { kind: 'topic', ref: contextHelp(registry), key: null }
}

/** Open what a pick names. */
export function openPick(pick: Pick): void {
  if (pick.kind === 'field') pick.glyph.click()
  else if (pick.kind === 'topic') openHelpTopic(pick.ref.topic, pick.ref.anchor ?? null)
}

const PRESSES = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu', 'auxclick'] as const

/** The pick mode's layer: the outline, the chip and the hint. Mounted once, beside the Help menu. */
export function WhatsThisLayer({ registry }: { registry: WorkspaceRegistry }) {
  const words = useText('ui2-file-help.m3')
  const on = useWhatsThis(s => s.on)
  const [hover, setHover] = useState<{ box: DOMRect; label: string } | null>(null)
  const outline = useRef<HTMLDivElement>(null)
  const chip = useRef<HTMLDivElement>(null)
  // Escape leaves, through the app's one Escape stack (on top of any open window)
  useDialogEntry(on, 'whats-this', stopWhatsThis)
  // the outline and the chip follow the control under the pointer
  useLayoutEffect(() => {
    if (hover === null) return
    for (const el of [outline.current, chip.current]) {
      el?.style.setProperty('--wt-x', `${hover.box.left}px`)
      el?.style.setProperty('--wt-y', `${hover.box.top}px`)
      el?.style.setProperty('--wt-w', `${hover.box.width}px`)
      el?.style.setProperty('--wt-h', `${hover.box.height}px`)
    }
  }, [hover])
  useEffect(() => {
    if (!on) return
    document.body.dataset.whatsThis = 'on'
    // false from the pick on: the field glyph's own click must reach it before the effect is undone
    let live = true
    const labelOf = (pick: Pick): string =>
      pick.kind === 'field' ? pick.label : pick.kind === 'topic' ? topicTitle(pick.ref.topic) : ''
    const move = (e: Event) => {
      if (!live) return
      const el = e.target instanceof Element ? e.target : null
      const pick = pickAt(el, registry)
      const at = el?.closest('[data-kit="PropRow"], [data-help-key], button, [role="button"], [role="menuitem"], [data-kit]') ?? el
      setHover(pick.kind === 'stop' || at === null ? null : { box: at.getBoundingClientRect(), label: labelOf(pick) })
    }
    const press = (e: Event) => {
      if (!live) return
      const el = e.target instanceof Element ? e.target : null
      const pick = pickAt(el, registry)
      if (pick.kind === 'stop') { live = false; stopWhatsThis(); return }
      e.preventDefault()
      e.stopPropagation()
      if (e.type !== 'click') return
      live = false
      stopWhatsThis()
      openPick(pick)
    }
    window.addEventListener('pointermove', move, true)
    for (const type of PRESSES) window.addEventListener(type, press, true)
    return () => {
      delete document.body.dataset.whatsThis
      window.removeEventListener('pointermove', move, true)
      for (const type of PRESSES) window.removeEventListener(type, press, true)
      setHover(null)
    }
  }, [on, registry])
  if (!on) return null
  return (
    <>
      <div className="ui2-whatsthis-hint" data-testid="ui2-whatsthis-hint" role="status">{words('whatsThisHint')}</div>
      {hover && (
        <>
          <div ref={outline} className="ui2-whatsthis-outline" data-testid="ui2-whatsthis-outline" />
          <div ref={chip} className="ui2-whatsthis-chip" data-testid="ui2-whatsthis-chip">{words('clickForHelp', { topic: hover.label })}</div>
        </>
      )}
    </>
  )
}
