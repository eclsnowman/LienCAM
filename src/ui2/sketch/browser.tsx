// WO-3299: the Sketch workspace's Browser, as the M1 picture draws it. With a sketch open the card is
// titled with the sketch's name (search and New sketch in its header) and holds one tree: Profiles
// (each chain the bake follows, each circle; "n closed"), Constraints (each dimension with its value,
// then each constraint kind "Perpendicular × 4", opening to its members) and Projected geometry
// (each projected piece and what it follows). Rows select in the view as today's constraint browser
// does; the row actions delete a constraint, break an offset link or break a model link, through the
// same store actions and engine calls. With no sketch open the card lists every sketch to open.
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Glyph } from '../../components/kit/actions/Glyph'
import { BrowserRow, TextField } from '../../components/kit'
import type { BrowserRowProps, StatusTone } from '../../components/kit'
import { resolveMessage } from '../../notices'
import type { MessageKey } from '../../notices/types'
import { useCamStore } from '../../store'
import { useOpenPartSketchRows } from '../model/openPartRows'
import { buildBrowserModel, type BrowserRow as ConstraintRow } from '../../lib/sketch/browserModel'
import { sketcherTools } from '../../lib/sketch/sketcher'
import type { Sketch } from '../../lib/sketch/types'
import { units } from '../../lib/units'
import { setSearch, useOpenSketchName, useSearch } from './heads'
import { openSketch } from './session'
import { sketchProfiles, type SketchProfile } from './profiles'
import { CONSTRAINTS } from './tools'

const own = (key: string, params?: Record<string, string>) => resolveMessage(`ui2-sketch.wo3299:${key}` as MessageKey, params)

/** Every sketch the editor can open, the open one lit (the card with no sketch open). */
/** The open part's sketches (Design redo step 2: never another part's). */
function SketchList() {
  const rows = useOpenPartSketchRows()
  const active = useCamStore(s => s.activeSketch)
  return (
    <div className="ui2-sketch-tree" role="tree" data-testid="sketch-browser-sketches">
      {rows.map(row => (
        <BrowserRow
          key={`${row.geoId}/${row.layerId}`}
          testId={`sketch-row-${row.layerId}`}
          depth={0}
          icon="layer"
          name={row.layerName}
          meta={row.containerName}
          selected={active?.currentLayerId === row.layerId && (active.ownerGeometryId ?? row.geoId) === row.geoId}
          onSelect={() => openSketch(row)}
        />
      ))}
    </div>
  )
}

const fmt = (mm: number) => units.formatLength(mm, { trim: true })

function profileName(p: SketchProfile, chainNumber: number): string {
  return p.label ?? own('profileName', { n: String(chainNumber) })
}

function profileMeta(p: SketchProfile): string {
  if (p.shape === 'circle' && p.diameter !== null) return `Ø${units.formatLength(p.diameter, { trim: true, withUnit: false })}`
  if (p.shape === 'ellipse') return own('closed')
  return p.allLines ? own('lines', { count: String(p.pieces) }) : own('pieces', { count: String(p.pieces) })
}

const CONSTRAINT_ICON = new Map<string, string>(CONSTRAINTS.map(c => [c.kind, c.icon]))

function toneOf(rows: readonly ConstraintRow[]): StatusTone | undefined {
  if (rows.some(r => r.status === 'conflicting' || r.unresolved !== undefined)) return 'err'
  if (rows.some(r => r.status === 'redundant')) return 'warn'
  return undefined
}

/** A dimension's value as its row names it ("48 mm", "(20 mm)"), with Ø or R for a diameter or radius. */
function dimensionName(row: ConstraintRow): string {
  const value = row.operands.slice(row.operands.lastIndexOf(' = ') + 3)
  return row.kind === 'diameter' ? `Ø${value}` : row.kind === 'radius' ? `R${value}` : value
}

function RowAction({ label, testId, onPress, children }: { label: string; testId: string; onPress: () => void; children: ReactNode }) {
  return (
    <button type="button" className="ui2-sketch-rowaction" data-testid={testId} aria-label={label} onClick={e => { e.stopPropagation(); onPress() }}>
      {children}
    </button>
  )
}

