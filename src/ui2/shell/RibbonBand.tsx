// WO-3285 (UI M2 W1-H): the ribbon card (spec 6.2): the flat workspace tab row with command
// search at its right end, then the active workspace's groups of tools. The band never wraps or
// scrolls the window: every tool is a full-size button (icon over label, 11-01); when the band
// does not fit, groups move their less used tools into the caption drop-down, then whole groups fold
// (WO-3299), right to left. In the short class the captions hide (the stylesheet reads data-captions).
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type MouseEvent } from 'react'
import { flushSync } from 'react-dom'
import { useText } from '../../i18n'
import { Button, RibbonGroup, TextField, type ContextMenuItem } from '../../components/kit'
import type { Availability } from '../../commands'
import { resolveMessage } from '../../notices'
import { useCamStore } from '../../store'
import { subscribeModelRuntime } from '../../components/model3d/runtime/modelRuntimeTools'
import { subscribeSim } from '../../components/simulation/simController'
import { Icon } from '../../components/kit/actions/icon'
import { useRegistryVersion, useWorkspaceRegistry, type RibbonActionSpec, type RibbonGroupRegistration, type WorkspaceRegistry } from '../registry'
import type { Workspace } from '../registry'
import { TAB_IDS, TAB_MODES, TAB_WORKSPACES, enterTab, enterWorkspace, tabOf, useActiveWorkspaceId, type WorkspaceId } from './workspaces'
import { ribbonLook, type RibbonButtonLook } from './ribbonLook'
import { findOperations, findTools, openTool, useRecentCommands } from '../commands/searchSources'
import { selectOperation } from '../toolpath/actions'
import { units } from '../../lib/units'
import { openMenuAt } from '../context-menu/useRowMenu'
import { useQuickAccessPins } from '../context-menu/quickAccessPins'
import { RibbonDropMenu, useDropMenu } from '../ribbon-menu/RibbonDropMenu'
import { hintFor, pinFor, resetItem, shortcutOf } from '../ribbon-menu/menuItems'
import { useRibbonPins } from '../ribbon-menu/ribbonPins'

const TAB_LABEL = {
  setup: 'ModeTabStrip.setup', sketch: 'ModeTabStrip.sketch', model: 'ModeTabStrip.model',
  toolpath: 'ModeTabStrip.toolpath', simulate: 'ModeTabStrip.simulate', control: 'ModeTabStrip.control',
} as const satisfies Record<WorkspaceId, string>

/** What a ribbon button does: its command when that is registered (its availability draws the
 *  unavailable look), else its own `run`; an action with neither is not drawn. */
function actionOf(registry: WorkspaceRegistry, action: RibbonActionSpec, workspace: Workspace): { run(): void; availability?: Availability; icon?: string } | null {
  const ctx = { workspace }
  const spec = action.commandId === undefined ? undefined : registry.commandRegistry.get(action.commandId)
  if (spec && action.commandId !== undefined) {
    const commandId = action.commandId
    return { availability: spec.availability(ctx), run: () => void registry.commandRegistry.run(commandId, ctx), icon: action.icon ?? spec.icon }
  }
  return action.run ? { run: action.run, icon: action.icon } : null
}

/** A band button's words: its one-line short form where it has one (no ribbon label wraps), and
 *  its hover tip: what a press does now, else the full name when the button shows the short one. */
function bandWords(a: RibbonActionSpec): { label: string; hint?: string } {
  const full = resolveMessage(a.labelKey)
  const label = a.shortLabelKey ? resolveMessage(a.shortLabelKey) : full
  const hint = a.hint ? resolveMessage(a.hint()) : label !== full ? full : undefined
  return hint === undefined ? { label } : { label, hint }
}

/** A drop-down row for a ribbon action: icon, name, shortcut, hover line, the reason when it cannot
 *  run, and (for a caption drop-down's tool) the pin that puts it in its group's band. */
