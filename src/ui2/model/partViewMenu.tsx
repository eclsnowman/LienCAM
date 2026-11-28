// The part editor's 3D view right-click (11-02: it opened nothing). One kit menu at the cursor:
// it first picks what is under the cursor, as a left click does (a face selects its body, empty space
// clears); then the selected step's own menu first (the same entries as its Steps row and timeline chip), then
// hide and isolate on the selection (the Show card's actions, drawn only while they can act), then
// the camera (fit, the standard views) and New sketch. While a sketch is open the sketch owns the
// right-click; a right-button drag (pan) opens nothing; the cards over the view keep their own menus.
import { useEffect, useState } from 'react'
import { useText } from '../../i18n'
import { ContextMenu } from '../../components/kit'
import { sketchSessionStore } from '../../components/model3d/workbench/sketchSessionStore'
import { useWorkspaceRegistry } from '../registry/context'
import { modelCommandId } from './modelTools'
import { useModelActions, useModelSnapshot } from './modelPort'
import { partViewMenuItems } from './partViewMenuItems'
import { useOpenPartId } from './openPart'
import { revertPart } from './partActions'

/** A press that travels this far before the menu (px) was a pan, not a menu request. */
const DRAG_PX = 5

/** Listens on the part editor's view card and opens the menu at the cursor. */
export function PartViewMenu({ active }: { active: boolean }) {
  const registry = useWorkspaceRegistry()
  const snap = useModelSnapshot()
  const act = useModelActions()
  const t = useText('ui2-model.wo3310')
  const wb = useText('sketch-and-model-workbench')
  const s5 = useText('ui2-design.s5')
  const shell = useText('ui2-shell.wo3285')
  const own = useText('ui2-design.m3b6')
  const bar = useText('ui2-design.s2')
  const openId = useOpenPartId()
  const [menu, setMenu] = useState<{ at: { x: number; y: number }; from: HTMLElement } | null>(null)

  useEffect(() => {
    if (!active) return
    const view = document.querySelector<HTMLElement>('[data-testid="ui2-model-view"]')
    if (!view) return
    let down: { x: number; y: number } | null = null
    let live = true
    const onDown = (e: PointerEvent) => { if (e.button === 2) down = { x: e.clientX, y: e.clientY } }
    const onContextMenu = (e: MouseEvent) => {
      const from = down
      down = null
      // the cards over the view and an open sketch have right-clicks of their own
      if (e.target instanceof Element && e.target.closest('.ui2-overlays, .kit-card, [role="menu"]')) return
      if (sketchSessionStore.getState().active) return
      e.preventDefault()
      if (from !== null && Math.hypot(e.clientX - from.x, e.clientY - from.y) > DRAG_PX) return
      e.stopPropagation()
      const at = { x: e.clientX, y: e.clientY }
      // pick what is under the cursor first, as a left click does, so the menu is about that
      const pick = window.__solidsWorkbenchHooks?.selectAt?.(at.x, at.y)
      void Promise.resolve(pick).catch(() => {}).then(() => { if (live) setMenu({ at, from: view }) })
    }
    view.addEventListener('pointerdown', onDown, true)
    view.addEventListener('contextmenu', onContextMenu, true)
    return () => {
      live = false
      view.removeEventListener('pointerdown', onDown, true)
      view.removeEventListener('contextmenu', onContextMenu, true)
    }
  }, [active])

  if (menu === null) return null
  const sketchId = modelCommandId('newSketch')
  const newSketch = registry.commandRegistry.get(sketchId) === undefined ? null : () => { void registry.commandRegistry.run(sketchId, { workspace: 'model' }) }
  // Option C (the owner 11-05): no part-level Done; Revert part is last, as on the part's card. It
  // is not red (Architect order B, 11-03): it asks first when there is something to lose.
  const finish = openId === null ? [] : [
    { id: 'revert', label: bar('revert'), hint: bar('tipRevert'), icon: 'undo', band: 'part', testId: 'part-view-menu-revert', run: () => { void revertPart() } },
  ]
  const items = [...partViewMenuItems(snap, act, { t, wb, s5, shell, own }, newSketch), ...finish]
  const step = snap.selectedId === null ? undefined : snap.features.find(f => f.id === snap.selectedId)
  const body = snap.selectedId === null ? undefined : snap.bodies.find(b => b.id === snap.selectedId)
  return (
    <ContextMenu
      title={body !== undefined ? body.name : step !== undefined ? t('chipMenu', { name: step.name }) : s5('viewMenu')}
      items={items}
      at={menu.at}
      returnFocus={menu.from}
      testId="part-view-menu"
      onClose={() => setMenu(null)}
    />
  )
}
