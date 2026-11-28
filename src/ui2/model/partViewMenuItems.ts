// The part editor's 3D view menu entries (see partViewMenu.tsx): the selected step's own menu, hide
// and isolate on the selection, the camera, New sketch. Each entry is drawn only while it can act,
// and each carries a hover line.
import type { useText } from '../../i18n'
import type { ContextMenuItem, ViewPreset } from '../../components/kit'
import type { ModelActions, ModelSnapshot } from './modelPort'
import { stepMenuItems, type MenuWords } from './featureMenu'
import { bodyMenuItems } from './bodyMenu'

type Text = ReturnType<typeof useText>

const VIEWS = [
  { view: 'top', key: 'viewTop' }, { view: 'front', key: 'viewFront' }, { view: 'right', key: 'viewRight' }, { view: 'iso', key: 'viewIso' },
] as const satisfies readonly { view: ViewPreset; key: string }[]

export interface PartViewWords extends MenuWords { readonly shell: Text; readonly s5: Text; readonly own: Text }

/** The view menu's entries for what the snapshot shows now. Each is drawn only while it can act. */
export function partViewMenuItems(snap: ModelSnapshot, act: ModelActions, w: PartViewWords, newSketch: (() => void) | null): ContextMenuItem[] {
  const { shell, s5 } = w
  const items: ContextMenuItem[] = []
  const at = snap.selectedId === null ? -1 : snap.features.findIndex(f => f.id === snap.selectedId)
  if (at >= 0) items.push(...stepMenuItems(snap.features, at, act, w, snap.folders ?? []).map(i => ({ ...i, band: `step-${i.band ?? ''}` })))
  // a body picked in the view (a face click selects its body, whose id is its step's): the same
  // menu as its Bodies row, as one "Body ›" flyout so the menu stays short
  const body = snap.selectedId === null ? undefined : snap.bodies.find(b => b.id === snap.selectedId)
  const bodyItems = body === undefined ? [] : bodyMenuItems(body, act, w.wb, w.own).map(i => ({ ...i, testId: `part-view-menu-body-${i.id}` }))
  if (body !== undefined && bodyItems.length > 0) {
    items.push({ id: 'body', label: w.own('bodyMenu'), hint: w.own('bodyMenuTip', { name: body.name }), band: 'body', run: () => {}, submenu: bodyItems })
  }
  const v = snap.display?.visibility
  if (v !== undefined) {
    if (v.faces > 0 && act.hideSelectedFaces) items.push({ id: 'hide-faces', label: shell('hideFaces', { count: v.faces }), hint: s5('viewMenuHideHint'), icon: 'eye', band: 'show', run: () => act.hideSelectedFaces?.() })
    if ((v.isolate || v.bodies > 0) && act.isolateSelection) items.push({ id: 'isolate', label: shell(v.isolate ? 'endIsolate' : 'isolateSelection'), hint: s5('viewMenuIsolateHint'), band: 'show', run: () => act.isolateSelection?.() })
    if (v.hidden && act.showAll) items.push({ id: 'show-all', label: shell('showAllAgain'), hint: s5('viewMenuShowAllHint'), icon: 'eye', band: 'show', run: () => act.showAll?.() })
  }
  if (act.fitView) items.push({ id: 'fit', label: s5('viewMenuFit'), hint: s5('viewMenuFitHint'), band: 'camera', run: () => act.fitView?.() })
  if (act.setCameraView) {
    items.push({
      id: 'views', label: s5('viewMenuViews'), hint: s5('viewMenuViewsHint'), band: 'camera', run: () => {},
      submenu: VIEWS.map(({ view, key }) => ({ id: `view-${view}`, label: shell(key), hint: s5('viewMenuViewHint', { name: shell(key) }), testId: `part-view-menu-view-${view}`, run: () => act.setCameraView?.(view) })),
    })
  }
  if (newSketch !== null) items.push({ id: 'new-sketch', label: s5('viewMenuNewSketch'), hint: s5('viewMenuNewSketchHint'), icon: 'new-sketch', band: 'new', run: newSketch })
  return items.map(i => ({ ...i, testId: i.testId ?? `part-view-menu-${i.id}` }))
}