function actionRow(registry: WorkspaceRegistry, a: RibbonActionSpec, workspace: Workspace, o: { group?: string; band?: string; onPick(): void }): ContextMenuItem | null {
  const act = actionOf(registry, a, workspace)
  if (act === null) return null
  const spec = a.commandId === undefined ? undefined : registry.commandRegistry.get(a.commandId)
  const look = ribbonLook(a, spec)
  return {
    id: a.id,
    testId: `ui2-ribbon-${a.id}`,
    band: o.band,
    label: resolveMessage(a.labelKey),
    icon: act.icon ?? look.icon,
    shortcut: shortcutOf(spec),
    hint: hintFor([a.id, a.commandId], spec?.helpKey),
    reason: act.availability !== undefined && !act.availability.ready ? resolveMessage(act.availability.reason, act.availability.params) : undefined,
    on: spec?.isOn?.({ workspace }) === true || undefined,
    pin: o.group === undefined ? undefined : pinFor(workspace, o.group, a.id),
    run: () => { o.onPick(); act.run() },
  }
}

/** A ribbon group: its full-size buttons, the caption drop-down's tools pinned onto it, and the
 *  items of form 'menu' in the caption's ▾ drop-down. Trimmed (the band ran out of room), its less
 *  used tools leave the band for the top of that drop-down, so no button ever shrinks. */
function BandGroup({ group, registry, active, captions, trimmed }: { group: RibbonGroupRegistration; registry: WorkspaceRegistry; active: Workspace; captions: boolean; trimmed: boolean }) {
  const drop = useDropMenu()
  const pinned = useRibbonPins(active, group.id)
  const shown = group.actions.map(a => ({ a, act: actionOf(registry, a, active) })).filter(x => x.act !== null)
  const menu = shown.filter(x => x.a.form === 'menu')
  // a group none of whose tools anyone registered is not drawn (no empty caption in the band)
  if (shown.length === 0) return null
  const caption = resolveMessage(group.captionKey)
  const testId = `ui2-group-${group.id}`
  // pinned drop-down tools join the band, under their own test id. A pin is the operator's own
  // ask, so a trim leaves it in the band and moves only the group's other less used tools; it
  // leaves the band only when the whole group folds
  const pins = menu.filter(x => pinned.includes(x.a.id)).map(x => ({ ...x.a, id: `${PINNED_PREFIX}${x.a.id}`, form: 'small' as const }))
  const looks = withLooks(registry, [...group.actions.filter(a => a.form !== 'menu'), ...pins])
  const stays = (x: { action: RibbonActionSpec; look: RibbonButtonLook }) => !x.look.more || x.action.id.startsWith(PINNED_PREFIX) || x.action.stack !== undefined
  const band = trimmed ? looks.filter(stays) : looks
  const moved = trimmed ? looks.filter(x => !stays(x)).map(x => x.action) : []
  const rows = [
    ...moved.flatMap(a => actionRow(registry, a, active, { onPick: drop.close }) ?? []),
    ...menu.flatMap(({ a }) => actionRow(registry, a, active, { group: group.id, band: moved.length > 0 ? 'menu' : undefined, onPick: drop.close }) ?? []),
  ]
  const open = () => drop.toggle(document.querySelector<HTMLElement>(`[data-testid="${testId}"]`))
  const drawnStacks = new Set<string>()
  return (
    <span className="ui2-bandgroup" data-trimmed={trimmed || undefined} {...drop.wrapProps}>
      <RibbonGroup caption={caption} testId={testId} onOpenMenu={rows.length > 0 ? open : undefined}>
        {band.map(({ action: a, look }) => {
          if (a.stack !== undefined) {
            // a stack: one drop-down button where its first tool would be, none for the rest
            if (drawnStacks.has(a.stack)) return null
            drawnStacks.add(a.stack)
            const members = group.actions.filter(m => m.stack === a.stack && actionOf(registry, m, active) !== null)
            // the button says the first tool's one-line word where it has one (LATER-6: Plane, over Offset plane, Midplane...)
            const first = members[0] ?? a
            return <FoldedGroup key={`stack:${a.stack}`} group={{ ...group, captionKey: first.shortLabelKey ?? first.labelKey }} actions={members} workspace={active} testId={`ui2-stack-${group.id}-${a.stack}`} />
          }
          const act = actionOf(registry, a, active)
          if (act === null) return null
          return <Button key={a.id} kind="momentary" form={look.form} icon={look.icon} testId={`ui2-ribbon-${a.id}`} {...bandWords(a)} availability={act.availability} commandId={a.commandId} onPress={act.run} />
        })}
        {/* the short band hides the captions, and with them the caption's ▾: the drop-down keeps a
            button of its own, so its tools stay one press away */}
        {!captions && rows.length > 0 && (
          <Button kind="momentary" form="icon" emphasis="ghost" icon="down" testId={`ui2-groupmore-${group.id}`} label={resolveMessage('ui2-ribbon-menu.m3:more', { group: caption })} onPress={open} />
        )}
      </RibbonGroup>
      {drop.anchor !== null && (
        <RibbonDropMenu
          anchor={drop.anchor}
          label={caption}
          testId={`ui2-groupmenu-${group.id}`}
          items={[...rows, ...resetItem(active, `ui2-groupmenu-${group.id}-reset`)]}
          onClose={drop.close}
        />
      )}
    </span>
  )
}

