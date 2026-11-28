// The standard editing keys for the New UI's project workspaces (Setup, Toolpath, Simulate, Design
// home, Control): Ctrl+S, Delete / Backspace, Ctrl+C / Ctrl+V / Ctrl+D, Ctrl+A and F. They ride the
// shell's one keydown listener (useWorkspaceKeys), so no listener is added. Before this the keys did
// nothing there (Ctrl+S even left the browser's own "Save page" dialog up), because the classic
// window took them in listeners the New UI does not mount.
//
// Rules, the same as the history keys (./undoKeys):
//  - a key typed into a text field is the field's own (Mod chords read document.activeElement, since
//    chord.editable also holds for any control inside a card that has a field);
//  - an open dialog owns its keys;
//  - the part editor and the 2D sketch own theirs (their runtimes handle Delete, Ctrl+C / V / D / A and
//    the tool letters; F in a sketch arms the Fillet tool), so these act only in the project
//    workspaces, except Ctrl+S (the project's) and F in the part editor's 3D view (fit);
//  - Ctrl+S is the one exception to the field rule: it never edits text, so it saves from anywhere.
import { dialogStack, type KeyChord, type ShortcutManager } from '../../commands'
import { useCamStore } from '../../store'
import { duplicatePart, removePart } from '../../store/slices/setup'
import { textFor } from '../../i18n'
import { sketchSessionStore } from '../../components/model3d/workbench/sketchSessionStore'
import { modelPort } from '../model/modelPort'
import { takeEscapeClose } from '../../components/ui/escapeClosers'
import { historyChord, isTextEntry } from './undoKeys'
import { drawingEditorPort, drawingOwnsHistoryKeys } from '../../components/model3d/drawing/drawingModePort'
import { workspaceIdFor, type WorkspaceId } from './workspaces'

type Clip = { kind: 'part'; id: string } | { kind: 'operation'; setupId: string; id: string }
let clip: Clip | null = null
/** Forget what Ctrl+C took (tests; also a project swap leaves ids that no longer exist, which paste ignores). */
export function resetStandardKeysClipboard(): void { clip = null }

const store = () => useCamStore.getState()
const PROJECT_WORKSPACES: readonly WorkspaceId[] = ['setup', 'toolpath', 'simulate']

/** What is selected now in the active project workspace: Setup's picked part, else Toolpath's and
 *  Simulate's active operation. */
function selection(ws: WorkspaceId): Clip | null {
  const s = store()
  if (ws === 'setup') {
    const id = s.viewer.selectedGeometryId
    const geo = id == null ? undefined : s.project.geometry.find(g => g.id === id)
    return geo !== undefined && geo.format !== 'model' ? { kind: 'part', id: geo.id } : null
  }
  const setup = s.project.setups.find(x => x.id === s.project.activeSetupId)
  const op = setup?.operations.find(o => o.id === s.project.activeOperationId)
  return setup !== undefined && op !== undefined ? { kind: 'operation', setupId: setup.id, id: op.id } : null
}

function duplicate(target: Clip): boolean {
  const s = store()
  if (target.kind === 'part') {
    const geo = s.project.geometry.find(g => g.id === target.id)
    if (geo === undefined || geo.format === 'model') return false
    void duplicatePart(geo)
    return true
  }
  const setup = s.project.setups.find(x => x.id === target.setupId)
  if (setup === undefined || !setup.operations.some(o => o.id === target.id)) return false
  s.duplicateOperation(target.setupId, target.id)
  return true
}

function remove(target: Clip): void {
  const s = store()
  if (target.kind === 'operation') { s.removeOperation(target.setupId, target.id); return }
  const geo = s.project.geometry.find(g => g.id === target.id)
  if (geo === undefined) return
  // the same question the Setup tree and the part's right-click menu ask before a part goes
  const t = textFor('ui2-setup.wo3294')
  void s.requestConfirm({ title: t('removeTitle', { name: geo.name }), body: t('removeBody'), confirmLabel: t('removeAction', { name: geo.name }), cancelLabel: t('cancel'), tone: 'danger' })
    .then(ok => { if (ok) removePart(geo) })
}

const idNow = (): WorkspaceId => workspaceIdFor(store().workspace, store().viewer.mode)

/** Ctrl+S, Ctrl+C / V / D, Ctrl+A: true when the chord was one of these and the workspace took it
 *  (the listener then keeps the browser's own action off). */
