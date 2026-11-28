// WO-3310: the feature history in the console strip (spec 6.8): a small-caps label, one icon chip
// per feature in timeline order, the one rollback marker after the last active feature, the later
// features at 45% opacity, and the feature being edited as the current chip with its name.
// Design rethink step 1 (d): a chip's right-click (or the Menu key) opens its menu at the cursor.
// Design redo step 5 (3D tree and timeline together): the timeline and the tree's Steps are one
// history. A chip press selects the step (it lights in the tree and the view too); double-click
// edits it. Roll back by dragging the amber marker, by the arrow keys on it, or by the four step
// buttons (start, back, forward, end). The tree's folders show here as brackets: fold one and it
// folds in both places; its caption opens the same folder menu. Undo and Redo stay in the app bar.
import { Fragment, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from 'react'
import { useText } from '../../i18n'
import { Button, ContextMenu, type ContextMenuItem } from '../../components/kit'
import { Icon } from '../../components/kit/actions/icon'
import type { IconId } from '../../commands/types'
import { markerIndex, useModelActions, useModelSnapshot, type FeatureRow } from './modelPort'
import { folderMenuItems, stepMenuItems } from './featureMenu'
import { cancelMarkerDrag, chipIcon, historyFolds, historyRuns, markerAtGap, startMarkerDrag, useFoldedFolders, useMarkerDrag, type HistoryRun } from './historyFolds'


type MenuAt = { title: string; items: readonly ContextMenuItem[]; at: { x: number; y: number }; from: HTMLElement; key: string }

/** A step button: the kit Button. At an end it shows why it cannot step (rule 11), not just grey. */
function StepButton(p: { id: string; icon: IconId; label: string; atEnd: 'start' | 'end' | null; onPress(): void }) {
  return (
    <Button
      kind="momentary"
      form="icon"
      emphasis="ghost"
      testId={`model-history-step-${p.id}`}
      icon={p.icon}
      label={p.label}
      availability={p.atEnd === null ? undefined : { ready: false, reason: p.atEnd === 'start' ? 'ui2-design.s5:atStart' : 'ui2-design.s5:atEnd' }}
      onPress={p.onPress}
    />
  )
}

export function HistoryStrip() {
  const t = useText('ui2-model.wo3310')
  const wb = useText('sketch-and-model-workbench')
  const s5 = useText('ui2-design.s5')
  const snap = useModelSnapshot()
  const act = useModelActions()
  const folded = useFoldedFolders()
  const chipsRef = useRef<HTMLDivElement>(null)
  const [menu, setMenu] = useState<MenuAt | null>(null)
  // 11-01: one drag for the tree and the timeline; either view's drag shows here live
  const drag = useMarkerDrag()
  // the origin rows are the document's, not the operator's history
  const rows = snap.features.filter(f => !f.genesis)
  const folders = snap.folders ?? []
  const runs = historyRuns(rows, folders)
  // where the marker sits among all rows, counted in the rows the strip shows (a marker after an origin row is the start)
  const marked = snap.features.slice(0, markerIndex(snap.features, snap.marker)).filter(f => !f.genesis).length
  const at = drag ?? marked
  const current = snap.running?.featureId
  const canRoll = act.moveMarker !== undefined
  const rollTo = (gap: number) => {
    const g = Math.max(0, Math.min(rows.length, gap))
    if (g !== marked) act.moveMarker?.(markerAtGap(rows, g))
  }

  const openAt = (m: Omit<MenuAt, 'at' | 'from'>) => (e: MouseEvent<HTMLElement>) => {
    e.preventDefault(); e.stopPropagation()
    setMenu({ ...m, at: { x: e.clientX, y: e.clientY }, from: e.currentTarget })
  }
  const openFromKey = (m: Omit<MenuAt, 'at' | 'from'>) => (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'ContextMenu' && !(e.key === 'F10' && e.shiftKey)) return
    e.preventDefault()
    const box = e.currentTarget.getBoundingClientRect()
    setMenu({ ...m, at: { x: box.left + 8, y: box.bottom }, from: e.currentTarget })
  }
  const stepMenu = (i: number) => ({ key: rows[i].id, title: t('chipMenu', { name: rows[i].name }), items: stepMenuItems(rows, i, act, { t, wb, s5 }, folders) })
  const folderMenu = (run: HistoryRun) => ({ key: `folder:${run.folder?.id ?? ''}:${run.start}`, title: s5('folderMenu', { name: run.folder?.name ?? '' }), items: folderMenuItems(run, act, s5, folded.has(run.folder?.id ?? '')) })

  // ---- the marker: drag it along the chips, or step it with the arrow keys
  const onMarkerDown = (e: PointerEvent<HTMLElement>) => {
    if (!canRoll || e.button !== 0) return
    startMarkerDrag(e, () => chipsRef.current, 'x', marked, rollTo)
  }
  const onMarkerKey = (e: KeyboardEvent<HTMLElement>) => {
    const to = e.key === 'ArrowLeft' ? marked - 1 : e.key === 'ArrowRight' ? marked + 1 : e.key === 'Home' ? 0 : e.key === 'End' ? rows.length : null
    if (to === null || !canRoll) return
    e.preventDefault()
    rollTo(to)
  }
  const marker = (
    <span
      key="marker"
      className="ui2-model-history-marker"
      role={canRoll ? 'slider' : 'separator'}
      aria-label={t('rollbackMarker')}
      aria-orientation="horizontal"
      aria-valuemin={canRoll ? 0 : undefined}
      aria-valuemax={canRoll ? rows.length : undefined}
      aria-valuenow={canRoll ? at : undefined}
      tabIndex={canRoll ? 0 : undefined}
      data-testid="model-history-marker"
      data-dragging={drag !== null || undefined}
      data-tooltip={canRoll ? s5('markerTip') : undefined}
      onPointerDown={onMarkerDown}
      onKeyDown={onMarkerKey}
    />
  )

  const chip = (f: FeatureRow, i: number) => (
    <span
      className="ui2-model-history-chip"
      data-after-marker={i >= at && f.id !== current}
      data-current={f.id === current}
      data-needs-repair={f.degraded || undefined}
      data-menu-open={menu?.key === f.id || undefined}
      data-gap-after={i + 1}
      data-tooltip={f.name}
      aria-haspopup="menu"
      onContextMenu={openAt(stepMenu(i))}
      onKeyDown={openFromKey(stepMenu(i))}
      onDoubleClick={act.editFeature === undefined ? undefined : () => act.editFeature?.(f.id)}
    >
      {act.select === undefined
        // with no way to select the chip is a read-out, not a button
        ? <span className="ui2-model-history-glyph" data-testid={`model-history-chip-${f.id}`} data-marked={i === at - 1} aria-label={f.name}><Icon id={chipIcon(f)} /></span>
        : (
          <Button
            kind="choice"
            form={f.id === current ? 'small' : 'icon'}
            emphasis="ghost"
            testId={`model-history-chip-${f.id}`}
            icon={chipIcon(f)}
            label={f.name}
            selected={snap.selectedId === f.id}
            onSelect={() => { act.select?.(f.id) }}
          />
        )}
    </span>
  )

  /** A run's chips with the marker among them where it falls inside the run. */
  const runChips = (run: HistoryRun): ReactNode[] => run.rows.map((f, k) => {
    const i = run.start + k
    return <Fragment key={f.id}>{i === at && k > 0 && marker}{chip(f, i)}</Fragment>
  })

  const bracket = (run: HistoryRun) => {
    const folder = run.folder as NonNullable<HistoryRun['folder']>
    const isFolded = folded.has(folder.id)
    const end = run.start + run.rows.length
    const inside = at > run.start && at < end
    const m = folderMenu(run)
    return (
      <Fragment key={`${folder.id}:${run.start}`}>
        {at === run.start && marker}
        <span
          className="ui2-model-history-bracket"
          data-testid={`model-history-folder-${folder.id}`}
          data-folded={isFolded}
          data-after-marker={run.start >= at}
          data-menu-open={menu?.key === m.key || undefined}
          {...(isFolded ? { 'data-gap-after': end } : {})}
        >
          {/* the caption folds the folder; its right-click (or the Menu key) opens the folder menu */}
          <span className="ui2-model-history-bracket-caption" onContextMenu={openAt(m)} onKeyDown={openFromKey(m)}>
            <Button
              kind="momentary"
              form="small"
              emphasis="ghost"
              testId={`model-history-folder-toggle-${folder.id}`}
              label={folder.name}
              hint={isFolded ? s5('unfoldFolder', { name: folder.name }) : s5('foldFolder', { name: folder.name })}
              onPress={() => historyFolds.toggle(folder.id)}
            />
            {isFolded && <span className="ui2-model-history-bracket-count">{run.rows.length}</span>}
          </span>
          {!isFolded && <span className="ui2-model-history-bracket-chips">{runChips(run)}</span>}
        </span>
        {isFolded && inside && marker}
      </Fragment>
    )
  }

  return (
    <div className="ui2-model-timeline" data-testid="model-timeline">
      {canRoll && (
        <div className="ui2-model-history-steps" role="group" aria-label={t('rollbackMarker')}>
          <StepButton id="first" icon="step-first" label={s5('stepFirst')} atEnd={marked === 0 ? 'start' : null} onPress={() => rollTo(0)} />
          <StepButton id="prev" icon="step-prev" label={s5('stepPrev')} atEnd={marked === 0 ? 'start' : null} onPress={() => rollTo(marked - 1)} />
          <StepButton id="next" icon="step-next" label={s5('stepNext')} atEnd={marked >= rows.length ? 'end' : null} onPress={() => rollTo(marked + 1)} />
          <StepButton id="last" icon="step-last" label={s5('stepLast')} atEnd={marked >= rows.length ? 'end' : null} onPress={() => rollTo(rows.length)} />
        </div>
      )}
      <div className="ui2-model-history" role="group" aria-label={t('history')} data-testid="model-history">
        <span className="ui2-model-history-label">{t('history')}</span>
        <div className="ui2-model-history-chips" ref={chipsRef} tabIndex={-1} onKeyDown={e => { if (e.key === 'Escape' && cancelMarkerDrag()) { e.preventDefault(); e.stopPropagation() } }}>
          {runs.map(run => run.folder === null
            ? <Fragment key={run.rows[0].id}>{at === run.start && marker}{chip(run.rows[0], run.start)}</Fragment>
            : bracket(run))}
          {/* an empty model still shows the strip: its label and the marker at the start (M1); how to roll back is the marker's tooltip (no prose, the owner 11-18) */}
          {at >= rows.length && marker}
        </div>
        {menu !== null && menu.items.length > 0 && (
          <ContextMenu
            title={menu.title}
            items={menu.items}
            at={menu.at}
            onClose={() => setMenu(null)}
            returnFocus={menu.from}
            testId="model-history-menu"
          />
        )}
      </div>
    </div>
  )
}
