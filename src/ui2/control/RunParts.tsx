// WO-3394 (design C1): the small New UI pieces of Control's Main view, lifted out of ControlPage with
// no change to how they look: the Run module's heading (WO-3298), the folded console's title
// (WO-3298, M1 c1; its raw Clear stays in ControlPage, outside the src/ui2 raw-button count), and the slot the machine bar moves into while Control is the workspace.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { useText } from '../../i18n'
import { LockGlyph } from '../../components/kit/actions/icon'
import { BAND_SLOT_ID, TABROW_SLOT_ID } from '../shell/RibbonBand'
import { useUiPrefs } from '../../store/uiPrefs'

/** The Run module's heading: its name and the lock that says it never moves or hides. */
export function RunHeading() {
  const t = useText('ui2-control.wo3298')
  return (
    <div className="ui2-run-head" data-testid="ui2-run-head">
      <span className="ui2-run-title">{t('module.run')}</span>
      <LockGlyph label={t('runLocked')} />
    </div>
  )
}

/** The folded console keeps its name on its one line. */
export function FoldedConsoleTitle({ title }: { title: string }) {
  return <span className="ui2-console-title">{title}</span>
}

/** Owner 11-22: the open console's height is the operator's, like the column widths. Stored in
 *  uiPrefs.panelSizes under this key (logical px of the console's line area); none = the layout's own. */
export const CONSOLE_HEIGHT_KEY = 'control.console.body'
export const CONSOLE_HEIGHT_MIN = 60
export const CONSOLE_HEIGHT_MAX = 640

export function clampConsoleHeight(px: number): number {
  return Math.round(Math.min(CONSOLE_HEIGHT_MAX, Math.max(CONSOLE_HEIGHT_MIN, px)))
}

/** The operator's console height, or null for the layout's own. */
export function useConsoleHeight(): number | null {
  const stored = useUiPrefs((s) => s.panelSizes[CONSOLE_HEIGHT_KEY])
  return typeof stored === 'number' && Number.isFinite(stored) ? clampConsoleHeight(stored) : null
}

/** The interface scale the New UI shell set on its root (1 outside the shell), as the column edges read it. */
function uiScale(el: HTMLElement): number {
  const host = el.closest<HTMLElement>('[data-ui2]')
  const raw = host ? getComputedStyle(host).getPropertyValue('--ui2-scale').trim() : ''
  const n = Number(raw)
  return raw !== '' && Number.isFinite(n) && n > 0 ? n : 1
}

/** The open console's top edge: drag it up or down like the column edges (double-click, Home or
 *  Delete: the layout's own height). `body` is the console's line area whose height it sets. */
export function ConsoleHeightHandle({ body }: { body: () => HTMLElement | null }) {
  const t = useText('ui2-control.wo3298')
  const height = useConsoleHeight()
  const stop = useRef<(() => void) | null>(null)
  useEffect(() => () => stop.current?.(), [])
  const set = (px: number | null) => {
    const prefs = useUiPrefs.getState()
    if (px === null) prefs.resetPanelSize(CONSOLE_HEIGHT_KEY)
    else prefs.setPanelSize(CONSOLE_HEIGHT_KEY, clampConsoleHeight(px))
  }
  // the line area's layout height: its drawn height over the New UI scale
  const current = (scale: number) => {
    const el = body()
    return height ?? (el ? el.getBoundingClientRect().height / scale : 120)
  }
  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    stop.current?.()
    const el = e.currentTarget
    const pointer = e.pointerId
    const startY = e.clientY
    const scale = uiScale(el)
    const start = current(scale)
    try { el.setPointerCapture(pointer) } catch { /* the pointer is already gone */ }
    const move = (ev: PointerEvent) => set(start + (startY - ev.clientY) / scale)
    const end = (keep: boolean) => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
      try { el.releasePointerCapture(pointer) } catch { /* released already */ }
      stop.current = null
      if (!keep) set(height)
    }
    const up = () => end(true)
    const cancel = () => end(false)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
    stop.current = () => end(false)
  }
  const key = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 64 : 16
    const by = e.key === 'ArrowUp' ? step : e.key === 'ArrowDown' ? -step : 0
    if (by !== 0) { e.preventDefault(); set(current(uiScale(e.currentTarget)) + by) }
    else if (e.key === 'Home' || e.key === 'Delete') { e.preventDefault(); set(null) }
  }
  return (
    <div
      className="ui2-console-height-handle"
      data-testid="ui2-console-height-handle"
      role="separator"
      tabIndex={0}
      aria-orientation="horizontal"
      aria-label={t('resize.console')}
      aria-valuenow={height ?? undefined}
      aria-valuemin={CONSOLE_HEIGHT_MIN}
      aria-valuemax={CONSOLE_HEIGHT_MAX}
      onPointerDown={down}
      onKeyDown={key}
      onDoubleClick={() => set(null)}
    />
  )
}

/** WO-3298: where the machine bar goes in the New UI. While Control is the workspace it sits in the
 *  shell's ribbon: in the band under the tabs, or in the tab row itself in a compact window (M1 c1,
 *  c6). Null (draw it in place) when it is not wanted there or the slot is not in the document yet.
 *  Watches the document, so a slot that mounts later or is replaced is picked up. */
export function useMachineBarTarget(wanted: boolean, inTabs: boolean): HTMLElement | null {
  const id = wanted ? (inTabs ? TABROW_SLOT_ID : BAND_SLOT_ID) : null
  const [target, setTarget] = useState<HTMLElement | null>(null)
  useLayoutEffect(() => {
    if (!id) { setTarget(null); return undefined }
    const find = () => setTarget(prev => {
      const el = document.getElementById(id)
      return prev === el ? prev : el
    })
    find()
    const watch = new MutationObserver(find)
    watch.observe(document.body, { childList: true, subtree: true })
    return () => watch.disconnect()
  }, [id])
  return target
}
