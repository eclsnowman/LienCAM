// WO-3296: the Operations section of the Toolpath Browser. Setups, their folders, operations and
// machine actions in run order, with the row actions the shipped design tree has: reorder,
// suppress, duplicate, rename, delete, enable or suppress a folder, and Export one toolpath.
// M3 B7: the setups sit under their bed, as the plan tree has it (Project > Beds > Setups > Operations).
import { Fragment, useMemo, useRef, useState } from 'react'
import { textFor, useText } from '../../i18n'
import { BrowserRow, Button, OwnTree, TextField } from '../../components/kit'
import { collectOperationFolderTreeIds } from '../../lib/tree/operationFolders'
import { exportOperationToolpath } from '../../components/panels/exportOperationToolpath'
import { machineActionsOf, setupListOrder, useCamStore } from '../../store'
import { READY, type Availability } from '../../commands'
import type { MessageKey } from '../../notices/types'
import type { MachineAction, Operation, OperationFolder, Setup } from '../../types'
import type { Bed } from '../../types/beds'
import { bedsOf, machineOfBed, setupsOfBed } from '../../lib/project/beds'
import { formatDurationHMS } from '../../lib/format'
import { units } from '../../lib/units'
import { browserFrame, isOpen, matchesQuery, useBrowserFrame } from '../browser/frameState'
import { selectOperation } from './actions'
import { usePanelRailItems, type PanelRailItem } from '../shell/cards'
import { usePlayRow, usePlaySetupMeta } from './play'
import { objectKeyOf, useRenameRequest, useRowMenu } from '../context-menu'
import { GRID_2D, GRID_3D } from './opTypes'
import { SetupStockRow } from '../setup/SetupStockRow'
import { partChanged } from './partChanged'
import { isPartialResult, rowTone } from './resultState'
import { RolledMark, worstTone } from '../browser/RolledMark'
import { useStockMissNote } from './stockMissNote'
import { OperationRowMenu } from './OperationRowMenu'
import { clearOperationSelection, selectOperationRange, useOperationSelection } from './operationSelection'
// eslint-disable-next-line liencam-ui/no-engine-import -- beta release lint (P4-7 dry run 11-26); tracked for a view-model hook after beta
import { partGridCutTimeMs } from '../../lib/cam/operationSuppression'

const NS = 'ui2-toolpath-post.wo3296'
/** The deepest folder level the empty-setup hint indents to (toolpath.css has a rule per level). */
const EMPTY_ROW_DEPTHS = 8


/** Generate from the row menu: not for a suppressed operation, not while it is computing. */
function generateAvailability(op: Operation): Availability {
  if (!op.enabled) return { ready: false, reason: `${NS}:reasonSuppressedOp` as MessageKey }
  if (op.status === 'computing') return { ready: false, reason: `${NS}:reasonComputing` as MessageKey }
  return READY
}

const TYPE_ICON: ReadonlyMap<string, string> = new Map([...GRID_2D, ...GRID_3D].map(g => [g.type, g.icon]))

/** The row's tool, as the M1 picture shows it: number and diameter ("T3 Ø6"). */
function useToolMeta(op: Operation): string | undefined {
  const tool = useCamStore(s => s.toolLibrary.find(t => t.id === op.toolId))
  if (!tool) return undefined
  const dia = `Ø${units.format('length', tool.diameter, { withUnit: false, trim: true })}`
  return tool.toolNumber === undefined ? dia : `T${tool.toolNumber} ${dia}`
}