/** The view's hover handle, the one today's constraint browser uses: a row's hover lights its
 *  constraint (and the entities it binds) or its entity in the view. */
function viewHover(id: string | null): void {
  const handle = Reflect.get(window, '__cncViewport') as { setSketchHover?(id: string | null): void } | undefined
  handle?.setSketchHover?.(id)
}

/** Whether the last row press held Shift (it adds to or takes from the selection, as in the view). */
const press = { shift: false }
function takeShift(): boolean {
  const shift = press.shift
  press.shift = false
  return shift
}

/** A tree row that lights what it names in the view while hovered, and notes Shift on a press. */
function Row({ hoverId, tip, ...row }: BrowserRowProps & { hoverId?: string; tip?: string }) {
  return (
    <div
      className="ui2-sketch-rowwrap"
      data-tooltip={tip}
      onMouseEnter={hoverId === undefined ? undefined : () => viewHover(hoverId)}
      onMouseLeave={hoverId === undefined ? undefined : () => viewHover(null)}
      onClickCapture={e => { press.shift = e.shiftKey }}
    >
      <BrowserRow {...row} />
    </div>
  )
}

const wb = (key: string) => resolveMessage(`sketch-and-model-workbench:ConstraintBrowser.${key}` as MessageKey)

/** The row's flag, today's words: Conflict, Redundant, Unresolved. */
function flagOf(row: ConstraintRow): string | undefined {
  if (row.status === 'conflicting') return wb('conflict')
  if (row.status === 'redundant') return wb('redundant')
  if (row.unresolved !== undefined) return wb('unresolved')
  return undefined
}

// Owner 11-18 (no text under a row): a red row is one line: the red dot, its one-word flag and a
// one-word tooltip. Why it is red is read on the sketch card's Selection section once the row is
// selected (toolCard.tsx, SelectionReasons).

function matches(text: string, ...names: string[]): boolean {
  if (text === '') return true
  const t = text.toLowerCase()
  return names.some(n => n.toLowerCase().includes(t))
}

