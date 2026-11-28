// M3 B1: part folders from the right-click menu, so they can be found: New folder on the Parts
// caption, New subfolder / Rename / Remove on a folder, and "Move to folder ▸" on a part. A new
// folder opens straight into rename. Also the rows' other entries the classic row menu had (Rename,
// Mark as workholding, Edit in sketch on a part; Rename on a setup), so a right-click reaches them.
// Every entry runs the store action the classic tree ran.
import { useCamStore } from '../../store'
import { markWorkholding, removeFolderCascade } from '../../store/slices/setup'
import { textFor } from '../../i18n'
import type { MessageKey } from '../../notices/types'
import type { ImportedGeometry } from '../../types'
import type { ObjectCommandContext, ObjectCommandSpec } from '../registry/types'
import { browserFrame } from '../browser/frameState'
import { activeBedOf } from '../../lib/project/bedMachines'
import { partGeometry } from '../context-menu/targets'
import { renaming } from './rename'

const store = () => useCamStore.getState()
const b1 = (key: string): MessageKey => `ui2-setup-tree.m3b1:${key}` as MessageKey
const wo = (key: string): MessageKey => `ui2-setup.wo3294:${key}` as MessageKey
const word = (key: string): string => textFor('ui2-setup.wo3294')(key as 'menuRename')
const b1Word = (key: string): string => textFor('ui2-setup-tree.m3b1')(key as 'moveToFolder')

const folderIdOf = (ctx: ObjectCommandContext): string | null => ctx.target.kind === 'part-folder' ? ctx.target.folderId : null
const geometryOf = (ctx: ObjectCommandContext): ImportedGeometry | undefined =>
  ctx.target.kind === 'part' ? partGeometry(store().project, ctx.target) : undefined

/** Reveal an editor in the active bed's nested Parts section. Keep the unscoped
 *  keys for the standalone Parts view as well. */
export function revealPartTreeRow(key?: string): void {
  const bedId = activeBedOf(store().project).id
  browserFrame.open(`${bedId}/bed:${bedId}`)
  browserFrame.open('section:parts')
  browserFrame.open(`section:parts:${bedId}`)
  if (key) {
    browserFrame.open(key)
    browserFrame.open(`${bedId}/${key}`)
  }
}

/** Open the Parts list and every folder down to `folderId`, so the row asked for is drawn. */
function revealFolder(folderId: string | null | undefined): void {
  revealPartTreeRow()
  const folders = store().project.geometryFolders ?? []
  const seen = new Set<string>()
  for (let id = folderId ?? null; id !== null && !seen.has(id);) {
    seen.add(id)
    revealPartTreeRow(`folder:${id}`)
    id = folders.find(f => f.id === id)?.parentId ?? null
  }
}

/** A new folder (in `parentId`, else at the top) whose name is open to type over; its id. */
export function newFolder(parentId: string | null = null): string {
  const id = store().addGeometryFolder(word('newFolderName'), parentId)
  revealFolder(parentId)
  renaming.start(`folder:${id}`)
  return id
}

/** A folder's name with the folders above it ("Plates / 2D"), so two "2D" folders tell apart. */
function folderPath(folderId: string): string {
  const folders = store().project.geometryFolders ?? []
  const names: string[] = []
  const seen = new Set<string>()
  for (let id: string | null = folderId; id !== null && !seen.has(id);) {
    seen.add(id)
    const f = folders.find(x => x.id === id)
    if (f === undefined) break
    names.unshift(f.name)
    id = f.parentId ?? null
  }
  return names.join(' / ')
}

async function removeFolder(folderId: string): Promise<void> {
  const s = store()
  const folder = s.project.geometryFolders?.find(f => f.id === folderId)
  if (folder === undefined) return
  const inside = new Set([folderId])
  for (let grew = true; grew;) {
    grew = false
    for (const f of s.project.geometryFolders ?? []) if (f.parentId != null && inside.has(f.parentId) && !inside.has(f.id)) { inside.add(f.id); grew = true }
  }
  // removing a folder removes the parts in it, so a folder that holds parts asks first (as Remove part does)
  if (s.project.geometry.some(g => g.folderId != null && inside.has(g.folderId))) {
    const t = textFor('ui2-setup.wo3294')
    const ok = await s.requestConfirm({ title: t('removeTitle', { name: folder.name }), body: t('removeBody'), confirmLabel: t('removeAction', { name: folder.name }), cancelLabel: t('cancel'), tone: 'danger' })
    if (!ok) return
  }
  removeFolderCascade(folderId)
}