/** A setup's or folder's count of operations and, when they are timed, their cut time. */
function countMeta(t: ReturnType<typeof useText>, ops: readonly Operation[]): string {
  if (ops.some(o => o.enabled && o.estimatedCutTimeMsError)) {
    return t('opsCountTime', { count: ops.length, time: textFor('app-shell-settings-menus')('DesignTree.unavailable') })
  }
  const timed = ops.filter(o => o.enabled && typeof o.estimatedCutTimeMs === 'number')
  const project = useCamStore.getState().project
  const ms = timed.reduce((sum, o) => {
    const setup = project.setups.find(s => s.operations.some(candidate => candidate.id === o.id))
    return sum + (setup ? partGridCutTimeMs(o, { project, setup }) ?? o.estimatedCutTimeMs ?? 0 : o.estimatedCutTimeMs ?? 0)
  }, 0)
  return timed.length > 0 ? t('opsCountTime', { count: ops.length, time: formatDurationHMS(ms) }) : t('opsCount', { count: ops.length })
}

/** The hover/focus row actions are icon buttons (spec: the name keeps the row): a circle-slash for
 *  suppress or enable, and the More menu for everything else. */
type RowIconProps = { onPress(anchor: HTMLElement): void; testId: string } & (
  | { id: 'suppress'; on: boolean }
  | { id: 'more' | 'add' | 'folder'; label: string }
)
function RowIcon(p: RowIconProps) {
  const t = useText(NS)
  const anchor = useRef<HTMLSpanElement>(null)
  const tip = p.id === 'suppress' ? (p.on ? t('suppress') : t('enable')) : p.label
  return (
    <span ref={anchor} className="ui2-row-icon" data-glyph={p.id} data-off={p.id === 'suppress' && !p.on ? 'true' : undefined}>
      <Button kind="momentary" form="icon" label={tip} icon={p.id === 'suppress' ? 'ban' : undefined} onPress={() => { if (anchor.current) p.onPress(anchor.current) }} testId={p.testId} />
    </span>
  )
}

function folderOps(setup: Setup, folderId: string | null): Operation[] {
  return setup.operations.filter(op => (op.folderId ?? null) === folderId)
}