/** Each action with its look (WO-3320): the group's main tools first, then its less used ones, so
 *  trimming takes tools off the end of the group and the main ones never move. */
function withLooks(registry: WorkspaceRegistry, actions: readonly RibbonActionSpec[]): { action: RibbonActionSpec; look: RibbonButtonLook }[] {
  const all = actions.map(action => ({
    action,
    look: ribbonLook(action, action.commandId === undefined ? undefined : registry.commandRegistry.get(action.commandId)),
  }))
  return [...all.filter(a => !a.look.more), ...all.filter(a => a.look.more)]
}

/** The ids of a group's less used tools it can move into its drop-down: none unless it keeps a
 *  main tool in the band (a group of less used tools only stays whole until it folds). */
function lessUsedOf(registry: WorkspaceRegistry, group: RibbonGroupRegistration): readonly string[] {
  const looks = withLooks(registry, group.actions.filter(a => a.form !== 'menu' && a.stack === undefined))
  return looks.some(x => !x.look.more) ? looks.filter(x => x.look.more).map(x => x.action.id) : []
}

function subscribeAvailability(listener: () => void): () => void {
  const offStore = useCamStore.subscribe(listener)
  const offRuntime = subscribeModelRuntime(listener)
  // Speed G7: Simulate's frames finish after the view opens; its playback and Contact read the sim
  const offSim = subscribeSim(listener)
  return () => { offStore(); offRuntime(); offSim() }
}

/** Model picks, cancellation and the simulation publish outside the CAM store. Listen to all owners so a
 *  released tool is clickable again even when no project/store value changed. */
function useAvailabilityKey(registry: WorkspaceRegistry, workspace: Workspace): string {
  const read = () => registry.ribbonGroups(workspace)
    .flatMap(g => g.actions.map(a => (actionOf(registry, a, workspace)?.availability?.ready === false ? '0' : '1'))).join('')
  return useSyncExternalStore(subscribeAvailability, read)
}

