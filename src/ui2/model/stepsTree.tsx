// Design redo step 5 (3D tree and timeline together): the Steps group at the top of Design's tree.
// It is the bottom timeline drawn as rows: every step in history order, the tree's folders with
// chevrons (fold one and it folds in the timeline too), the amber "Rolled back here" bar where the
// marker sits, and the steps below it dimmed. A row press selects the step (it lights in the
// timeline and the view too), a double-click edits it, and its right-click opens the same step menu
// as a chip (Edit, Roll to here, Switch off, Move to folder, Delete). A folder's right-click opens
// the same folder menu as its bracket (fold, Rename, Switch all off, Remove folder).
import { Fragment, useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from 'react'
import { Glyph } from '../../components/kit/actions/Glyph'
import { useText } from '../../i18n'
import { BrowserRow, ContextMenu, TextField, WarnSign, type ContextMenuItem } from '../../components/kit'
import { matchesFilter, useBrowserFilter } from './browserFilter'
import { markerIndex, useModelActions, useModelSnapshot, type FeatureRow } from './modelPort'
import { IconButton } from './parts'
import { Eyed, Group } from './sections'
import { folderMenuItems, stepMenuItems } from './featureMenu'
import { stepNameRefusal, stepRename, useRenamingStep } from './stepRename'
import { chipIcon, folderRename, historyFolds, cancelMarkerDrag, markerAtGap, startMarkerDrag, useMarkerDrag, historyRuns, folderSwitchedOff, useFoldedFolders, useRenamingFolder, type HistoryRun } from './historyFolds'

type MenuAt = { title: string; items: readonly ContextMenuItem[]; at: { x: number; y: number }; from: HTMLElement; key: string }
type MenuSpec = Omit<MenuAt, 'at' | 'from'>

/** A row's right-click and Menu key open its menu at the pointer (or under the row, from the keyboard). */
function menuHandlers(spec: MenuSpec, open: (m: MenuAt) => void) {
  return {
    onContextMenu: (e: MouseEvent<HTMLElement>) => { e.preventDefault(); e.stopPropagation(); open({ ...spec, at: { x: e.clientX, y: e.clientY }, from: e.currentTarget }) },
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      if (e.key !== 'ContextMenu' && !(e.key === 'F10' && e.shiftKey)) return
      e.preventDefault()
      const box = e.currentTarget.getBoundingClientRect()
      open({ ...spec, at: { x: box.left + 16, y: box.bottom }, from: e.currentTarget })
    },
  }
}

function MoreButton({ label, testId, spec, open }: { label: string; testId: string; spec: MenuSpec; open(m: MenuAt): void }) {
  return (
    <span
      role="none"
      onClickCapture={e => {
        const box = (e.currentTarget as HTMLElement).getBoundingClientRect()
        open({ ...spec, at: { x: box.right, y: box.bottom }, from: e.currentTarget as HTMLElement })
      }}
    >
      <IconButton label={label} testId={testId} onPress={() => {}}>
        <Glyph id="more" size={14} aria-hidden="true" />
      </IconButton>
    </span>
  )
}

function FolderName({ id, name, label }: { id: string; name: string; label: string }) {
  const act = useModelActions()
  const [value, setValue] = useState(name)
  const commit = () => {
    const clean = value.trim()
    if (clean !== '' && clean !== name) act.renameFolder?.(id, clean)
    folderRename.stop()
  }
  return (
    <form
      className="ui2-model-steps-rename"
      onSubmit={e => { e.preventDefault(); commit() }}
      onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); folderRename.stop() } }}
      onBlur={commit}
      onClick={e => e.stopPropagation()}
    >
      <TextField testId={`model-step-folder-rename-${id}`} ariaLabel={label} value={value} onChange={setValue} />
    </form>
  )
}

/** Feature tree rename (the owner 11-04): the step's name as a field. Enter keeps a name the tree allows;
 *  an empty or duplicate one keeps the field open and says why under it (rule 11). Escape, or leaving
 *  the field, keeps the old name. */