function OperationRow({ setup, op, depth }: { setup: Setup; op: Operation; depth: number }) {
  const t = useText(NS)
  const selected = useCamStore(s => s.project.activeOperationId === op.id)
  const selection = useOperationSelection(s => s.projectId === useCamStore.getState().project.id ? s : null)
  const [menu, setMenu] = useState<HTMLElement | null>(null)
  const [draft, setDraft] = useState<string | null>(null)
  const store = useCamStore.getState
  const index = setup.operations.findIndex(o => o.id === op.id)
  const meta = useToolMeta(op)
  // W5: the part this operation cuts was edited; a line under the row says so and regenerates it
  const changed = partChanged(op)
  // WO-3372: a generated operation whose cuts never touch the stock says so under its row
  const stockMiss = useStockMissNote(setup.id, op)
  // M3 B7: in Play the row shows its cut time and how far the playhead is through it
  const played = usePlayRow(op)
  const frame = useBrowserFrame()
  // M3 B3: the operation's right-click menu (the same entries in the tree and the view); its
  // Rename… opens this row's name field
  const target = useMemo(() => ({ kind: 'operation' as const, setupId: setup.id, operationId: op.id }), [setup.id, op.id])
  // P11-8: the row (a tree item) says it has a menu, not its wrapper
  const { 'aria-haspopup': _menuPopup, ...rowMenu } = useRowMenu(target)
  useRenameRequest(objectKeyOf(target), () => setDraft(op.name))
  const act = (fn: () => void) => () => { setMenu(null); fn() }
  const exportAs = (format: 'svg' | 'dxf') => act(() => {
    void exportOperationToolpath(setup.id, op.id, format).catch((error: unknown) => {
      store().addConsoleEvent({ source: 'app', severity: 'error', message: String(error) })
    })
  })
  // the shared Browser search narrows the list to the operations whose name holds it
  if (!matchesQuery(frame.query, op.name)) return null
  if (draft !== null) {
    const commit = () => { store().updateOperation(setup.id, op.id, { name: draft.trim() === '' ? op.name : draft.trim() }); setDraft(null) }
    return (
      <div className="ui2-op-rename" data-testid={`ui2-op-rename-${op.id}`}>
        <TextField ariaLabel={t('renameField')} value={draft} onChange={setDraft} testId={`ui2-op-name-${op.id}`} />
        <Button kind="momentary" form="small" emphasis="primary" label={t('rename')} onPress={commit} testId={`ui2-op-rename-ok-${op.id}`} />
      </div>
    )
  }
  const row = (id: string, label: string, run: () => void) => (
    <Button
      key={id}
      kind="momentary"
      form="text"
      label={label}
      onPress={act(run)}
      testId={`ui2-op-${id}-${op.id}`}
    />
  )
  // Owner 11-18 (no text under a row): a row is one line. A problem is the warn dot; hovering names it
  // in one short line; selecting the row opens the card, where the reason and Generate are.
  return (
    <div {...rowMenu} onClickCapture={e => {
      if ((e.ctrlKey || e.metaKey || e.shiftKey) && !(e.target as HTMLElement).closest('.ui2-row-icon')) {
        e.stopPropagation()
        const own = new Set(setup.operations.map(operation => operation.id))
        const rows = e.currentTarget.closest('[data-testid="ui2-operations"]')
          ?.querySelectorAll<HTMLElement>('[data-testid^="ui2-op-line-"]')
        const order = rows === undefined ? undefined : Array.from(rows, row => row.dataset.testid!.slice('ui2-op-line-'.length))
          .filter(id => own.has(id))
        selectOperationRange(setup.id, op.id, e.shiftKey, order)
      }
    }} data-tooltip={op.errorMessage || op.estimatedCutTimeMsError || (stockMiss !== null ? textFor('toolpath-stock-miss.wo3372')('rowTip') : undefined) || (changed ? t('partChanged') : undefined) || undefined} data-testid={`ui2-op-line-${op.id}`}>
    <BrowserRow
      depth={depth}
      name={op.name}
      icon={TYPE_ICON.get(op.type)}
      meta={op.status === 'computing'
        ? (typeof op.progress === 'number' ? t('rowComputing', { pct: Math.round(op.progress * 100) }) : t('rowComputingWait'))
        : played?.meta ?? meta}
      status={isPartialResult(op) || stockMiss !== null || changed ? 'warn' : played ? (played.done ? 'ok' : undefined) : rowTone(op)}
      muted={!op.enabled}
      selected={selection?.ids.length ? selection.setupId === setup.id && selection.ids.includes(op.id) : selected}
      onSelect={() => { clearOperationSelection(); selectOperation(setup.id, op.id) }}
      testId={`ui2-op-${op.id}`}
      hasMenu
      actions={(
        <>
          {/* W2d (WO-3386, spec 6.7 no links or extra words in a row): the reason an operation is not
              ready is on its card (select the row), not a "Why?" button in the tree */}
          <RowIcon
            id="suppress" on={op.enabled}
            onPress={() => store().updateOperation(setup.id, op.id, { enabled: !op.enabled })}
            testId={`ui2-op-suppress-${op.id}`}
          />
          <RowIcon id="more" label={t('more')} onPress={anchor => setMenu(menu ? null : anchor)} testId={`ui2-op-menu-${op.id}`} />
          {menu && (
            <OperationRowMenu anchor={menu} label={t('more')} onClose={() => setMenu(null)} testId={`ui2-op-menu-list-${op.id}`}>
              <Button
                kind="momentary" form="text" label={t('generate')}
                availability={generateAvailability(op)}
                onPress={act(() => { void store().computeOperationToolpath(setup.id, op.id) })}
                testId={`ui2-op-generate-${op.id}`}
              />
              {row('edit', t('edit'), () => store().openEditOperation(setup.id, op.id))}
              {(setup.operationFolders ?? []).filter(f => f.id !== op.folderId).map(f => (
                row(`toFolder-${f.id}`, t('moveToFolder', { name: f.name }), () => store().setOperationFolderId(setup.id, op.id, f.id))
              ))}
              {op.folderId != null && row('outOfFolder', t('outOfFolder'), () => store().setOperationFolderId(setup.id, op.id, null))}
              {index > 0 && row('moveUp', t('moveUp'), () => store().reorderOperations(setup.id, index, index - 1))}
              {index < setup.operations.length - 1 && row('moveDown', t('moveDown'), () => store().reorderOperations(setup.id, index, index + 1))}
              {row('duplicate', t('duplicate'), () => store().duplicateOperation(setup.id, op.id))}
              {row('rename', t('rename'), () => setDraft(op.name))}
              {row('exportSvg', t('exportSvg'), exportAs('svg'))}
              {row('exportDxf', t('exportDxf'), exportAs('dxf'))}
              {row('remove', t('remove'), () => store().removeOperation(setup.id, op.id))}
            </OperationRowMenu>
          )}
        </>
      )}
    />
    </div>
  )
}