export function CommandSearch({ folded }: { folded: boolean }) {
  const t = useText('ui2-shell.wo3285')
  const shell = useText('app-shell-settings-menus')
  const found3373 = useText('ui2-command-search.wo3373')
  const registry = useWorkspaceRegistry()
  const version = useRegistryVersion()
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState(false)
  // WO-3373: the empty search lists the recent commands while the field has focus
  const [focused, setFocused] = useState(false)
  const recentIds = useRecentCommands(s => s.ids)
  const setups = useCamStore(s => s.project.setups)
  const tools = useCamStore(s => s.toolLibrary)
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the registry's version is the change signal
  const places = useMemo(() => registry.ribbonPlaces(), [registry, version])
  const q = query.trim().toLowerCase()
  const found = q === '' ? [] : places.filter(p => resolveMessage(p.action.labelKey).toLowerCase().includes(q) && actionOf(registry, p.action, p.workspace) !== null)
  const recent = q === '' && focused
    ? recentIds.map(id => places.find(p => p.action.id === id)).filter((p): p is typeof places[number] => p !== undefined && actionOf(registry, p.action, p.workspace) !== null)
    : []
  const ops = q === '' ? [] : findOperations({ setups }, q)
  const toolsFound = q === '' ? [] : findTools(tools, q)
  const done = () => { setQuery(''); setExpanded(false); setFocused(false); (document.activeElement as HTMLElement | null)?.blur?.() }
  if (folded && !expanded) {
    return <Button kind="momentary" form="icon" emphasis="ghost" icon="search" testId="ui2-search-fold" label={t('searchCommands')} onPress={() => setExpanded(true)} />
  }
  const commandRow = (p: typeof places[number], prefix: string) => (
    <SearchOption
      key={`${prefix}-${p.action.id}`} testId={`ui2-search-${prefix}-${p.action.id}`}
      label={resolveMessage(p.action.labelKey)}
      place={t('searchPlace', { workspace: shell(TAB_LABEL[p.workspace]), group: resolveMessage(p.group.captionKey) })}
      onPick={() => { useRecentCommands.getState().remember(p.action.id); actionOf(registry, p.action, p.workspace)?.run(); done() }}
    />
  )
  const heading = (key: 'recent' | 'commands' | 'operations' | 'tools') => (
    <li key={`h-${key}`} className="ui2-search-group" role="presentation" data-testid={`ui2-search-group-${key}`}>{found3373(key)}</li>
  )
  const groups = (ops.length > 0 ? 1 : 0) + (toolsFound.length > 0 ? 1 : 0)
  return (
    <div
      className="ui2-search" data-testid="ui2-search"
      onFocus={() => setFocused(true)}
      onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocused(false) }}
    >
      <span className="ui2-search-icon"><Icon id="search" /></span>
      <TextField testId="ui2-search-field" ariaLabel={t('searchCommands')} placeholder={t('searchPlaceholder')} value={query} onChange={setQuery} />
      <kbd className="ui2-search-key" aria-hidden="true">/</kbd>
      {recent.length > 0 && (
        <ul className="ui2-search-results" role="listbox" aria-label={found3373('recent')} data-testid="ui2-search-recent">
          {heading('recent')}
          {recent.map(p => commandRow(p, 'recent'))}
        </ul>
      )}
      {q !== '' && (
        <ul className="ui2-search-results" role="listbox" aria-label={t('searchCommands')}>
          {found.length === 0 && groups === 0 && <li className="ui2-search-none">{t('searchNone', { query })}</li>}
          {found.length > 0 && groups > 0 && heading('commands')}
          {found.map(p => commandRow(p, 'result'))}
          {ops.length > 0 && heading('operations')}
          {ops.map(({ setupId, setupName, op }) => (
            <SearchOption
              key={`op-${op.id}`} testId={`ui2-search-op-${op.id}`} label={op.name}
              place={found3373('inSetup', { setup: setupName })}
              onPick={() => { enterTab('toolpath'); selectOperation(setupId, op.id); done() }}
            />
          ))}
          {toolsFound.length > 0 && heading('tools')}
          {toolsFound.map(tool => (
            <SearchOption
              key={`tool-${tool.id}`} testId={`ui2-search-tool-${tool.id}`}
              label={tool.toolNumber === undefined ? tool.name : `T${tool.toolNumber} · ${tool.name}`}
              place={found3373('toolDiameter', { diameter: units.format('length', tool.diameter, { trim: true }) })}
              onPick={() => { openTool(tool.id); done() }}
            />
          ))}
        </ul>
      )}
    </div>
  )
}

/** One command search result: a listbox option naming the hit and where it lives. Commands,
 *  operations and tools all draw this one row, so the search keeps one button shape. */
function SearchOption({ testId, label, place, onPick }: { testId: string; label: string; place: string; onPick: () => void }) {
  return (
    <li>
      <button type="button" role="option" aria-selected={false} data-testid={testId} onClick={onPick}>
        <span>{label}</span>
        <span className="ui2-search-place">{place}</span>
      </button>
    </li>
  )
}

/** Spec 5.1, for groups drawn from their actions: when the band does not fit, first each group's
 *  less used tools move into its caption drop-down (`trim:<id>`), right to left; then groups fold
 *  right to left (`fold:<id>`), each into one button that opens its actions in a menu. A group with
 *  its own Component folds itself, and a mode's Exit group never folds. While the band fits nothing
 *  changes. The check runs after layout, once a Component's own folding is done; a new width starts
 *  over. */