function StepName({ row, rows, label }: { row: FeatureRow; rows: readonly FeatureRow[]; label: string }) {
  const act = useModelActions()
  const s5 = useText('ui2-design.s5')
  const [value, setValue] = useState(row.name)
  const [why, setWhy] = useState<string | null>(null)
  const formRef = useRef<HTMLFormElement>(null)
  // the field takes the keys as it opens (F2 or the menu), with the old name selected to type over
  useEffect(() => {
    const input = formRef.current?.querySelector('input')
    input?.focus()
    input?.select()
  }, [])
  const commit = (leaving: boolean) => {
    const clean = value.trim()
    const refusal = stepNameRefusal(rows, row.id, clean)
    if (refusal !== null) {
      if (leaving) { stepRename.stop(); return }
      setWhy(refusal === 'empty' ? s5('stepNameEmpty') : s5('stepNameTaken', { name: clean }))
      return
    }
    if (clean !== row.name) act.renameStep?.(row.id, clean)
    stepRename.stop()
  }
  return (
    <form
      ref={formRef}
      className="ui2-model-steps-rename"
      data-refused={why !== null || undefined}
      onSubmit={e => { e.preventDefault(); commit(false) }}
      onKeyDown={e => { e.stopPropagation(); if (e.key === 'Escape') stepRename.stop() }}
      onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) commit(true) }}
      onClick={e => e.stopPropagation()}
      onDoubleClick={e => e.stopPropagation()}
    >
      <TextField testId={`model-step-rename-${row.id}`} ariaLabel={label} value={value} onChange={v => { setValue(v); setWhy(null) }} />
      {/* P11-14 (owner 11-25): a name the step cannot take is a sign after the field, words on hover */}
      {why !== null && <WarnSign tone="error" className="ui2-model-steps-why" testId={`model-step-rename-why-${row.id}`} text={why} />}
    </form>
  )
}

/** 11-01: the rollback marker in the tree, a full-width amber bar with a grip, always shown
 *  (after the last step while every step is used) and dragged up or down to roll back, like the
 *  timeline's marker; arrow keys move it one step. While either one is dragged, both show it live. */
function RollbackBar(p: { rolled: boolean; at: number; count: number; dragging: boolean; onPointerDown?(e: PointerEvent<HTMLElement>): void; onKey?(e: KeyboardEvent<HTMLElement>): void }) {
  const s5 = useText('ui2-design.s5')
  const canRoll = p.onPointerDown !== undefined
  return (
    <div
      className="ui2-model-steps-rollback"
      role={canRoll ? 'slider' : 'separator'}
      aria-label={s5('rollbackBar')}
      aria-orientation="vertical"
      aria-valuemin={canRoll ? 0 : undefined}
      aria-valuemax={canRoll ? p.count : undefined}
      aria-valuenow={canRoll ? p.at : undefined}
      tabIndex={canRoll ? 0 : undefined}
      data-rolled={p.rolled}
      data-dragging={p.dragging || undefined}
      data-tooltip={canRoll ? s5('rollbackBarTip') : s5('rolledBackTip')}
      data-testid="model-steps-rollback"
      onPointerDown={p.onPointerDown}
      onKeyDown={p.onKey}
    >
      {canRoll && <span className="ui2-model-steps-rollback-grip" aria-hidden="true" />}
      <span className="ui2-model-steps-rollback-word">{p.rolled ? s5('rolledBackHere') : s5('rollbackEnd')}</span>
    </div>
  )
}