function FolderBlock({ setup, folder, depth }: { setup: Setup; folder: OperationFolder; depth: number }) {
  const t = useText(NS)
  const frame = useBrowserFrame()
  const rowId = `ops-folder-${folder.id}`
  const open = isOpen(frame, rowId) || frame.query.trim() !== ''
  const [menu, setMenu] = useState<HTMLElement | null>(null)
  const [draft, setDraft] = useState<string | null>(null)
  const selected = useCamStore(s => s.viewer.selectedFolderKind === 'operation' && s.viewer.selectedFolderSetupId === setup.id && s.viewer.selectedFolderId === folder.id)
  const store = useCamStore.getState
  const subfolders = (setup.operationFolders ?? []).filter(f => (f.parentId ?? null) === folder.id)
  const ops = folderOps(setup, folder.id)
  // the store acts on the whole subtree, so the choice counts the whole subtree
  const treeIds = collectOperationFolderTreeIds(setup.operationFolders ?? [], folder.id)
  const subtreeOps = setup.operations.filter(o => o.folderId != null && treeIds.has(o.folderId))
  const allOn = subtreeOps.length > 0 && subtreeOps.every(o => o.enabled)
  if (frame.query.trim() !== '' && !matchesQuery(frame.query, folder.name) && !subtreeOps.some(o => matchesQuery(frame.query, o.name))) return null
  if (draft !== null) {
    const commit = () => { store().renameOperationFolder(setup.id, folder.id, draft.trim() === '' ? folder.name : draft.trim()); setDraft(null) }
    return (
      <div className="ui2-op-rename" data-testid={`ui2-folder-rename-field-${folder.id}`}>
        <TextField ariaLabel={t('renameField')} value={draft} onChange={setDraft} testId={`ui2-folder-name-${folder.id}`} />
        <Button kind="momentary" form="small" emphasis="primary" label={t('rename')} onPress={commit} testId={`ui2-folder-rename-ok-${folder.id}`} />
      </div>
    )
  }
  return (
    <>
      <BrowserRow
        depth={depth}
        name={folder.name}
        after={open ? undefined : <RolledMark tone={worstTone(subtreeOps.map(rowTone))} testId={`ui2-folder-rolled-${folder.id}`} />}
        muted={!allOn}
        selected={selected}
        onSelect={() => store().setSelectedFolder(folder.id, 'operation', setup.id)}
        meta={countMeta(t, subtreeOps)}
        expanded={open}
        onToggle={() => browserFrame.toggle(rowId)}
        toggleLabel={open ? t('collapse') : t('expand')}
        testId={`ui2-folder-${folder.id}`}
        actions={(
          <>
            <RowIcon
              id="suppress" on={allOn}
              onPress={() => store().setOperationFolderEnabled(setup.id, folder.id, !allOn)}
              testId={`ui2-folder-toggle-${folder.id}`}
            />
            <RowIcon id="more" label={t('more')} onPress={anchor => setMenu(menu ? null : anchor)} testId={`ui2-folder-menu-${folder.id}`} />
            {menu && (
              <OperationRowMenu anchor={menu} label={t('more')} onClose={() => setMenu(null)} testId={`ui2-folder-menu-list-${folder.id}`}>
                <Button
                  kind="momentary" form="text" label={t('rename')}
                  onPress={() => { setMenu(null); setDraft(folder.name) }}
                  testId={`ui2-folder-rename-${folder.id}`}
                />
                <Button
                  kind="momentary" form="text"
                  label={t('deleteKeepingOperations')}
                  onPress={() => { setMenu(null); store().removeOperationFolder(setup.id, folder.id) }}
                  testId={`ui2-folder-delete-${folder.id}`}
                />
              </OperationRowMenu>
            )}
          </>
        )}
      />
      {open && subfolders.map(f => <FolderBlock key={f.id} setup={setup} folder={f} depth={depth + 1} />)}
      {open && ops.map(op => (
        <Fragment key={op.id}>
          <OperationRow setup={setup} op={op} depth={depth + 1} />
          <ActionsAfter setup={setup} afterOpId={op.id} depth={depth + 1} />
        </Fragment>
      ))}
    </>
  )
}