function useBandFold(band: HTMLDivElement | null, foldable: readonly string[], lessUsed: ReadonlyMap<string, readonly string[]>): ReadonlySet<string> {
  const key = foldable.join('|')
  const [fold, setFold] = useState({ key, count: 0 })
  const count = fold.key === key ? fold.count : 0
  const latest = useRef({ key, count, foldable, lessUsed })
  // Take as many steps as the overflow needs: a trim frees its less used tools' measured width
  // (less a little: its caption may gain the ▾), a fold about half its group's. Each render is
  // committed at once (flushSync), so the band is measured again in the same task and the steps
  // go on until it fits. It reads the latest fold when it runs.
  const fit = useCallback(() => {
    if (band === null) return
    const now = latest.current
    const from = now.count
    let taken = from
    for (;;) {
      const over = band.scrollWidth - band.clientWidth
      if (over <= 1 || taken >= now.foldable.length) {
        // The width estimates above can overshoot (a fold frees more than half a wide group), which
        // left room unused and a group folded that fits (Form's Symmetry at 1680, the owner 11-14). Give
        // back this check's steps, last first, while the band still fits; the first that overflows
        // is taken again, so the band always ends fitting.
        while (over <= 1 && taken > from) {
          const back = taken - 1
          flushSync(() => setFold({ key: now.key, count: back }))
          if (band.scrollWidth - band.clientWidth > 1) {
            const keep = taken
            flushSync(() => setFold({ key: now.key, count: keep }))
            break
          }
          taken = back
        }
        return
      }
      let next = taken
      let freed = 0
      while (next < now.foldable.length && freed < over + TRIM_SLACK) {
        const step = now.foldable[next]
        const id = step.slice(step.indexOf(':') + 1)
        freed += step.startsWith('trim:')
          ? (now.lessUsed.get(id) ?? []).reduce((sum, action) => sum + toolWidth(band, action), 0)
          : (band.querySelector<HTMLElement>(`[data-testid="ui2-group-${id}"]`)?.getBoundingClientRect().width ?? 0) / 2
        next++
      }
      taken = Math.max(next, taken + 1)
      const settled = taken
      flushSync(() => setFold({ key: now.key, count: settled }))
    }
  }, [band])
  useEffect(() => {
    if (band === null || typeof ResizeObserver === 'undefined') return undefined
    // only a new width starts over (folding can change the band's height)
    let width = band.clientWidth
    const observer = new ResizeObserver(() => {
      if (band.clientWidth === width) return
      width = band.clientWidth
      // a new object even at 0, so the band is checked again at its new width; the check runs here,
      // in the same task as the resize's layout and before it paints, so no frame shows the band
      // unfolded and cut off (a check left to the next task let a whole frame, or more on a busy
      // page, paint the reset band overflowing)
      flushSync(() => setFold(f => ({ key: f.key, count: 0 })))
      fit()
    })
    observer.observe(band)
    return () => observer.disconnect()
  }, [band, fit])
  // one check after each other layout, in the next task: by then a Component's own folding (its
  // layout effects climb in sync renders) is done, so plain groups fold only for what is left
  const queued = useRef(false)
  useLayoutEffect(() => {
    latest.current = { key, count, foldable, lessUsed }
    if (band === null || queued.current || count >= foldable.length) return
    queued.current = true
    window.setTimeout(() => {
      queued.current = false
      fit()
    }, 0)
  })
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the ids' key is the change signal
  return useMemo(() => new Set(foldable.slice(0, count)), [key, count])
}

/** Room a trim may not free after all (its caption gains the drop-down's ▾), in px. */
const TRIM_SLACK = 4

/** The room one ribbon tool takes in its group: its width and the column gap after it. */
function toolWidth(band: HTMLElement, actionId: string): number {
  const button = band.querySelector<HTMLElement>(`[data-testid="ui2-ribbon-${actionId}"]`)
  const tools = button?.closest<HTMLElement>('.kit-ribbongroup-tools')
  if (!button || !tools) return 0
  return button.getBoundingClientRect().width + (Number(getComputedStyle(tools).columnGap.replace(/px$/, '')) || 0)
}

/** How long the pointer rests on a folded group before it opens, and how long it may leave
 *  before it closes (it can cross the gap to the menu). */
const HOVER_OPEN_MS = 120
const HOVER_CLOSE_MS = 240

/** A folded group: one button with the group's caption; its actions open in the ribbon drop-down
 *  below it. The drop-down opens when the pointer rests on the button (and stays while the pointer
 *  is on the button or the drop-down), on a press, or from the keyboard; a press while it is open
 *  from hover keeps it open. Its caption-menu tools keep their pins. */