export function takeModKey(chord: KeyChord, focused: Element | null = typeof document === 'undefined' ? null : document.activeElement): boolean {
  if (!(chord.ctrlKey === true || chord.metaKey === true) || chord.altKey === true) return false
  if (dialogStack.size > 0 || store().activeModal !== null) return false
  const key = chord.key.toLowerCase()
  if (chord.shiftKey === true) return false
  if (key === 's') { void store().saveProjectToFile(); return true }
  if (key !== 'c' && key !== 'v' && key !== 'd' && key !== 'a') return false
  if (isTextEntry(focused)) return false
  const ws = idNow()
  if (ws === 'control') return key === 'a' // nothing to copy or duplicate there; keep the page from selecting itself
  if (!PROJECT_WORKSPACES.includes(ws)) return false
  if (key === 'a') return true // one selection at a time in these views: no select-all target, but never the page's own
  if (key === 'c') { const picked = selection(ws); if (picked === null) return false; clip = picked; return true }
  if (key === 'v') return clip !== null && duplicate(clip)
  const picked = selection(ws)
  return picked !== null && duplicate(picked)
}

/** Delete / Backspace on the selection, F to fit the view. Asked after the shortcut manager, so a
 *  view's open value box and any bound command have had the key first. */
export function takePlainKey(chord: KeyChord, focused: Element | null = typeof document === 'undefined' ? null : document.activeElement): boolean {
  if (chord.ctrlKey === true || chord.metaKey === true || chord.altKey === true || chord.shiftKey === true) return false
  if (chord.editable || isTextEntry(focused) || dialogStack.size > 0 || store().activeModal !== null) return false
  const ws = idNow()
  // the part editor's 3D view: F fits it (with a sketch open, F is the sketch's Fillet tool)
  if (ws === 'model') {
    if ((chord.key === 'f' || chord.key === 'F') && !sketchSessionStore.getState().active) {
      const fit = modelPort().actions.fitView
      if (fit !== undefined) { fit(); return true }
    }
    return false
  }
  if (!PROJECT_WORKSPACES.includes(ws)) return false
  if (chord.key === 'Delete' || chord.key === 'Backspace') {
    const picked = selection(ws)
    if (picked === null) return false
    remove(picked)
    return true
  }
  if (chord.key === 'f' || chord.key === 'F') {
    const view = Reflect.get(window, '__cncViewport') as { fitAll?: () => void } | undefined
    if (view?.fitAll === undefined) return false
    view.fitAll()
    return true
  }
  return false
}

/** Escape closes an open popover first, wherever focus is (before the selection clears or a command
 *  runs); an open dialog keeps its own Escape. */
export function takeEscapeKey(chord: KeyChord): boolean {
  if (chord.key !== 'Escape' || chord.ctrlKey === true || chord.metaKey === true || chord.altKey === true || chord.shiftKey === true) return false
  if (dialogStack.size > 0) return false
  const focused = typeof document === 'undefined' ? null : document.activeElement
  if (idNow() !== 'control' && (isTextEntry(focused) || focused?.tagName === 'SELECT')) {
    (focused as HTMLElement).blur()
    return true
  }
  return takeEscapeClose()
}

/** Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z while a drawing is open: the drawing's own Undo/Redo, the same
 *  session calls the ribbon's Undo and Redo make (ui2/model-modes drawingCommand), never the part's.
 *  A key typed into a field (a title block box) stays the field's; an open dialog keeps its keys. The
 *  chord is taken even with nothing to undo, so it never falls through to the part. */
export function takeDrawingHistoryKey(chord: KeyChord, focused: Element | null = typeof document === 'undefined' ? null : document.activeElement): boolean {
  const step = historyChord({ key: chord.key, ctrlKey: chord.ctrlKey === true, metaKey: chord.metaKey === true, shiftKey: chord.shiftKey === true, altKey: chord.altKey === true })
  if (step === null || !drawingOwnsHistoryKeys()) return false
  if (isTextEntry(focused) || dialogStack.size > 0) return false
  const editor = drawingEditorPort.get()
  if (editor === null) return false
  if (step === 'undo') { if (editor.canUndo) editor.undo() } else if (editor.canRedo) editor.redo()
  return true
}

/** The manager the shell's listener drives, with the standard keys: Mod chords first (like the
 *  history keys), the plain keys after the shell's own commands. */
export function withStandardKeys<M extends ShortcutManager>(manager: M): M {
  return { ...manager, handle: (chord: KeyChord) => takeEscapeKey(chord) || takeDrawingHistoryKey(chord) || takeModKey(chord) || manager.handle(chord) || takePlainKey(chord) }
}