/** A machine action row (Operator stop, Run macro): selects like an operation row, suppress,
 *  remove, rename and move in the run order, as in the design tree. */
function ActionRow({ setup, action, depth }: { setup: Setup; action: MachineAction; depth: number }) {
  const t = useText(NS)
  const selected = useCamStore(s => s.project.activeOperationId === action.id)
  const [menu, setMenu] = useState<HTMLElement | null>(null)
  const [draft, setDraft] = useState<string | null>(null)
  const store = useCamStore.getState
  const act = (fn: () => void) => () => { setMenu(null); fn() }
  const list = setupListOrder(setup.operations, machineActionsOf(setup))
  const at = list.findIndex(item => item.id === action.id)
  const frame = useBrowserFrame()
  if (!matchesQuery(frame.query, action.name)) return null
  if (draft !== null) {
    const commit = () => { store().updateMachineAction(setup.id, action.id, { name: draft.trim() === '' ? action.name : draft.trim() }); setDraft(null) }
    return (
      <div className="ui2-op-rename" data-testid={`ui2-action-rename-field-${action.id}`}>
        <TextField ariaLabel={t('renameField')} value={draft} onChange={setDraft} testId={`ui2-action-name-${action.id}`} />
        <Button kind="momentary" form="small" emphasis="primary" label={t('rename')} onPress={commit} testId={`ui2-action-rename-ok-${action.id}`} />
      </div>
    )
  }
  const item = (id: string, label: string, run: () => void) => (
    <Button key={id} kind="momentary" form="text" label={label} onPress={act(run)} testId={`ui2-action-${id}-${action.id}`} />
  )
  return (
    <BrowserRow
      depth={depth}
      name={action.name}
      icon={action.kind === 'run_macro' ? 'macro' : 'op-stop'}
      muted={!action.enabled}
      selected={selected}
      onSelect={() => selectOperation(setup.id, action.id)}
      testId={`ui2-action-${action.id}`}
      actions={(
        <>
          <RowIcon
            id="suppress" on={action.enabled}
            onPress={() => store().updateMachineAction(setup.id, action.id, { enabled: !action.enabled })}
            testId={`ui2-action-suppress-${action.id}`}
          />
          <RowIcon id="more" label={t('more')} onPress={anchor => setMenu(menu ? null : anchor)} testId={`ui2-action-menu-${action.id}`} />
          {menu && (
            <OperationRowMenu anchor={menu} label={t('more')} onClose={() => setMenu(null)} testId={`ui2-action-menu-list-${action.id}`}>
              {item('rename', t('rename'), () => setDraft(action.name))}
              {at > 0 && item('moveUp', t('moveUp'), () => store().moveSetupListItem(setup.id, action.id, list[at - 1].id))}
              {at >= 0 && at < list.length - 1 && item('moveDown', t('moveDown'), () => store().moveSetupListItem(setup.id, action.id, list[at + 2]?.id ?? null))}
              {item('remove', t('remove'), () => store().removeMachineAction(setup.id, action.id))}
            </OperationRowMenu>
          )}
        </>
      )}
    />
  )
}