function FoldedGroup({ group, actions, workspace, testId: ownTestId }: { group: RibbonGroupRegistration; actions: readonly RibbonActionSpec[]; workspace: Workspace; testId?: string }) {
  const registry = useWorkspaceRegistry()
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  useRibbonPins(workspace, group.id)
  const timer = useRef<number | undefined>(undefined)
  const viaHover = useRef(false)
  const testId = ownTestId ?? `ui2-group-fold-${group.id}`
  const caption = resolveMessage(group.captionKey)
  // full size like every ribbon tool: the group's first tool's icon over its name
  const icon = withLooks(registry, actions.filter(a => a.form !== 'menu')).find(x => x.look.icon !== undefined)?.look.icon
  const find = () => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`)
  const clear = () => { window.clearTimeout(timer.current); timer.current = undefined }
  useEffect(() => clear, [])
  const hoverInRef = useRef<(e: PointerEvent) => void>(() => {})
  const hoverOutRef = useRef<(e: PointerEvent) => void>(() => {})
  const hoverIn = (e: { pointerType?: string }) => {
    if (e.pointerType === 'touch') return
    clear()
    if (anchor !== null) return
    timer.current = window.setTimeout(() => { viaHover.current = true; setAnchor(find()) }, HOVER_OPEN_MS)
  }
  const hoverOut = (e: { pointerType?: string }) => {
    if (e.pointerType === 'touch') return
    clear()
    if (anchor === null || !viaHover.current) return
    timer.current = window.setTimeout(() => setAnchor(null), HOVER_CLOSE_MS)
  }
  useEffect(() => { hoverInRef.current = hoverIn; hoverOutRef.current = hoverOut })
  // the button is the kit's and the drop-down is the kit menu: the pointer is watched on their elements
  useEffect(() => {
    const els = [find(), anchor === null ? null : document.querySelector<HTMLElement>(`[data-testid="${testId}-menu"]`)]
    const enter = (e: PointerEvent) => hoverInRef.current(e)
    const leave = (e: PointerEvent) => hoverOutRef.current(e)
    // the button is the group grid's own child (no wrapper, or a big button would not span the rows)
    const down = () => { pressedOpen.current = anchorRef.current !== null }
    for (const el of els) { el?.addEventListener('pointerenter', enter); el?.addEventListener('pointerleave', leave) }
    els[0]?.addEventListener('pointerdown', down, true)
    return () => {
      for (const el of els) { el?.removeEventListener('pointerenter', enter); el?.removeEventListener('pointerleave', leave) }
      els[0]?.removeEventListener('pointerdown', down, true)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the test id names the elements
  }, [testId, anchor])
  /** A press on the button while the drop-down is open closes it (outside the menu); its click must
   *  not open it again, unless it was open from hover (the press keeps it). */
  const pressedOpen = useRef(false)
  const anchorRef = useRef<HTMLElement | null>(null)
  useEffect(() => { anchorRef.current = anchor })
  const toggle = () => {
    clear()
    const was = pressedOpen.current
    pressedOpen.current = false
    if (was && !viaHover.current) return
    if (anchor !== null && viaHover.current) { viaHover.current = false; return }
    viaHover.current = false
    setAnchor(a => a ?? find())
  }
  const items = actions.flatMap(a => actionRow(registry, a, workspace, {
    group: a.form === 'menu' ? group.id : undefined,
    band: a.form === 'menu' ? 'menu' : 'band',
    onPick: () => setAnchor(null),
  }) ?? [])
  return (
    <>
      <Button kind="momentary" form="big" icon={icon} testId={testId} label={caption} onPress={toggle} />
      {anchor !== null && (
        <RibbonDropMenu
          anchor={anchor}
          label={caption}
          testId={`${testId}-menu`}
          items={[...items, ...resetItem(workspace, `${testId}-menu-reset`)]}
          onClose={() => { viaHover.current = false; setAnchor(null) }}
        />
      )}
    </>
  )
}

/** The id of a pinned copy of a ribbon tool in the Quick access group (its own test id, so the tool's
 *  own button stays the only one by its id). */
const QUICK_PREFIX = 'quick.'
/** The id of a caption drop-down's tool pinned onto its group's band. */
const PINNED_PREFIX = 'pinned.'
export const QUICK_GROUP_ID = 'quick-access'

/** The workspace's Quick access group: the tools the operator pinned (right-click a ribbon tool:
 *  Pin to Quick access), as full-size buttons after the primary groups. It is an ordinary group, so it
 *  folds first (it is last) and, folded, opens on hover like any other. Null while nothing is pinned. */
function useQuickAccessGroup(registry: WorkspaceRegistry, workspace: Workspace): RibbonGroupRegistration | null {
  const ids = useQuickAccessPins(workspace)
  const version = useRegistryVersion()
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the registry's version is the change signal
  const places = useMemo(() => registry.ribbonPlaces(), [registry, version])
  return useMemo(() => {
    const actions = ids.flatMap((id): RibbonActionSpec[] => {
      const place = places.find(p => p.action.id === id)
      if (place === undefined || place.action.form === 'menu') return []
      return [{ ...place.action, id: `${QUICK_PREFIX}${id}`, form: 'big' }]
    })
    return actions.length === 0 ? null : { id: QUICK_GROUP_ID, workspace, order: Number.MAX_SAFE_INTEGER, captionKey: 'ui2-shell.wo3285:quickAccess', actions }
  }, [ids, places, workspace])
}

/** The ribbon tool under a right-click: its test id names the action (a pinned copy names the tool it
 *  copies). */
function ribbonActionAt(target: EventTarget | null): string | null {
  if (!(target instanceof Element)) return null
  const id = target.closest('[data-testid^="ui2-ribbon-"]')?.getAttribute('data-testid')?.slice('ui2-ribbon-'.length)
  if (id === undefined) return null
  for (const prefix of [QUICK_PREFIX, PINNED_PREFIX]) if (id.startsWith(prefix)) return id.slice(prefix.length)
  return id
}

/** A tab's word while a lane has something open in it ("Editing Sketch 2"), else the tab's own
 *  (WO-3299). Keyed by the registration, so the hook is always the same one. */
function TabWord({ useLabel, fallback }: { useLabel: () => string | null; fallback: string }) {
  return <span>{useLabel() ?? fallback}</span>
}

/** Where a workspace with no ribbon groups mounts its own bar (by portal): in the tab row, or in the
 *  band under it. */
export const TABROW_SLOT_ID = 'ui2-tabrow-slot'
export const BAND_SLOT_ID = 'ui2-band-slot'

/** The four workspace tabs (keys 1 to 4), in the app bar. A tab with two workspaces shows its small mode
 *  switch beside them (not in the compact class, where its number key cycles them) until the Design and
 *  Play lanes fold the modes into one. */
export function WorkspaceTabs() {
  const t = useText('ui2-shell.wo3285')
  const shell = useText('app-shell-settings-menus')
  const registry = useWorkspaceRegistry()
  useRegistryVersion()
  const active = useActiveWorkspaceId()
  const activeTab = tabOf(active)
  return (
    <>
      <div className="ui2-tabs" role="tablist" aria-label={t('workspaces')}>
        {TAB_IDS.map((id, i) => (
          <button
            key={id}
            type="button"
            role="tab"
            className="ui2-tab"
            aria-selected={id === activeTab}
            data-testid={`ui2-tab-${id}`}
            data-key={String(i + 1)}
            onClick={() => enterTab(id)}
          >
            {(() => {
              const lane = TAB_WORKSPACES[id].flatMap(w => registry.tabLabels(w))[0]
              const word = id === 'design' ? t('tabDesign') : shell(TAB_LABEL[id])
              return lane ? <TabWord key={lane.id} useLabel={lane.useLabel} fallback={word} /> : <span>{word}</span>
            })()}
            <kbd className="ui2-tab-key">{i + 1}</kbd>
          </button>
        ))}
      </div>
      {TAB_MODES[activeTab].length > 1 && (
        <div className="ui2-modes" role="group" aria-label={t('tabModes')}>
          {TAB_MODES[activeTab].map(w => (
            <Button key={w} kind="choice" testId={`ui2-mode-${w}`} label={shell(TAB_LABEL[w])} selected={w === active} onSelect={() => enterWorkspace(w)} />
          ))}
        </div>
      )}
    </>
  )
}

export function Ribbon({ active, captions }: { active: WorkspaceId; captions: boolean }) {
  const shell = useText('app-shell-settings-menus')
  const words = useText('ui2-shell.wo3285')
  const registry = useWorkspaceRegistry()
  useRegistryVersion()
  useAvailabilityKey(registry, active)
  const quick = useQuickAccessGroup(registry, active)
  const base = registry.ribbonGroups(active)
  const groups = useMemo(() => (quick === null ? base : [...base, quick]), [base, quick])
  const onContextMenu = useCallback((e: MouseEvent<HTMLElement>) => {
    const actionId = ribbonActionAt(e.target)
    if (actionId !== null && openMenuAt({ kind: 'ribbon-action', workspace: active, actionId }, { x: e.clientX, y: e.clientY })) { e.preventDefault(); e.stopPropagation() }
  }, [active])
  // a mode's Exit group: Exit, then the mode's own exitActions, as big buttons that span the band's
  // rows, so the way back is always whole (WO-3299)
  const modeExits = registry.activeMode(active)?.exitActions ?? []
  const [band, setBand] = useState<HTMLDivElement | null>(null)
  // a kept group (a mode's Finish) and Exit never trim or fold: the way out stays whole
  const plain = groups.filter(g => g.Component === undefined && g.id !== 'exit' && g.keep !== true && g.menu !== true)
  const lessUsed = new Map(plain.map(g => [g.id, lessUsedOf(registry, g)]))
  const steps = useBandFold(band, [
    ...plain.filter(g => (lessUsed.get(g.id) ?? []).length > 0).reverse().map(g => `trim:${g.id}`),
    ...[...plain].reverse().map(g => `fold:${g.id}`),
  ], lessUsed)
  // a menu group (Form's Shape and Build) is always drawn folded: one button that opens its tools
  const menus = groups.filter(g => g.menu === true && g.Component === undefined).map(g => g.id).join('|')
  const folded = useMemo(() => new Set([...menus.split('|').filter(id => id !== ''),
    ...[...steps].filter(s => s.startsWith('fold:')).map(s => s.slice(5))]), [steps, menus])
  return (
    <div className="ui2-ribbon" role="region" aria-label={words('ribbon')} data-ui2-card="ribbon" data-ui2-chrome="" data-testid="ui2-ribbon" data-captions={captions} data-bare={groups.length === 0}>
      {/* a workspace with no groups may put its own bar here or in the band below (Control's machine
          bar, WO-3298); both stay empty, and take no room, otherwise */}
      <div className="ui2-tabrow">
        <div className="ui2-tabrow-slot" id={TABROW_SLOT_ID} data-testid="ui2-tabrow-slot" />
      </div>
      {groups.length === 0 && <div className="ui2-band-slot" id={BAND_SLOT_ID} data-testid="ui2-band-slot" />}
      {groups.length > 0 && <div ref={setBand} className="ui2-band" role="toolbar" aria-label={shell(TAB_LABEL[active])} onContextMenu={onContextMenu}>
        {groups.map(g => (g.Component === undefined && g.id !== 'exit' && !folded.has(g.id)
          ? <BandGroup key={g.id} group={g} registry={registry} active={active} captions={captions} trimmed={steps.has(`trim:${g.id}`)} />
          : (
            <RibbonGroup key={g.id} caption={resolveMessage(g.captionKey)} testId={`ui2-group-${g.id}`} folded={folded.has(g.id)}>
              {g.Component !== undefined ? <g.Component /> : folded.has(g.id) ? <FoldedGroup group={g} actions={g.actions} workspace={active} /> : [...g.actions, ...modeExits].map(a => {
                const act = actionOf(registry, a, active)
                if (act === null) return null
                // the band's own picture for the command (Finish Form's), as its tool groups draw it
                const icon = ribbonLook(a, a.commandId === undefined ? undefined : registry.commandRegistry.get(a.commandId)).icon ?? act.icon
                return <Button key={a.id} kind="momentary" form="big" icon={icon} testId={`ui2-ribbon-${a.id}`} {...bandWords(a)} availability={act.availability} commandId={a.commandId} onPress={act.run} />
              })}
            </RibbonGroup>
          )))}
      </div>}
    </div>
  )
}
