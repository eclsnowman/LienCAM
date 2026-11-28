// WO-3299: the Sketch ribbon's groups. They only lay buttons out (split buttons per family, the
// constraints' menu, which tool is lit, folding); every button runs a command-registry command
// from ./commands and shows that command's availability (M2-PLAN standard 6). The commands work on
// the active session through the shared sketcher engine or that host's overlay port, so a CAM
// sketch and a sketch on a model plane or face get the same buttons doing the same thing.
//
// The groups are the M1 picture's: Create, Modify, Constrain and Exit, each with the picture's
// buttons, every one full size (icon over label, 11-01: no stacked mini buttons), and every
// other tool in the group's caption menu (the caption's ▾). When the band does not fit, spec 5.1
// folds it one step at a time: first a group's less used tools (the M1 picture's small ones) move
// into its caption menu, right to left, then whole groups fold to one button with a menu, right to
// left. No button ever shrinks. Exit never folds.
// Ribbon drop-downs (10-31): every drop-down (caption, family ▾, folded group) is the shared
// ribbon drop-down (../ribbon-menu): the kit menu with an icon on every row, a short hover line, a
// pin that puts the tool on its group here, Reset pins, and no scroll bar.
import {
  useEffect, useLayoutEffect, useRef, useSyncExternalStore,
  type ReactNode, type RefObject,
} from 'react'
import { Button } from '../../components/kit'
import type { CommandId, Workspace } from '../../commands/types'
import { resolveMessage } from '../../notices'
import type { MessageKey } from '../../notices/types'
import { useSketcherTool } from '../../lib/sketch/sketcher'
import type { SketchToolId } from '../../lib/sketch/tools/toolMachine'
import {
  CONSTRAINTS_IN_MENU, CONSTRAINTS_ON_RIBBON, CREATE_BIG, CREATE_MENU, CREATE_SMALL, DIMENSION_TOOL, MODIFY_BIG, MODIFY_MENU, MODIFY_SMALL, PROJECT_TOOL,
  PATTERN_FAMILY, familyOf, type SketchTool, type ToolFamily,
} from './tools'
import { CMD, constraintCommand, imageInsertFor, toolCommand } from './commands'
import { useHostCommandsVersion, useSketchView } from './session'
import { useRegistryVersion, useWorkspaceRegistry } from '../registry'
import { RibbonDropMenu, useDropMenu } from '../ribbon-menu/RibbonDropMenu'
import { commandRow, pinFor, resetItem } from '../ribbon-menu/menuItems'
import { useRibbonPins, useRibbonPinsVersion } from '../ribbon-menu/ribbonPins'

const own = (key: string, params?: Record<string, string>) => resolveMessage(`ui2-sketch.wo3299:${key}` as MessageKey, params)
const wb = (key: string) => `sketch-and-model-workbench:${key}` as MessageKey

/** The family's last pick, so the split button's face arms what the operator chose last. */
const lastPick = new Map<string, SketchToolId>()


// ---------------------------------------------------------------------------------------- folding

type GroupKey = 'create' | 'modify' | 'constrain'

/** Spec 5.1 folding order, one step at a time: less used tools into the caption menu right to left,
 *  then groups fold right to left. Exit is not listed: it never folds. */
const FOLD_STEPS: readonly (readonly ['trim' | 'fold', GroupKey])[] = [
  ['trim', 'constrain'], ['trim', 'modify'], ['trim', 'create'],
  ['fold', 'constrain'], ['fold', 'modify'], ['fold', 'create'],
]

const fold = { level: 0, version: 0, bandWidth: -1, rows: 3, listeners: new Set<() => void>() }

/** Rows of small buttons a group holds: three, or two when the 20 px touch floor after interface
 *  scale is taller than the kit's small height (below 100 %) or the band is the short one, so the
 *  rows and the caption still fit the band. */
function rowsFor(band: HTMLElement): number {
  const root = band.closest<HTMLElement>('[data-ui2]')
  const scale = root === null ? 1 : Number(getComputedStyle(root).getPropertyValue('--ui2-scale')) || 1
  // the short band (captions hidden) keeps the caption's ▾ under two rows
  const short = band.closest('[data-captions="false"]') !== null
  return scale < 1 || short ? 2 : 3
}
function setFoldLevel(level: number): void {
  fold.level = level
  fold.version++
  for (const l of fold.listeners) l()
}
const subscribeFold = (l: () => void) => { fold.listeners.add(l); return () => { fold.listeners.delete(l) } }
const foldVersion = () => fold.version