/** The machine actions that run right after `afterOpId` (null: before the first operation). Each
 *  shows directly under its anchor row, wherever that row is (loose or inside a folder), as the
 *  design tree does; setupListOrder gives the run order they follow. */
function ActionsAfter({ setup, afterOpId, depth }: { setup: Setup; afterOpId: string | null; depth: number }) {
  const actions = machineActionsOf(setup).filter(a => a.afterOpId === afterOpId)
  return <>{actions.map(a => <ActionRow key={a.id} setup={setup} action={a} depth={depth} />)}</>
}

function SetupBlock({ setup, depth }: { setup: Setup; depth: number }) {
  const t = useText(NS)
  const selected = useCamStore(s => s.project.activeSetupId === setup.id && s.project.activeOperationId === null)
  const frame = useBrowserFrame()
  const rowId = `ops-setup-${setup.id}`
  const open = isOpen(frame, rowId) || frame.query.trim() !== ''
  const playMeta = usePlaySetupMeta(setup.operations)
  const roots = (setup.operationFolders ?? []).filter(f => !f.parentId)
  const rootOps = folderOps(setup, null)
  const opIds = new Set(setup.operations.map(o => o.id))
  // an action whose anchor operation is gone runs last (setupListOrder), so it shows last
  const orphans = machineActionsOf(setup).filter(a => a.afterOpId !== null && !opIds.has(a.afterOpId))
  const empty = setup.operations.length === 0 && machineActionsOf(setup).length === 0 && (setup.operationFolders ?? []).length === 0
  const { 'aria-haspopup': _menuPopup, ...rowMenu } = useRowMenu({ kind: 'setup', setupId: setup.id })
  return (
    <>
      <div {...rowMenu}>
      <BrowserRow
        depth={depth}
        name={setup.name}
        after={open ? undefined : <RolledMark tone={worstTone(setup.operations.map(rowTone))} testId={`ui2-setup-rolled-${setup.id}`} />}
        icon="setup-new"
        meta={playMeta ?? countMeta(t, setup.operations)}
        selected={selected}
        onSelect={() => {
          const s = useCamStore.getState()
          s.setSelectedStock(null)
          s.setActiveSetup(setup.id)
          s.setSelectedGeometry(null)
        }}
        expanded={open}
        onToggle={() => browserFrame.toggle(rowId)}
        toggleLabel={open ? t('collapse') : t('expand')}
        testId={`ui2-setup-${setup.id}`}
        hasMenu
        actions={(
          <>
          <RowIcon
            id="add" label={t('newOperation')}
            onPress={() => { useCamStore.getState().setActiveSetup(setup.id); useCamStore.getState().openModal('new-operation') }}
            testId={`ui2-setup-newOperation-${setup.id}`}
          />
          <RowIcon
            id="folder" label={t('newFolder')}
            onPress={() => { useCamStore.getState().addOperationFolder(setup.id, t('folderDefaultName', { n: (setup.operationFolders?.length ?? 0) + 1 })) }}
            testId={`ui2-setup-newFolder-${setup.id}`}
          />
          </>
        )}
      />
      </div>
      {!open ? null : <SetupRows setup={setup} depth={depth + 1} empty={empty} orphans={orphans} roots={roots} rootOps={rootOps} />}
    </>
  )
}

function SetupRows({ setup, depth, empty, orphans, roots, rootOps }: {
  setup: Setup; depth: number; empty: boolean; orphans: readonly MachineAction[]; roots: readonly OperationFolder[]; rootOps: readonly Operation[]
}) {
  const t = useText(NS)
  return (
    <>
      {/* the hint indents with the rows it stands in for (its depth as a data attribute, toolpath.css) */}
      {/* M3 B1: the parts this setup's stock holds */}
      <SetupStockRow setup={setup} depth={depth} />
      {empty && <p className="ui2-empty ui2-empty-row" data-depth={Math.min(depth, EMPTY_ROW_DEPTHS)} data-testid={`ui2-setup-empty-${setup.id}`}>{t('operationsEmpty')}</p>}
      <ActionsAfter setup={setup} afterOpId={null} depth={depth} />
      {roots.map(f => <FolderBlock key={f.id} setup={setup} folder={f} depth={depth} />)}
      {rootOps.map(op => (
        <Fragment key={op.id}>
          <OperationRow setup={setup} op={op} depth={depth} />
          <ActionsAfter setup={setup} afterOpId={op.id} depth={depth} />
        </Fragment>
      ))}
      {orphans.map(a => <ActionRow key={a.id} setup={setup} action={a} depth={depth} />)}
    </>
  )
}

