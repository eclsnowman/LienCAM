// M3 (B3): how a screen gets the right-click menu. A tree row spreads `useRowMenu(ref)` on its
// element; the 3D view spreads `useViewMenu(pick)`, where `pick` names the object under the
// pointer. Right-click opens the menu at the pointer; with the row focused, the Menu key or
// Shift+F10 opens it at the row's lower left. In the view a toolpath under the pointer is its
// operation, and over empty space the view opens its own menu. Escape closes it and focus goes back
// to the row. A right-click only opens the menu: it selects nothing (a selection opens edit cards
// and move handles); the row it is about is lit while it is open. The menu lists the object
// commands that apply to the object's kind, so a screen never builds a menu of its own.
import { useCallback, useMemo, type KeyboardEvent, type MouseEvent } from 'react'
import type { MenuTarget } from '../registry/types'
import { objectKeyOf } from './targets'
import { contextMenu, useOpenMenu } from './menuState'
import { useCamStore } from '../../store'

export interface RowMenuProps {
  onContextMenu(event: MouseEvent<HTMLElement>): void
  onKeyDown(event: KeyboardEvent<HTMLElement>): void
  readonly 'aria-haspopup': 'menu'
  /** Set while the open menu is about this row (it is drawn lit). */
  readonly 'data-menu-open'?: true
}

const isMenuKey = (e: KeyboardEvent) => e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)

const FOCUSABLE = 'button:not([disabled]),[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'

/** What takes focus back when the menu closes: the focused element inside the row or view, else its
 *  first focusable element, else the element itself. */
function openerOf(el: HTMLElement): HTMLElement {
  const active = document.activeElement
  if (active instanceof HTMLElement && el.contains(active)) return active
  return el.matches(FOCUSABLE) ? el : el.querySelector<HTMLElement>(FOCUSABLE) ?? el
}

/** Open the right-click menu of `target` (no menu when it is null); it selects nothing. `from` is
 *  the row or view it opens from; focus goes back there when the menu closes. */
export function openMenuAt(target: MenuTarget | null, at: { x: number; y: number }, from?: HTMLElement): boolean {
  if (target === null) return false
  contextMenu.open(target, at, from === undefined ? undefined : openerOf(from))
  return true
}

/** Props for a row (or any element) that stands for one object. */
export function useRowMenu(target: MenuTarget | null): RowMenuProps {
  const key = target === null ? '' : objectKeyOf(target)
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the key names the target
  const stable = useMemo(() => target, [key])
  const onContextMenu = useCallback((e: MouseEvent<HTMLElement>) => {
    if (openMenuAt(stable, { x: e.clientX, y: e.clientY }, e.currentTarget)) { e.preventDefault(); e.stopPropagation() }
  }, [stable])
  const onKeyDown = useCallback((e: KeyboardEvent<HTMLElement>) => {
    if (!isMenuKey(e)) return
    const box = e.currentTarget.getBoundingClientRect()
    if (openMenuAt(stable, { x: box.left + 16, y: box.bottom }, e.currentTarget)) { e.preventDefault(); e.stopPropagation() }
  }, [stable])
  const open = useOpenMenu()
  const lit = open !== null && key !== '' && objectKeyOf(open.target) === key
  return { onContextMenu, onKeyDown, 'aria-haspopup': 'menu', ...(lit ? { 'data-menu-open': true as const } : {}) }
}

type OperationPicker = { pickOperationAtClientPosition?(x: number, y: number): string | null }

/** The operation whose toolpath is under a window point in the 3D view, if any. */
function operationAt(point: { x: number; y: number } | null): MenuTarget | null {
  if (point === null) return null
  const vp = Reflect.get(window, '__cncViewport') as OperationPicker | undefined
  const id = vp?.pickOperationAtClientPosition?.(point.x, point.y) ?? null
  if (id === null) return null
  const setup = useCamStore.getState().project.setups.find(s => s.operations.some(o => o.id === id))
  return setup === undefined ? null : { kind: 'operation', setupId: setup.id, operationId: id }
}

/** Over nothing, the 3D view's own menu (the camera, what the view draws): in the CAM workspaces,
 *  not while a sketch owns the view (its right-click is its own). */
function viewOrNothing(target: MenuTarget | null): MenuTarget | null {
  if (target !== null) return target
  const s = useCamStore.getState()
  return s.workspace === 'cam' && s.viewer.mode !== 'sketch' ? { kind: 'view' } : null
}

/** Props for the 3D view: a toolpath under the pointer is its operation, else `pick` reads the
 *  object under the pointer; over nothing the view's own
 *  menu opens (null where a sketch owns the view: no menu, and its right-click is left alone). From
 *  the keyboard it asks with no point. */
export function useViewMenu(pick: (point: { x: number; y: number } | null) => MenuTarget | null): Pick<RowMenuProps, 'onContextMenu' | 'onKeyDown'> {
  const onContextMenu = useCallback((e: MouseEvent<HTMLElement>) => {
    if (openMenuAt(viewOrNothing(operationAt({ x: e.clientX, y: e.clientY }) ?? pick({ x: e.clientX, y: e.clientY })), { x: e.clientX, y: e.clientY }, e.currentTarget)) { e.preventDefault(); e.stopPropagation() }
  }, [pick])
  const onKeyDown = useCallback((e: KeyboardEvent<HTMLElement>) => {
    if (!isMenuKey(e)) return
    const box = e.currentTarget.getBoundingClientRect()
    if (openMenuAt(viewOrNothing(pick(null)), { x: box.left + box.width / 2, y: box.top + box.height / 2 }, e.currentTarget)) { e.preventDefault(); e.stopPropagation() }
  }, [pick])
  return { onContextMenu, onKeyDown }
}
