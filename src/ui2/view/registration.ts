// WO-3297 (UI M2 W2-4): what the view lane adds for every workspace: the Show card's shared rows
// (M3: the one place for view options; they replaced the Display menu), the view toolbar, the
// selection prompt, the command that opens the Show card, and (UI M3) the bed scene that keeps the
// view on the active bed, the right-click menu of the object under the pointer, and Escape clearing
// what is selected in the view.
import { READY, type CommandSpec } from '../../commands'
import { useCamStore } from '../../store'
import { clearWorkspaceSelection, exitWorkspaceAction } from './exitSelection'
import { BedSceneSync } from './BedSceneSync'
import { ViewMenuBridge } from './ViewMenuBridge'
import { SelectOtherHost } from './selectOther'
import { selectOtherCommand } from './selectOtherState'
import { ViewPrompt } from './ViewPrompt'
import { ViewToolbar } from './ViewToolbar'
import { VIEW_SHOW_ROWS } from './showRows'
import { openMenuAt } from '../context-menu'
import { escapeTakenElsewhere, viewPickTarget } from './viewMenu'
import { modelPort } from '../model/modelPort'
import type { WorkspaceRegistration } from '../registry'

const showCard: CommandSpec = {
  id: 'view.showCard',
  labelKey: 'ui2-simulate-view.wo3297:showCardCommand',
  place: 'global',
  group: 'view',
  kind: 'momentary',
  availability: () => READY,
  run: () => {
    document.querySelector<HTMLButtonElement>('[data-testid="ui2-showcard"] .kit-showcard-header')?.click()
  },
}

const VIEW_WORKSPACES: readonly string[] = ['setup', 'sketch', 'toolpath', 'simulate']

/** Escape in a workspace with the 3D view closes an open Show card, else clears what is selected in
 *  the view (picked faces, the part or stock), once the dialog stack has passed it on; a field
 *  being typed in or an open menu keeps it. Through the one shortcut listener, so the view adds no
 *  key listener of its own. */
export const clearViewSelection: CommandSpec = {
  id: 'view.clearSelection',
  labelKey: 'ui2-simulate-view.wo3297:clearSelection',
  place: 'global',
  group: 'view',
  kind: 'momentary',
  shortcut: 'Escape',
  availability: () => READY,
  run: ctx => {
    if (typeof document === 'undefined') return
    // review A-31: in Design, Escape cancels the running feature (a Fillet, an Extrude); a field
    // that is being typed in keeps its own Escape
    if (ctx.workspace === 'model') {
      const typingHere = document.activeElement instanceof HTMLElement && (document.activeElement.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName))
      const port = modelPort()
      if (!typingHere && !escapeTakenElsewhere(document.activeElement)) {
        if (port.actions.cancelAction?.()) return
        if (port.snapshot().running !== null) port.actions.cancel?.()
        else port.actions.clearSelection?.()
      }
      return
    }
    if (!VIEW_WORKSPACES.includes(ctx.workspace)) return
    if (!escapeTakenElsewhere(document.activeElement) && exitWorkspaceAction()) return
    if (escapeTakenElsewhere(document.activeElement)) return
    // an open Show card closes first
    const card = document.querySelector<HTMLElement>('[data-testid="ui2-showcard"][data-open="true"]')
    if (card) { card.querySelector<HTMLButtonElement>('.kit-showcard-header')?.click(); return }
    clearWorkspaceSelection()
  },
}

/** The menu key or Shift+F10 with the view in front: the selected part's right-click menu, over the
 *  middle of the view. Focus on a field or on another card's control keeps the key there. */
function openSelectionMenu(ctx: { workspace: string }): void {
  if (!VIEW_WORKSPACES.includes(ctx.workspace) || typeof document === 'undefined') return
  const view = document.querySelector<HTMLElement>('[data-testid="ui2-view"]')
  const focus = document.activeElement
  if (!view || (focus && focus !== document.body && !view.contains(focus)) || escapeTakenElsewhere(focus)) return
  // on the view cube the key opens the cube's own menu (its views and the home view)
  if (focus instanceof HTMLElement && focus.closest('.kit-viewcube')) {
    const at = focus.getBoundingClientRect()
    focus.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: at.left + at.width / 2, clientY: at.top + at.height / 2 }))
    return
  }
  const project = useCamStore.getState().project
  const selected = useCamStore.getState().viewer.selectedGeometryId ?? null
  const box = view.getBoundingClientRect()
  openMenuAt(selected ? viewPickTarget(project, { kind: 'part', id: selected }) : null, { x: box.left + box.width / 2, y: box.top + box.height / 2 })
}

export const selectionMenuKey: CommandSpec = {
  id: 'view.selectionMenu',
  labelKey: 'ui2-simulate-view.wo3297:selectionMenuCommand',
  place: 'global',
  group: 'view',
  kind: 'momentary',
  shortcut: 'Shift+F10',
  availability: () => READY,
  run: openSelectionMenu,
}

export const selectionMenuContextKey: CommandSpec = {
  ...selectionMenuKey,
  id: 'view.selectionMenuKey',
  labelKey: 'ui2-simulate-view.wo3297:selectionMenuKeyCommand',
  shortcut: 'ContextMenu',
}

export const registration: WorkspaceRegistration = {
  owner: 'view',
  viewOverlays: [
    { id: 'view-toolbar', workspace: ['setup', 'sketch', 'toolpath', 'simulate'], order: 150, placement: 'view', Component: ViewToolbar },
    { id: 'view-prompt', workspace: ['setup', 'sketch', 'toolpath', 'simulate'], order: 200, placement: 'view', Component: ViewPrompt },
    { id: 'view-bed-scene', workspace: ['setup', 'sketch', 'toolpath', 'simulate'], order: 300, placement: 'right', Component: BedSceneSync },
    { id: 'view-menu', workspace: ['setup', 'sketch', 'toolpath', 'simulate'], order: 310, placement: 'right', Component: ViewMenuBridge },
  ],
  showRows: VIEW_SHOW_ROWS,
  commands: [showCard, clearViewSelection, selectionMenuKey, selectionMenuContextKey],
  // WO-3377: Select other (everything under the pointer) and its list
  windows: [{ id: 'select-other', Component: SelectOtherHost }],
  objectCommands: [selectOtherCommand],
}
