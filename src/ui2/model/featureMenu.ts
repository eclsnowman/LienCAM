// The feature menus' shared parts: Delete as the shipped tree asks it (the Sketches list's row menu)
// and, Design rethink step 1 (d), a history chip's right-click menu. Design redo step 5: the same
// step menu opens from a Steps tree row and a timeline chip (Edit, Roll to here, Switch off, Move to
// folder, Delete), and a folder opens the same folder menu in both places.
import type { useText } from '../../i18n'
import type { ContextMenuItem } from '../../components/kit'
import { useCamStore } from '../../store'
import { markerAfterRow, type FeatureRow, type FolderRow, type ModelActions } from './modelPort'
import { folderRename, folderSwitchedOff, historyFolds, type HistoryRun } from './historyFolds'
import { stepRename } from './stepRename'

export type Text = ReturnType<typeof useText>

/** The words the step and folder menus use: the Model words, the workbench's, and step 5's. */
export interface MenuWords { readonly t: Text; readonly wb: Text; readonly s5?: Text }

/** "Move to folder ▸": each other folder, a new folder (opened to type its name), out of its folder. */
function moveToFolderItem(f: FeatureRow, folders: readonly FolderRow[], act: ModelActions, s5: Text): ContextMenuItem | null {
  const move = act.moveToFolder
  if (move === undefined || f.genesis) return null
  const sub: ContextMenuItem[] = folders.filter(d => d.id !== f.folderId).map(d => ({ id: `folder-${d.id}`, label: d.name, icon: 'folder', run: () => move(f.id, d.id) }))
  if (act.createFolder !== undefined) {
    sub.push({
      id: 'folder-new', label: s5('newFolder'), icon: 'plus', band: 'new',
      run: () => {
        const id = act.createFolder?.(s5('newFolderName', { n: folders.length + 1 }))
        if (id === undefined) return
        move(f.id, id)
        folderRename.start(id)
      },
    })
  }
  if (f.folderId !== undefined) sub.push({ id: 'folder-out', label: s5('outOfFolder'), band: 'out', run: () => move(f.id, null) })
  if (sub.length === 0) return null
  return { id: 'folder', label: s5('moveToFolder'), hint: s5('moveToFolderHint'), icon: 'folder', band: 'act', run: () => {}, submenu: sub.map(i => ({ ...i, testId: `model-history-menu-${i.id}` })) }
}

/** The entries of step `i`'s right-click menu, in the order the Design plan names them. One menu for
 *  the Steps tree and the timeline. Move to folder shows only with the folders' words and action. */
export function stepMenuItems(rows: readonly FeatureRow[], i: number, act: ModelActions, w: MenuWords, folders: readonly FolderRow[] = []): ContextMenuItem[] {
  const { t, wb, s5 } = w
  const f = rows[i]
  const items: ContextMenuItem[] = []
  if (act.editFeature !== undefined) items.push({ id: 'edit', label: t('chipEdit'), hint: t('chipEditHint'), band: 'act', run: () => act.editFeature?.(f.id) })
  // a sketch also offers Extrude on it (the ribbon's Extrude is the other way in)
  if (f.kind === 'sketch' && !f.suppressed && act.extrudeSketch !== undefined && s5 !== undefined) {
    items.push({ id: 'extrude', label: s5('stepExtrude'), hint: s5('stepExtrudeHint'), icon: 'extrude', band: 'act', run: () => act.extrudeSketch?.(f.id) })
  }
  if (act.moveMarker !== undefined) items.push({ id: 'roll', label: t('chipRollHere'), hint: t('chipRollHint'), band: 'act', run: () => act.moveMarker?.(markerAfterRow(rows, i)) })
  if (act.toggleSuppress !== undefined) {
    items.push(f.suppressed
      ? { id: 'switch', label: t('chipSwitchOn'), hint: t('chipSwitchOnHint'), band: 'act', run: () => act.toggleSuppress?.(f.id) }
      : { id: 'switch', label: t('chipSwitchOff'), hint: t('chipSwitchOffHint'), band: 'act', run: () => act.toggleSuppress?.(f.id) })
  }
  // feature tree rename (the owner 11-04): edit the name in the row
  if (act.renameStep !== undefined && s5 !== undefined) items.push({ id: 'rename', label: s5('renameStep'), hint: s5('renameStepHint'), band: 'act', run: () => stepRename.start(f.id) })
  // feature tree audit (11-04): a step can move up or down past its neighbour, as the old tree's
  // drag did; a move the history does not allow is dimmed with why (rule 11)
  if (act.moveStep !== undefined && act.moveStepCheck !== undefined && s5 !== undefined) {
    const move = (id: string, label: string, hint: string, icon: string, to: FeatureRow | undefined, side: 'before' | 'after') => {
      const block = to === undefined ? { kind: 'start' as const } : act.moveStepCheck?.(f.id, to.id, side) ?? null
      const reason = block === null ? undefined
        : block.kind === 'start' ? s5(side === 'before' ? 'stepMoveFirst' : 'stepMoveLast')
          : s5(block.kind === 'uses' ? 'stepMoveUses' : 'stepMoveUsedBy', { name: block.name })
      items.push({ id, label, hint, icon, band: 'move', reason, run: () => { if (to !== undefined && reason === undefined) act.moveStep?.(f.id, to.id, side) } })
    }
    move('move-up', s5('stepMoveUp'), s5('stepMoveUpHint'), 'arrow-up', rows[i - 1], 'before')
    move('move-down', s5('stepMoveDown'), s5('stepMoveDownHint'), 'arrow-down', rows[i + 1], 'after')
  }
  // option C (the owner 11-05, one list): the Sketches and Construction lists' own entries came with
  // their rows into Steps: Reattach face, Calibrate and Export
  if (f.reattach === true && act.reattachFace !== undefined) items.push({ id: 'reattach', label: wb('SolidsWorkbenchPage.reattachFace'), band: 'act', run: () => act.reattachFace?.(f.id) })
  if (f.calibrate === true && act.calibrate !== undefined) items.push({ id: 'calibrate', label: wb('TreeContextMenu.calibrate'), band: 'act', run: () => act.calibrate?.(f.id) })
  const folder = s5 === undefined ? null : moveToFolderItem(f, folders, act, s5)
  if (folder !== null) items.push(folder)
  if (f.exportable === true && act.exportModel !== undefined) items.push({ id: 'export', label: wb('TreeContextMenu.export'), band: 'act', run: () => act.exportModel?.() })
  if (act.deleteFeature !== undefined) items.push({ id: 'delete', label: t('chipDelete'), hint: t('chipDeleteHint'), band: 'remove', danger: true, run: () => { void deleteWithDependents(f, act, wb) } })
  return items.map(item => ({ ...item, testId: item.testId ?? `model-history-menu-${item.id}` }))
}