function SketchTree({ sketch }: { sketch: Sketch }) {
  const liveStatus = useCamStore(s => s.sketchSolveStatus)
  const selectedIds = useCamStore(s => s.sketchSelectedIds)
  const select = useCamStore(s => s.setSketchSelection)
  const deleteItems = useCamStore(s => s.deleteSketchItems)
  const find = useSearch()
  const [closed, setClosed] = useState<ReadonlySet<string>>(() => new Set(['references']))
  const [openKinds, setOpenKinds] = useState<ReadonlySet<string>>(() => new Set())
  const flip = (set: ReadonlySet<string>, key: string) => { const next = new Set(set); if (next.has(key)) next.delete(key); else next.add(key); return next }
  const model = useMemo(() => buildBrowserModel(sketch, liveStatus ?? sketch.solveStatus ?? null), [sketch, liveStatus])
  const profiles = useMemo(() => sketchProfiles(sketch), [sketch])
  const offsets = useMemo(() => {
    const byLink = new Map<string, { distance: number; ids: string[] }>()
    for (const e of sketch.entities) {
      if (!e.offsetLink) continue
      const found = byLink.get(e.offsetLink.id)
      if (found) found.ids.push(e.id)
      else byLink.set(e.offsetLink.id, { distance: e.offsetLink.distance, ids: [e.id] })
    }
    return [...byLink.entries()]
  }, [sketch])
  // a newly opened sketch starts with the whole tree, not the last one's search
  useEffect(() => () => setSearch(false, ''), [sketch.id, sketch.currentLayerId])
  /** Select what a row names; with Shift, add it to the selection or take it out. */
  const pick = (ids: readonly string[]) => {
    if (!takeShift()) { select([...ids]); return }
    const all = ids.every(id => selectedIds.includes(id))
    select(all ? selectedIds.filter(id => !ids.includes(id)) : [...new Set([...selectedIds, ...ids])])
  }
  /** Delete a constraint; its row's hover goes with it. */
  const remove = (id: string) => { viewHover(null); deleteItems([id]) }
  const isSelected = (ids: readonly string[]) => ids.length > 0 && ids.every(id => selectedIds.includes(id))
  const text = find.text

  let chainNumber = 0
  const profileRows = profiles.map(p => ({ p, name: profileName(p, p.shape === 'chain' ? ++chainNumber : 0) }))
    .filter(({ p, name }) => matches(text, name, profileMeta(p)))
  const dimensions = model.groups.filter(g => g.rows[0]?.isDimension).flatMap(g => g.rows)
    .filter(r => matches(text, dimensionName(r), r.label))
  const kinds = model.groups.filter(g => !g.rows[0]?.isDimension)
    .filter(g => matches(text, g.title, ...g.rows.map(r => r.operands)))
  const references = model.references.filter(r => matches(text, r.entityLabel, r.sourceLabel ?? ''))
  const constraintCount = model.constraintCount + model.dimensionCount
  const closedCount = profiles.filter(p => p.closed).length
  const toggle = (key: string) => setClosed(c => flip(c, key))

  return (
    <div className="ui2-sketch-tree" role="tree" data-testid="sketch-browser-tree">
      {find.open && (
        <div className="ui2-sketch-search">
          <TextField testId="sketch-browser-search-field" ariaLabel={own('search')} value={text} onChange={v => setSearch(true, v)} />
        </div>
      )}
      <Row
        testId="sketch-node-profiles"
        depth={0}
        name={own('profiles')}
        meta={own('closedCount', { count: String(closedCount) })}
        expanded={!closed.has('profiles')}
        toggleLabel={own('profiles')}
        onToggle={() => toggle('profiles')}
        onSelect={() => toggle('profiles')}
      />
      {!closed.has('profiles') && profileRows.map(({ p, name }) => (
        <Row
          key={p.id}
          testId={`sketch-profile-${p.id}`}
          depth={1}
          icon={p.shape === 'circle' ? 'circle' : p.shape === 'ellipse' ? 'ellipse' : p.closed ? 'rect' : 'line'}
          name={name}
          meta={profileMeta(p)}
          muted={!p.closed}
          selected={isSelected(p.entityIds)}
          onSelect={() => pick([...p.entityIds])}
        />
      ))}
      <Row
        testId="sketch-node-constraints"
        depth={0}
        name={own('constraints')}
        meta={String(constraintCount)}
        status={model.conflictingCount > 0 ? 'err' : model.redundantCount > 0 ? 'warn' : undefined}
        expanded={!closed.has('constraints')}
        toggleLabel={own('constraints')}
        onToggle={() => toggle('constraints')}
        onSelect={() => toggle('constraints')}
      />
      {!closed.has('constraints') && (
        <>
          {dimensions.map(row => (
            <Row
              key={row.id}
              testId={`sketch-browser-constraint-${row.id}`}
              hoverId={row.id}
              depth={1}
              icon="dimension"
              name={dimensionName(row)}
              meta={flagOf(row) ?? row.label.toLowerCase()}
              status={toneOf([row])}
              selected={selectedIds.includes(row.id)}
              onSelect={() => pick([row.id])}
              actions={<RowAction label={own('deleteRow')} testId={`sketch-browser-constraint-${row.id}-delete`} onPress={() => remove(row.id)}><Glyph id="delete" size={12} aria-hidden="true" /></RowAction>}
            />
          ))}
          {kinds.map(group => {
            const open = openKinds.has(group.kind)
            const ids = group.rows.map(r => r.id)
            return (
              <div key={group.kind} role="group">
                <Row
                  testId={`sketch-kind-${group.kind}`}
                  depth={1}
                  icon={CONSTRAINT_ICON.get(group.kind)}
                  name={own('kindCount', { kind: group.title, count: String(group.rows.length) })}
                  status={toneOf(group.rows)}
                  expanded={open}
                  toggleLabel={group.title}
                  onToggle={() => setOpenKinds(k => flip(k, group.kind))}
                  selected={isSelected(ids)}
                  onSelect={() => pick(ids)}
                />
                {open && group.rows.map(row => (
                  <div key={row.id} role="group">
                    <Row
                      testId={`sketch-browser-constraint-${row.id}`}
                      hoverId={row.id}
                      depth={2}
                      name={row.operands}
                      meta={flagOf(row)}
                      tip={row.unresolved !== undefined ? wb('unresolved') : undefined}
                      status={toneOf([row])}
                      selected={selectedIds.includes(row.id)}
                      onSelect={() => pick([row.id])}
                      actions={<RowAction label={own('deleteRow')} testId={`sketch-browser-constraint-${row.id}-delete`} onPress={() => remove(row.id)}><Glyph id="delete" size={12} aria-hidden="true" /></RowAction>}
                    />
                  </div>
                ))}
              </div>
            )
          })}
          {offsets.map(([linkId, link]) => (
            <Row
              key={linkId}
              testId={`sketch-offset-${linkId}`}
              depth={1}
              icon="offset"
              name={own('offsetRow', { distance: fmt(link.distance) })}
              meta={own('pieces', { count: String(link.ids.length) })}
              selected={isSelected(link.ids)}
              onSelect={() => pick(link.ids)}
              actions={(
                <RowAction label={own('breakLink')} testId={`sketch-offset-${linkId}-break`} onPress={() => { select(link.ids); sketcherTools.breakOffsetLink() }}>
                  <Glyph id="unlink" size={12} aria-hidden="true" />
                </RowAction>
              )}
            />
          ))}
        </>
      )}
      <Row
        testId="sketch-node-references"
        depth={0}
        name={own('projected')}
        meta={String(model.references.length)}
        status={model.references.some(r => r.status === 'unresolved') ? 'err' : undefined}
        expanded={!closed.has('references')}
        toggleLabel={own('projected')}
        onToggle={() => toggle('references')}
        onSelect={() => toggle('references')}
      />
      {!closed.has('references') && references.map(row => (
        <div key={row.entityId} role="group">
        <Row
          testId={`sketch-reference-${row.entityId}`}
          hoverId={row.entityId}
          depth={1}
          icon="project-stl"
          name={row.entityLabel}
          meta={row.status === 'unresolved' ? wb('unresolved') : row.sourceLabel ?? wb('notLinked')}
          tip={row.status === 'unresolved' ? wb('unresolved') : undefined}
          status={row.status === 'unresolved' ? 'err' : undefined}
          muted={row.status === 'not-linked'}
          selected={selectedIds.includes(row.entityId)}
          onSelect={() => pick([row.entityId])}
          actions={row.status === 'not-linked' ? undefined : (
            <RowAction label={own('breakLink')} testId={`sketch-reference-${row.entityId}-break`} onPress={() => { select([row.entityId]); sketcherTools.breakProjectionLink() }}>
              <Glyph id="unlink" size={12} aria-hidden="true" />
            </RowAction>
          )}
        />
        </div>
      ))}
    </div>
  )
}

/** The Browser's one section: the open sketch's tree, else the sketch list. */
export function SketchBrowser() {
  const sketch = useCamStore(s => (s.viewer.mode === 'sketch' ? s.activeSketch : null))
  return sketch ? <SketchTree sketch={sketch} /> : <SketchList />
}

/** The Browser card's header tools: search while a sketch is open (M3-D2: New part is the Parts
 *  header's, the same in both of Design's views). */
export function SketchBrowserTools() {
  const name = useOpenSketchName()
  const find = useSearch()
  return (
    <>
      {name !== null && (
        <button
          type="button"
          className="ui2-sketch-headtool"
          data-testid="sketch-browser-search"
          aria-label={own('search')}
          aria-pressed={find.open}
          onClick={() => setSearch(!find.open, '')}
        >
          <Glyph id="search" size={14} aria-hidden="true" />
        </button>
      )}
    </>
  )
}
