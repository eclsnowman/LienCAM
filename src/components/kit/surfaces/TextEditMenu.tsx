// P11-10 (WO-3492): the one right-click menu of every text field: Cut, Copy, Paste and Select all,
// drawn in the kit ContextMenu. Mounted once at the app root; it answers a right-click (or the Menu
// key) on any text input or text area that no screen gave a menu of its own (a screen's own menu
// marks the event handled first). The entries act on the selection the field had when the menu
// opened. An entry that cannot run says why (rule 11); a paste the browser will not allow says
// how to paste instead.
import { memo, useEffect, useState } from 'react'
import { textFor } from '../../../i18n'
import { notices } from '../../../notices'
import { ContextMenu, type ContextMenuItem } from './ContextMenu'

type TextTarget = HTMLInputElement | HTMLTextAreaElement

/** Input types that hold text a person types (and so take this menu). */
const TEXT_TYPES = new Set(['text', 'search', 'email', 'url', 'tel', 'password', 'number', ''])

export function textTargetOf(target: EventTarget | null): TextTarget | null {
  if (target instanceof HTMLTextAreaElement) return target
  if (target instanceof HTMLInputElement && TEXT_TYPES.has((target.getAttribute('type') ?? '').toLowerCase())) return target
  return null
}

interface OpenTextMenu {
  readonly el: TextTarget
  readonly at: { readonly x: number; readonly y: number }
  readonly start: number
  readonly end: number
}

/** The selection, where the field type keeps one (a number input does not). */
function selectionOf(el: TextTarget): { start: number; end: number } {
  try { return { start: el.selectionStart ?? 0, end: el.selectionEnd ?? 0 } } catch { return { start: 0, end: el.value.length } }
}

function restore(open: OpenTextMenu): void {
  open.el.focus({ preventScroll: true })
  try { open.el.setSelectionRange(open.start, open.end) } catch { /* the type keeps no selection */ }
}

const exec = (command: string, value?: string): boolean => {
  try { return typeof document.execCommand === 'function' && document.execCommand(command, false, value) } catch { return false }
}

/** Put text in place of the selection the way typing does, so the field's own change handling runs. */
function insert(el: TextTarget, text: string): void {
  if (exec('insertText', text)) return
  const start = el.selectionStart ?? el.value.length
  const end = el.selectionEnd ?? start
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, el.value.slice(0, start) + text + el.value.slice(end))
  try { el.setSelectionRange(start + text.length, start + text.length) } catch { /* no selection */ }
  el.dispatchEvent(new Event('input', { bubbles: true }))
}

const isMac = () => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

/** The menu's entries for a field and its selection when the menu opened. */
export function textEditItems(open: OpenTextMenu): ContextMenuItem[] {
  const t = textFor('text-edit-menu.p11-10')
  const key = (k: string) => `${isMac() ? '⌘' : 'Ctrl+'}${k}`
  const locked = open.el.readOnly || open.el.disabled
  const picked = open.end > open.start
  const selected = () => open.el.value.slice(open.start, open.end)
  const copy = () => {
    if (exec('copy')) return
    void navigator.clipboard?.writeText(selected()).catch(() => undefined)
  }
  return [
    {
      id: 'textEdit.cut', label: t('cut'), icon: 'scissors', shortcut: key('X'), band: 'clip', testId: 'kit-textmenu-cut',
      reason: locked ? t('readOnly') : !picked ? t('nothingSelected') : undefined,
      run: () => {
        restore(open)
        if (exec('cut')) return
        copy()
        insert(open.el, '')
      },
    },
    {
      id: 'textEdit.copy', label: t('copy'), icon: 'copy', shortcut: key('C'), band: 'clip', testId: 'kit-textmenu-copy',
      reason: !picked ? t('nothingSelected') : undefined,
      run: () => { restore(open); copy() },
    },
    {
      id: 'textEdit.paste', label: t('paste'), icon: 'paste', shortcut: key('V'), band: 'clip', testId: 'kit-textmenu-paste',
      reason: locked ? t('readOnly') : undefined,
      run: () => {
        restore(open)
        const blocked = () => { notices.post({ level: 'cannot-do-this', key: 'text-edit-menu.p11-10:pasteBlocked' }) }
        const read = navigator.clipboard?.readText?.bind(navigator.clipboard)
        if (read === undefined) { if (!exec('paste')) blocked(); return }
        void read().then(
          text => { restore(open); insert(open.el, text) },
          () => { restore(open); if (!exec('paste')) blocked() },
        )
      },
    },
    {
      id: 'textEdit.selectAll', label: t('selectAll'), icon: 'box-select', shortcut: key('A'), band: 'select', testId: 'kit-textmenu-select-all',
      run: () => { open.el.focus({ preventScroll: true }); open.el.select() },
    },
  ]
}

/** Draws the text menu when one is open. Mount once, at the app root. */
export const TextEditMenuHost = memo(function TextEditMenuHost() {
  const [open, setOpen] = useState<OpenTextMenu | null>(null)
  useEffect(() => {
    const onMenu = (e: MouseEvent) => {
      // a screen that has its own menu for this spot has already answered
      if (e.defaultPrevented) return
      const el = textTargetOf(e.target)
      if (el === null) return
      e.preventDefault()
      const box = el.getBoundingClientRect()
      // the Menu key gives no pointer: open at the field's lower left
      const at = e.clientX === 0 && e.clientY === 0 ? { x: box.left + 8, y: box.bottom } : { x: e.clientX, y: e.clientY }
      setOpen({ el, at, ...selectionOf(el) })
    }
    document.addEventListener('contextmenu', onMenu)
    return () => document.removeEventListener('contextmenu', onMenu)
  }, [])
  if (open === null) return null
  const t = textFor('text-edit-menu.p11-10')
  return (
    <ContextMenu
      key={`${open.at.x},${open.at.y}`}
      title={t('title')}
      untitled
      items={textEditItems(open)}
      at={open.at}
      returnFocus={open.el}
      onClose={() => setOpen(null)}
      testId="kit-textmenu"
    />
  )
})