function StepRows() {
  const t = useText('ui2-model.wo3310')
  const wb = useText('sketch-and-model-workbench')
  const s5 = useText('ui2-design.s5')
  const snap = useModelSnapshot()
  const act = useModelActions()
  const filter = useBrowserFilter()
  const folded = useFoldedFolders()
  const renaming = useRenamingFolder()
  const renamingStep = useRenamingStep()
  const [menu, setMenu] = useState<MenuAt | null>(null)
  const rows = snap.features.filter(f => !f.genesis)
  const folders = snap.folders ?? []
  const runs = historyRuns(rows, folders)
  const marked = snap.features.slice(0, markerIndex(snap.features, snap.marker)).filter(f => !f.genesis).length
  // 11-01: one drag for the tree and the timeline; either view's drag shows here live
  const drag = useMarkerDrag()
  const at = drag ?? marked
  const current = snap.running?.featureId
  const shown = (f: FeatureRow) => matchesFilter(f.name, filter)
  const listRef = useRef<HTMLDivElement>(null)
  const canRoll = act.moveMarker !== undefined
  const rollTo = (gap: number) => {
    const g = Math.max(0, Math.min(rows.length, gap))
    if (g !== marked) act.moveMarker?.(markerAtGap(rows, g))
  }
  const onBarDown = (e: PointerEvent<HTMLElement>) => {
    if (e.button === 0) startMarkerDrag(e, () => listRef.current, 'y', marked, rollTo)
  }
  const bar = () => (
    <RollbackBar
      rolled={at < rows.length}
      at={at}
      count={rows.length}
      dragging={drag !== null}
      onPointerDown={canRoll ? onBarDown : undefined}
      onKey={canRoll ? e => {
        const to = e.key === 'ArrowUp' ? marked - 1 : e.key === 'ArrowDown' ? marked + 1 : e.key === 'Home' ? 0 : e.key === 'End' ? rows.length : null
        if (to === null) return
        e.preventDefault()
        rollTo(to)
      } : undefined}
    />
  )

  // F2 on a step row edits its name (feature tree rename, the owner 11-04), beside the menu keys
  const stepKeys = (id: string, h: ReturnType<typeof menuHandlers>) => ({
    ...h,
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      if (e.key === 'F2' && act.renameStep !== undefined && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) { e.preventDefault(); stepRename.start(id); return }
      h.onKeyDown(e)
    },
  })

  const eyed = (f: FeatureRow) => act.toggleHidden !== undefined && (f.kind === 'sketch' || f.kind === 'datum')
  const step = (f: FeatureRow, i: number, depth: number): ReactNode => {
    const spec: MenuSpec = { key: f.id, title: t('chipMenu', { name: f.name }), items: stepMenuItems(rows, i, act, { t, wb, s5 }, folders) }
    const meta = f.suppressed ? t('suppressed') : i >= at && f.id !== current ? t('rolledBack') : f.meta
    return (
      <div
        key={f.id}
        role="none"
        className="ui2-model-step"
        data-tooltip={`${f.name} · ${s5('stepsHint')}`}
        data-after-marker={i >= at && f.id !== current}
        data-gap-after={i + 1}
        data-menu-open={menu?.key === f.id || undefined}
        onDoubleClick={act.editFeature === undefined ? undefined : () => act.editFeature?.(f.id)}
        {...stepKeys(f.id, menuHandlers(spec, setMenu))}
      >
        <BrowserRow
          testId={`model-step-${f.id}`}
          depth={depth}
          icon={chipIcon(f)}
          name={renamingStep === f.id ? '' : f.name}
          after={renamingStep === f.id ? <StepName row={f} rows={rows} label={s5('stepName')} /> : undefined}
          meta={meta}
          status={f.degraded ? 'warn' : undefined}
          selected={snap.selectedId === f.id || f.id === current}
          muted={f.suppressed || f.inheritedSuppressed || (i >= at && f.id !== current) || f.hidden}
          onSelect={act.select === undefined ? undefined : () => act.select?.(f.id)}
          actions={(eyed(f) || spec.items.length > 0) ? (
            <>
              {/* option C (one list): a sketch or plane keeps the eye its own list had */}
              {eyed(f) && <Eyed hidden={f.hidden} name={f.name} testId={`model-step-hide-${f.id}`} onPress={() => act.toggleHidden?.(f.id)} />}
              {spec.items.length > 0 && <MoreButton label={t('rowMenu', { name: f.name })} testId={`model-step-more-${f.id}`} spec={spec} open={setMenu} />}
            </>
          ) : undefined}
        />
      </div>
    )
  }

  const folderRows = (run: HistoryRun): ReactNode => {
    const folder = run.folder as NonNullable<HistoryRun['folder']>
    const members = run.rows.map((f, k) => ({ f, i: run.start + k })).filter(m => shown(m.f))
    if (members.length === 0 && !matchesFilter(folder.name, filter)) return null
    const isFolded = folded.has(folder.id)
    const end = run.start + run.rows.length
    const spec: MenuSpec = { key: `folder:${folder.id}:${run.start}`, title: s5('folderMenu', { name: folder.name }), items: folderMenuItems(run, act, s5, isFolded) }
    const off = folderSwitchedOff(run)
    return (
      <div key={spec.key} role="group" className="ui2-model-steps-folder" data-testid={`model-step-folder-${folder.id}`} data-folded={isFolded}>
        <div role="none" className="ui2-model-step" data-after-marker={run.start >= at} {...(isFolded ? { 'data-gap-after': end } : {})} data-menu-open={menu?.key === spec.key || undefined} {...menuHandlers(spec, setMenu)}>
          <BrowserRow
            testId={`model-step-folder-row-${folder.id}`}
            depth={1}
            icon="folder"
            name={renaming === folder.id ? '' : folder.name}
            after={renaming === folder.id ? <FolderName id={folder.id} name={folder.name} label={s5('folderName')} /> : undefined}
            meta={off ? t('suppressed') : String(run.rows.length)}
            muted={off || run.start >= at}
            selected={isFolded && run.rows.some(r => r.id === snap.selectedId)}
            expanded={!isFolded}
            toggleLabel={isFolded ? s5('unfoldFolder', { name: folder.name }) : s5('foldFolder', { name: folder.name })}
            onToggle={() => historyFolds.toggle(folder.id)}
            onSelect={() => historyFolds.toggle(folder.id)}
            actions={spec.items.length > 0 ? <MoreButton label={s5('folderMenu', { name: folder.name })} testId={`model-step-folder-more-${folder.id}`} spec={spec} open={setMenu} /> : undefined}
          />
        </div>
        {!isFolded && members.map(({ f, i }) => <Fragment key={f.id}>{i === at && i > run.start && bar()}{step(f, i, 2)}</Fragment>)}
        {isFolded && at > run.start && at < end && bar()}
      </div>
    )
  }

  return (
    <div role="group" data-testid="model-steps" ref={listRef} tabIndex={-1} onKeyDown={e => { if (e.key === 'Escape' && cancelMarkerDrag()) { e.preventDefault(); e.stopPropagation() } }}>
      {runs.map(run => {
        const before = at === run.start && at < rows.length && bar()
        const body = run.folder !== null ? folderRows(run) : shown(run.rows[0]) ? step(run.rows[0], run.start, 1) : null
        return <Fragment key={`${run.folder?.id ?? run.rows[0].id}:${run.start}`}>{before}{body}</Fragment>
      })}
      {rows.length > 0 && at >= rows.length && bar()}
      {menu !== null && menu.items.length > 0 && (
        <ContextMenu
          title={menu.title}
          items={menu.items}
          at={menu.at}
          onClose={() => setMenu(null)}
          returnFocus={menu.from}
          testId="model-steps-menu"
        />
      )}
    </div>
  )
}

/** The Steps group: the part's whole history, the same steps and order as the bottom timeline. */
export function StepsSection() {
  const s5 = useText('ui2-design.s5')
  const { features } = useModelSnapshot()
  const count = features.filter(f => !f.genesis).length
  return <Group id="steps" caption={s5('sectionSteps')} count={count}><StepRows /></Group>
}