/** Design rethink step 1 (d): a chip's menu (the step menu without the folder entry). */
export function chipMenuItems(rows: readonly FeatureRow[], i: number, act: ModelActions, t: Text, wb: Text): ContextMenuItem[] {
  return stepMenuItems(rows, i, act, { t, wb })
}

/** A folder's menu, the same from its tree row and its timeline bracket: fold or open, Rename,
 *  Switch all off (on), Remove folder (its steps stay). */
export function folderMenuItems(run: HistoryRun, act: ModelActions, s5: Text, folded: boolean): ContextMenuItem[] {
  const folder = run.folder
  if (folder === null) return []
  const items: ContextMenuItem[] = [
    { id: 'fold', label: folded ? s5('unfoldFolder', { name: folder.name }) : s5('foldFolder', { name: folder.name }), band: 'view', run: () => historyFolds.toggle(folder.id) },
  ]
  if (act.renameFolder !== undefined) items.push({ id: 'rename', label: s5('renameFolder'), hint: s5('renameFolderHint'), band: 'act', run: () => { historyFolds.open(folder.id); folderRename.start(folder.id) } })
  if (act.toggleFolderSuppress !== undefined) {
    const off = folderSwitchedOff(run)
    items.push({ id: 'switch', label: off ? s5('folderSwitchOn') : s5('folderSwitchOff'), band: 'act', run: () => act.toggleFolderSuppress?.(folder.id) })
  }
  if (act.deleteFolder !== undefined) items.push({ id: 'remove', label: s5('removeFolder'), hint: s5('removeFolderHint'), band: 'remove', run: () => act.deleteFolder?.(folder.id) })
  return items.map(item => ({ ...item, testId: `model-folder-menu-${item.id}` }))
}

/** Delete, as the shipped tree asks it: the features that consume the row are named and go with it.
 *  The Sketches list's row menu and the history chips' right-click menu both ask this way. */
export async function deleteWithDependents(f: FeatureRow, act: ModelActions, wb: Text): Promise<void> {
  const dependents = act.dependentsOf?.(f.id) ?? []
  const many = dependents.length > 0
  const ok = await useCamStore.getState().requestConfirm({
    title: many ? wb('TreeContextMenu.deleteAndDependentFeatureS', { targetName: f.name, length: dependents.length }) : wb('TreeContextMenu.delete2', { targetName: f.name }),
    body: many ? `${wb('TreeContextMenu.theseFeaturesConsumeItAndWillBeRemovedToo')} ${dependents.join(', ')}` : '',
    confirmLabel: many ? wb('TreeContextMenu.deleteWithDependents') : wb('TreeContextMenu.delete3'),
    cancelLabel: wb('TreeContextMenu.cancel'),
    tone: 'danger',
  })
  if (ok) act.deleteFeature?.(f.id)
}