/** M3 B7: the folded Browser's rail (B4), as M1 draws it at 1024 x 600: each setup, and the
 *  active setup's operations in run order with the selected one marked. */
function useOperationRail(setups: readonly Setup[]): void {
  const activeSetupId = useCamStore(s => s.project.activeSetupId)
  const activeOpId = useCamStore(s => s.project.activeOperationId)
  // the rail changes only when what it draws changes: a compute's progress writes a new setups
  // array many times a second, and a new rail on each write re-rendered the whole panel slot
  // (Maximum update depth while 3D operations computed on the knob sample)
  const signature = JSON.stringify(setups.flatMap(setup => [
    ['setup', setup.id, setup.name],
    ...(setup.id === activeSetupId ? setup.operations.map(op => [setup.id, op.id, op.name, op.type]) : []),
  ]))
  const items = useMemo<readonly PanelRailItem[]>(() => (JSON.parse(signature) as string[][]).map(([a, b, name, type]) => (a === 'setup'
    ? { id: `setup-${b}`, icon: 'setup-new', label: name, onSelect: () => useCamStore.getState().setActiveSetup(b) }
    : { id: b, icon: TYPE_ICON.get(type as Operation['type']) ?? 'generate', label: name, active: b === activeOpId, onSelect: () => selectOperation(a, b) })),
  [signature, activeOpId])
  usePanelRailItems(items)
}

/** M3 B7: a bed and the setups that run on it, in run order (bedsOf: a project with no beds reads
 *  as one bed holding every setup). */
function BedBlock({ bed }: { bed: Bed }) {
  const t = useText(NS)
  const tree = useText('ui2-setup-tree.m3b1')
  const frame = useBrowserFrame()
  const project = useCamStore(s => s.project)
  const setups = setupsOfBed(project, bed)
  const rowId = `ops-bed-${bed.id}`
  const open = isOpen(frame, rowId) || frame.query.trim() !== ''
  return (
    <>
      <BrowserRow
        depth={0}
        name={tree('bedName', { name: bed.name, machine: machineOfBed(project, bed).name })}
        icon="bed"
        meta={countMeta(t, setups.flatMap(s => s.operations))}
        expanded={open}
        onToggle={() => browserFrame.toggle(rowId)}
        toggleLabel={open ? t('collapse') : t('expand')}
        testId={`ui2-bed-${bed.id}`}
      />
      {open && setups.map(setup => <SetupBlock key={setup.id} setup={setup} depth={1} />)}
    </>
  )
}

export function OperationsSection() {
  const t = useText(NS)
  const setups = useCamStore(s => s.project.setups)
  const beds = useCamStore(s => s.project.beds)
  const machine = useCamStore(s => s.project.machine)
  const geometry = useCamStore(s => s.project.geometry)
  const workholding = useCamStore(s => s.project.workholding)
  useOperationRail(setups)
  if (setups.length === 0) {
    return <p className="ui2-empty" data-testid="ui2-operations-empty">{t('operationsEmpty')}</p>
  }
  return (
    <div className="ui2-operations" data-testid="ui2-operations" role="tree" aria-label={t('operations')}>
      <OwnTree>{bedsOf({ beds, setups, machine, geometry, workholding }).map(bed => <BedBlock key={bed.id} bed={bed} />)}</OwnTree>
    </div>
  )
}