function useFoldStep(key: GroupKey): { trimmed: boolean; folded: boolean; rows: number } {
  useSyncExternalStore(subscribeFold, foldVersion)
  const applied = FOLD_STEPS.slice(0, fold.level)
  return {
    rows: fold.rows,
    trimmed: applied.some(([step, k]) => step === 'trim' && k === key),
    folded: applied.some(([step, k]) => step === 'fold' && k === key),
  }
}

const bandOf = (el: Element | null) => el?.closest<HTMLElement>('[role="toolbar"]') ?? null

/** Mounted once (in Create, which every Sketch ribbon has): after each render it folds one more
 *  step while the band overflows; a new band width starts again from no folding. */
function useRibbonFit(anchor: RefObject<HTMLElement | null>): void {
  useSyncExternalStore(subscribeFold, foldVersion)
  // the session's buttons come and go with the selection and host: re-check on those too
  useSketchView()
  useHostCommandsVersion()
  useLayoutEffect(() => {
    const band = bandOf(anchor.current)
    if (band === null) return
    if (band.clientWidth !== fold.bandWidth) {
      fold.bandWidth = band.clientWidth
      const rows = rowsFor(band)
      if (fold.level !== 0 || rows !== fold.rows) { fold.rows = rows; setFoldLevel(0); return }
    }
    if (band.scrollWidth > band.clientWidth + 1 && fold.level < FOLD_STEPS.length) setFoldLevel(fold.level + 1)
  })
  useEffect(() => {
    const band = bandOf(anchor.current)
    if (band === null || typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(() => { if (band.clientWidth !== fold.bandWidth) setFoldLevel(0) })
    observer.observe(band)
    return () => observer.disconnect()
  }, [anchor])
}

// ------------------------------------------------------------------------------------------ menus

/** The Sketch ribbon's pins: one list wherever the Sketch ribbon shows (Sketch tab, block edit, a
 *  model face), by group. */
const PIN_SCOPE = 'sketch'

/** One row of a Sketch drop-down: a command, with the heading of the band it starts. */
interface MenuEntry {
  readonly cmd: CommandId
  readonly testId: string
  readonly band?: string
  readonly caption?: string
  readonly icon?: string
  /** Remembers a family's pick. */
  readonly before?: () => void
}

const toolEntry = (t: SketchTool, family?: ToolFamily, band?: string): MenuEntry => ({
  cmd: toolCommand(t.id), testId: `sketch-tool-${t.id}`, band, icon: t.icon ?? family?.icon,
  before: family === undefined ? undefined : () => lastPick.set(family.id, t.id),
})
const familyEntries = (families: readonly ToolFamily[], band?: string): MenuEntry[] => families.flatMap(f => f.tools.map(t => toolEntry(t, f, band)))

/** A Sketch drop-down under `anchor`: its rows from the command registry (icon, name, hover line,
 *  the reason when it cannot run, the armed tool lit), a pin on each row of `pinnable` that puts the
 *  tool in group `group` of the band, and Reset pins while anything is pinned. */
function SketchMenu({ anchor, label, testId, entries, group, pinnable, onClose }: {
  anchor: HTMLElement
  label: string
  testId: string
  entries: readonly MenuEntry[]
  group: GroupKey
  pinnable: (e: MenuEntry) => boolean
  onClose(): void
}) {
  const registry = useWorkspaceRegistry()
  useRegistryVersion()
  const view = useSketchView()
  useSketcherTool(s => s)
  useHostCommandsVersion()
  useRibbonPinsVersion()
  const ctx = { workspace: (view?.host === 'model' ? 'model' : 'sketch') as Workspace }
  const rows = entries.flatMap(e => {
    const row = commandRow(registry.commandRegistry, e.cmd, ctx, {
      id: e.testId, testId: e.testId, band: e.band, caption: e.caption, icon: e.icon, before: e.before,
      pin: pinnable(e) ? pinFor(PIN_SCOPE, group, e.cmd) : undefined,
    })
    return row === null ? [] : [row]
  })
  return <RibbonDropMenu anchor={anchor} label={label} testId={testId} items={[...rows, ...resetItem(PIN_SCOPE, `${testId}-reset`)]} onClose={onClose} />
}

/** The tools pinned onto a group from its drop-downs, as full-size buttons after the group's own. */
function PinnedTools({ group }: { group: GroupKey }) {
  const ids = useRibbonPins(PIN_SCOPE, group)
  return <>{ids.map(id => <CommandButton key={id} id={id as CommandId} form="big" testId={`sketch-pinned-${id}`} />)}</>
}

// ---------------------------------------------------------------------------------------- buttons

interface CommandButtonProps {
  readonly id: CommandId
  readonly testId: string
  readonly form?: 'big' | 'small' | 'text'
  /** Layout overrides: a split button's face shows its family's name and lights for any member. */
  readonly label?: string
  /** null: no icon (a menu row) */
  readonly icon?: string | null
  readonly lit?: boolean
  /** Runs before the command (a menu pick remembers itself and closes the menu). */
  readonly before?: () => void
  /** Step 1 (c): the kit emphasis (Finish is primary; Cancel is a plain button, Architect order B 11-03) and a hover line saying what it does. */
  readonly emphasis?: 'primary' | 'danger'
  readonly hint?: string
}

/** One ribbon button for one registered command: its kind, label, icon, lamp and availability are
 *  the command's; the press runs it through the registry. A command nobody registered is not drawn. */
function CommandButton({ id, testId, form = 'big', label, icon, lit, before, emphasis, hint }: CommandButtonProps) {
  const registry = useWorkspaceRegistry()
  useRegistryVersion()
  // the commands read the session, the tool engine and the hosts' published commands
  const view = useSketchView()
  useSketcherTool(s => s)
  useHostCommandsVersion()
  const spec = registry.commandRegistry.get(id)
  if (spec === undefined) return null
  const ctx = { workspace: (view?.host === 'model' ? 'model' : 'sketch') as Workspace }
  const run = () => { before?.(); void registry.commandRegistry.run(id, ctx) }
  const base = {
    form,
    testId,
    commandId: id,
    label: label ?? resolveMessage(spec.labelKey),
    icon: icon === null ? undefined : icon ?? spec.icon,
    availability: spec.availability(ctx),
    ...(emphasis === undefined ? {} : { emphasis }),
    ...(hint === undefined ? {} : { hint }),
  }
  const on = lit ?? spec.isOn?.(ctx) ?? false
  switch (spec.kind) {
    case 'choice': return <Button {...base} kind="choice" selected={on} onSelect={run} />
    case 'latched': return <Button {...base} kind="latched" on={on} onToggle={run} />
    default: return <Button {...base} kind="momentary" onPress={run} />
  }
}

/** A split button: the face arms the family's current tool, the ▾ lists every member (each but the
 *  face's own can be pinned onto the group). */
function FamilyButton({ family, plain = false, group = 'create' }: { family: ToolFamily; plain?: boolean; group?: GroupKey }) {
  const armed = useSketcherTool(s => s.tool)
  const wrap = useRef<HTMLSpanElement>(null)
  const drop = useDropMenu()
  const name = resolveMessage(family.labelKey)
  // plain: the M1 picture's less used tools carry no ▾; their other members are in the caption menu
  const single = family.tools.length === 1 || plain
  const current = family.tools.find(t => t.id === armed)
    ?? family.tools.find(t => t.id === lastPick.get(family.id))
    ?? family.tools[0]
  const first = toolCommand(family.tools[0].id)
  return (
    <span ref={wrap} className="ui2-sketch-split" data-testid={`sketch-family-${family.id}`} data-big="true" data-current={current.id} {...drop.wrapProps}>
      <CommandButton
        id={toolCommand(current.id)}
        form="big"
        icon={family.icon}
        testId={single ? `sketch-tool-${current.id}` : `sketch-family-${family.id}-face`}
        label={family.tools.length === 1 || family.big === true || plain ? name : resolveMessage(current.labelKey)}
        lit={family.tools.some(t => t.id === armed)}
      />
      {!single && (
        <Button kind="momentary" form="icon" testId={`sketch-family-${family.id}-more`} label={own('moreTools', { family: name })} onPress={() => drop.toggle(wrap.current)} />
      )}
      {!single && drop.anchor !== null && (
        <SketchMenu
          anchor={drop.anchor}
          label={name}
          testId={`sketch-family-${family.id}-menu`}
          entries={familyEntries([family])}
          group={group}
          pinnable={e => e.cmd !== first}
          onClose={drop.close}
        />
      )}
    </span>
  )
}

const ToolButton = ({ id, form = 'big' }: { id: SketchToolId; form?: 'big' | 'small' }) => (
  <CommandButton id={toolCommand(id)} form={form} testId={`sketch-tool-${id}`} />
)

// ----------------------------------------------------------------------------------------- groups

/** A group's buttons in the kit grid, the tools pinned onto it, and its caption drop-down (the
 *  caption's ▾: every tool the grid does not show, each with a pin), or, folded, one button (first
 *  icon, the group's name) whose drop-down holds them all. Trimmed, its less used tools leave the
 *  grid for the top of the caption drop-down. */
function Group({ k, captionKey, icon, fit, band, less, menu, lessTools, children }: {
  k: GroupKey
  captionKey: MessageKey
  icon?: string
  fit?: boolean
  /** The grid's own tools, as rows of the folded drop-down. */
  band: readonly MenuEntry[]
  /** The less used tools' rows: in the caption drop-down while the group is trimmed. */
  less: readonly MenuEntry[]
  /** The caption drop-down's rows. */
  menu: readonly MenuEntry[]
  /** The less used tools' buttons, after the main ones while the band has room. */
  lessTools: ReactNode
  children: ReactNode
}) {
  const { trimmed, folded, rows } = useFoldStep(k)
  const caps = trimmed ? [...less, ...menu.map(e => ({ ...e, band: e.band ?? 'menu' }))] : menu
  const anchor = useRef<HTMLDivElement>(null)
  const foldWrap = useRef<HTMLSpanElement>(null)
  const capWrap = useRef<HTMLSpanElement>(null)
  const foldDrop = useDropMenu()
  const capDrop = useDropMenu()
  const caption = resolveMessage(captionKey)
  const inMenu = new Set(menu.map(e => e.cmd))
  return (
    <div ref={anchor} className="ui2-sketch-group" data-testid={`sketch-group-${k}`} data-trimmed={trimmed} data-folded={folded} data-rows={rows}>
      {fit === true && <FitWatch anchor={anchor} />}
      {folded ? (
        <span ref={foldWrap} className="ui2-sketch-fold" {...foldDrop.wrapProps}>
          <Button kind="momentary" form="big" icon={icon} testId={`sketch-group-${k}-fold`} label={caption} onPress={() => foldDrop.toggle(foldWrap.current)} />
          {foldDrop.anchor !== null && (
            <SketchMenu
              anchor={foldDrop.anchor}
              label={caption}
              testId={`sketch-group-${k}-menu`}
              entries={[...band.map(e => ({ ...e, band: 'band' })), ...menu.map(e => ({ ...e, band: e.band ?? 'menu' }))]}
              group={k}
              pinnable={e => inMenu.has(e.cmd)}
              onClose={foldDrop.close}
            />
          )}
        </span>
      ) : <>{children}{!trimmed && lessTools}<PinnedTools group={k} /></>}
      {!folded && caps.length > 0 && (
        <span ref={capWrap} className="ui2-sketch-caption" {...capDrop.wrapProps}>
          <Button kind="momentary" form="text" testId={`sketch-group-${k}-caption`} label={caption} onPress={() => capDrop.toggle(capWrap.current)} />
          {capDrop.anchor !== null && (
            <SketchMenu
              anchor={capDrop.anchor}
              label={caption}
              testId={`sketch-group-${k}-caption-menu`}
              entries={caps}
              group={k}
              pinnable={e => inMenu.has(e.cmd)}
              onClose={capDrop.close}
            />
          )}
        </span>
      )}
    </div>
  )
}

function FitWatch({ anchor }: { anchor: RefObject<HTMLElement | null> }) {
  useRibbonFit(anchor)
  return null
}

const family = (f: ToolFamily, plain?: boolean, group?: GroupKey) => <FamilyButton key={f.id} family={f} plain={plain} group={group} />

const cmdEntry = (cmd: CommandId, testId: string, band?: string, caption?: string): MenuEntry => ({ cmd, testId, band, caption })

/** Create, as the M1 picture: Line, Rectangle, Circle and Arc big; Spline, Polygon and Slot, then
 *  Text, Point and Offset small. The drop-down: every other drawing tool, then Insert (Project, Image). */
export function CreateGroup() {
  const view = useSketchView()
  useHostCommandsVersion()
  const insert = own('insert')
  const menu: MenuEntry[] = [
    ...familyEntries(CREATE_MENU).filter(e => !CREATE_SMALL.some(f => toolCommand(f.tools[0].id) === e.cmd)),
    { ...toolEntry(PROJECT_TOOL, undefined, 'insert'), caption: insert },
    // a model session whose page has not offered image insert keeps its own rail's button
    ...(imageInsertFor(view?.host ?? null) !== undefined ? [cmdEntry(CMD.image, 'sketch-insert-image', 'insert')] : []),
  ]
  return (
    <Group
      k="create"
      captionKey={wb('SketchToolbox.create')}
      icon="line"
      fit
      band={familyEntries([...CREATE_BIG, ...CREATE_SMALL])}
      less={familyEntries(CREATE_SMALL)}
      menu={menu}
      lessTools={CREATE_SMALL.map(f => family(f, true))}
    >
      {CREATE_BIG.map(f => family(f))}
    </Group>
  )
}

/** Modify, as the M1 picture: Trim and Fillet big; Extend, Chamfer and Mirror, then Move, Rotate
 *  and Pattern. The drop-down: Split, Scale, the pattern kinds and Delete. */
export function ModifyGroup() {
  return (
    <Group
      k="modify"
      captionKey={wb('SketchToolbox.modify')}
      icon="trim"
      band={[...MODIFY_BIG.map(t => toolEntry(t)), ...familyEntries(MODIFY_SMALL.filter(f => f !== PATTERN_FAMILY))]}
      less={familyEntries(MODIFY_SMALL.filter(f => f !== PATTERN_FAMILY))}
      lessTools={MODIFY_SMALL.map(f => family(f, true, 'modify'))}
      menu={[
        ...MODIFY_MENU.map(t => toolEntry(t, familyOf(t.id))),
        // review B-16: Construction moved to the Constrain group's buttons
        cmdEntry(CMD.delete, 'sketch-delete'),
      ]}
    >
      {MODIFY_BIG.map(t => <ToolButton key={t.id} id={t.id} form="big" />)}
    </Group>
  )
}

/** Constrain: Dimension big; review B-16: Coincident, Horizontal and Vertical, then Equal, Tangent
 *  and Construction (they were in menus: Horizontal and Vertical in the group's, Construction in
 *  Modify's). The drop-down: the other constraints, Reference, Pierce (model sketches), Glyphs and
 *  Measure. */
export function ConstrainGroup() {
  const view = useSketchView()
  const shown = [
    ...CONSTRAINTS_ON_RIBBON.map(c => cmdEntry(constraintCommand(c.kind), `sketch-constraint-${c.kind}`)),
    cmdEntry(CMD.construction, 'sketch-construction'),
  ]
  return (
    <Group
      k="constrain"
      captionKey={ownKey('constrain')}
      icon="dimension"
      band={[toolEntry(DIMENSION_TOOL), ...shown]}
      less={shown}
      lessTools={[
        ...CONSTRAINTS_ON_RIBBON.map(c => <CommandButton key={c.kind} id={constraintCommand(c.kind)} testId={`sketch-constraint-${c.kind}`} />),
        <CommandButton key="construction" id={CMD.construction} testId="sketch-construction" />,
      ]}
      menu={[
        ...CONSTRAINTS_IN_MENU.map(c => cmdEntry(constraintCommand(c.kind), `sketch-constraint-${c.kind}`)),
        cmdEntry(CMD.reference, 'sketch-reference', 'more'),
        // Pierce projects a model edge through the sketch plane: model sketches only
        ...(view?.host === 'model' ? [cmdEntry(CMD.pierce, 'sketch-pierce', 'more')] : []),
        cmdEntry(CMD.glyphs, 'sketch-glyphs', 'more'),
        cmdEntry(CMD.measure, 'sketch-measure', 'more'),
      ]}
    >
      <ToolButton id={DIMENSION_TOOL.id} form="big" />
    </Group>
  )
}

/** Insert (owner 11-05: "I see no way to add an image as reference in a sketch"): Project and Image
 *  on the band, never folded; both stay in Create's drop-down too. Image only where the host can
 *  insert a picture. */
export function InsertGroup() {
  const view = useSketchView()
  useHostCommandsVersion()
  if (view === null) return null
  return (
    <div className="ui2-sketch-group ui2-sketch-insert" data-testid="sketch-group-insert">
      <ToolButton id={PROJECT_TOOL.id} form="big" />
      {imageInsertFor(view.host) !== undefined && <CommandButton id={CMD.image} form="big" testId="sketch-image" />}
    </div>
  )
}

function ownKey(key: string): MessageKey {
  return `ui2-sketch.wo3299:${key}` as MessageKey
}
