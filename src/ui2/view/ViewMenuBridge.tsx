// UI M3 (lane B2): right-click in the 3D view opens the right-click menu of the object under the
// pointer, the same menu as its tree row (lane B3's useViewMenu). The view is today's viewport,
// which has a menu of its own; this listens first on the view card, and when the pointer is on an
// object it opens the New UI menu and the old one stays shut. A right-button drag (pan or orbit)
// opens nothing; empty space is left to the viewport. The keyboard's side (the menu key, Shift+F10,
// Escape clearing the selection) is commands on the one shortcut listener, registration.ts.
import { useCallback, useEffect } from 'react'
import type { MouseEvent as ReactMouseEvent } from 'react'
import { useCamStore } from '../../store'
import { useViewMenu } from '../context-menu'
import type { MenuTarget } from '../registry/types'
import { viewPickTarget, type ViewPick } from './viewMenu'
import { selectOther, selectOtherViewport, stackAt } from './selectOtherState'

interface PickViewport {
  pickAtClientPosition?(x: number, y: number, allowNonMovableStockTarget?: boolean): ViewPick
  consumeRightButtonWasDrag?(x: number, y: number): boolean
}

const viewport = (): PickViewport | undefined => Reflect.get(window, '__cncViewport') as PickViewport | undefined

export function ViewMenuBridge() {
  const pick = useCallback((point: { x: number; y: number } | null): MenuTarget | null => {
    const vp = viewport()
    const project = useCamStore.getState().project
    return point && vp?.pickAtClientPosition ? viewPickTarget(project, vp.pickAtClientPosition(point.x, point.y)) : null
  }, [])
  const menu = useViewMenu(pick)

  useEffect(() => {
    const view = document.querySelector<HTMLElement>('[data-testid="ui2-view"]')
    if (!view) return
    const onContextMenu = (e: MouseEvent) => {
      // the cube and the cards over the view have menus of their own
      if (e.target instanceof Element && e.target.closest('.ui2-overlays')) return
      if (viewport()?.consumeRightButtonWasDrag?.(e.clientX, e.clientY)) {
        e.preventDefault()
        e.stopPropagation()
        return
      }
      // WO-3377: while an operation card's pick box is armed (its holes or its floor), right-click
      // lists everything that pick could take under the pointer, hidden ones included
      if (selectOtherViewport()?.pickSessionKind?.()) {
        if (selectOther.open({ x: e.clientX, y: e.clientY }, stackAt({ x: e.clientX, y: e.clientY }), view)) {
          e.preventDefault()
          e.stopPropagation()
        }
        return
      }
      menu.onContextMenu(e as unknown as ReactMouseEvent<HTMLElement>)
    }
    view.addEventListener('contextmenu', onContextMenu, true)
    return () => {
      view.removeEventListener('contextmenu', onContextMenu, true)
    }
  }, [menu])

  return null
}