export const FOLDER_OBJECT_COMMANDS: readonly ObjectCommandSpec[] = [
  // ---- the Parts caption
  { id: 'parts.newFolder', labelKey: wo('menuNewFolder'), icon: 'folder', appliesTo: ['parts-section'], workspace: 'setup', section: 'act', order: 10, run: () => { newFolder(null) } },

  // ---- a folder
  {
    id: 'folder.newSubfolder', labelKey: b1('newSubfolder'), icon: 'folder', appliesTo: ['part-folder'], workspace: 'setup', section: 'act', order: 10,
    run: ctx => { const id = folderIdOf(ctx); if (id) newFolder(id) },
  },
  {
    id: 'folder.rename', labelKey: wo('menuRename'), appliesTo: ['part-folder'], workspace: 'setup', section: 'act', order: 20,
    run: ctx => { const id = folderIdOf(ctx); if (!id) return; revealFolder(store().project.geometryFolders?.find(f => f.id === id)?.parentId); renaming.start(`folder:${id}`) },
  },
  {
    id: 'folder.remove', labelKey: wo('menuRemove'), icon: 'close', appliesTo: ['part-folder'], workspace: 'setup', section: 'remove', order: 10, danger: true,
    run: async ctx => { const id = folderIdOf(ctx); if (id) await removeFolder(id) },
  },

  // ---- a part
  {
    id: 'part.rename', labelKey: wo('menuRename'), icon: 'text', appliesTo: ['part'], workspace: 'setup', section: 'act', order: 25,
    present: ctx => geometryOf(ctx) !== undefined,
    run: ctx => { const g = geometryOf(ctx); if (!g) return; revealFolder(g.folderId); renaming.start(`part:${g.id}`) },
  },
  {
    id: 'part.moveToFolder', labelKey: b1('moveToFolder'), icon: 'folder', appliesTo: ['part'], workspace: 'setup', section: 'act', order: 45,
    present: ctx => geometryOf(ctx) !== undefined,
    submenu: ctx => {
      const g = geometryOf(ctx)
      if (g === undefined) return []
      const s = store()
      const here = g.folderId ?? null
      const folders = (s.project.geometryFolders ?? [])
        .filter(f => f.id !== here)
        .map(f => ({ id: f.id, label: folderPath(f.id), run: () => { store().setGeometryFolderId(g.id, f.id); revealFolder(f.id) } }))
        .sort((a, b) => a.label.localeCompare(b.label))
      return [
        ...folders,
        ...(here === null ? [] : [{ id: 'out', label: b1Word('outOfFolder'), run: () => store().setGeometryFolderId(g.id, null) }]),
        {
          // a new folder next to the one it is in (the top when it is in none), the part moved in
          id: 'new', label: b1Word('newFolderEllipsis'),
          run: () => {
            const parent = here === null ? null : s.project.geometryFolders?.find(f => f.id === here)?.parentId ?? null
            const id = newFolder(parent)
            store().setGeometryFolderId(g.id, id)
            revealFolder(id)
          },
        },
      ]
    },
    run: () => {},
  },
  {
    id: 'part.markWorkholding', labelKey: wo('menuMarkWorkholding'), icon: 'mark-workholding', appliesTo: ['part'], workspace: 'setup', section: 'more', order: 30,
    present: ctx => { const g = geometryOf(ctx); return g !== undefined && g.workholding !== true && g.format !== 'model' },
    run: ctx => { const g = geometryOf(ctx); if (g) markWorkholding(g.id, true) },
  },

  // ---- the project (its document tab): Rename, as a double-click on the tab does
  {
    id: 'project.rename', labelKey: wo('menuRename'), appliesTo: ['project'], section: 'act', order: 25,
    run: () => { renaming.start('project') },
  },

  // ---- a setup
  {
    id: 'setupRow.rename', labelKey: wo('menuRename'), appliesTo: ['setup'], workspace: 'setup', section: 'act', order: 25,
    run: ctx => { if (ctx.target.kind === 'setup') renaming.start(`setup:${ctx.target.setupId}`) },
  },
]
