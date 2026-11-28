// WO-3306 (UI M2 Wave 2 seam): the workspace registry contract. A lane adds to the New UI shell
// from its own folder by exporting one `registration` (a WorkspaceRegistration) from
// `src/ui2/<folder>/registration.ts` or `.tsx`; the shell collects every such file and reads only
// the registry, so no lane edits a shared shell file. A slot nobody registered keeps today's
// hosted panel. After this lands, only the Wave 0 owner changes this file (one-line requests on
// the PR).
import type { ComponentType } from 'react'
import type { Availability, CommandContext, CommandId, CommandRegistry, CommandSpec, IconId, Workspace } from '../../commands/types'
import type { ProjectObjectRef } from '../../types/beds'
import type { CardAction, PillProps } from '../../components/kit'
import type { useCamStore } from '../../store'
import type { MessageKey } from '../../notices/types'

export type { Workspace }

/** Who registered a thing: the lane's folder name under src/ui2/ ('setup', 'toolpath'), or 'shell'. */
export type OwnerId = string

/** The workspaces a registration appears in: one, several, or every one. 'design' is both of the
 *  Design tab's workspaces (Sketch and Model). */
export type ScopeItem = Workspace | 'design'
export type RegistryScope = ScopeItem | readonly ScopeItem[] | 'all'

/** The store, read by selectors: a Show row's lamp, a Properties card's selection test. */
export type RegistryState = ReturnType<typeof useCamStore.getState>

/** One button in a ribbon group. It runs a command by id (the way across lanes, W1-E) or a plain
 *  `run`; with `commandId` the command's availability() draws the button's unavailable look. A
 *  `commandId` nobody has registered (its lane has not landed) falls back to `run`; with no `run`
 *  either the button is not drawn. */
export interface RibbonActionSpec {
  readonly id: string
  readonly labelKey: MessageKey
  /** The owner's rule (11-02): no ribbon label wraps. A long name gives a one-line short form for the
   *  band's button; the full name stays its hover tip, its drop-down row and search. */
  readonly shortLabelKey?: MessageKey
  readonly commandId?: `${string}.${string}`
  run?(): void
  /** WO-3320: the button's icon; else the shell's look table (../shell/ribbonLook.ts), else its
   *  command's icon. An id outside the icon set is passed over. */
  readonly icon?: IconId
  /** WO-3320 (spec 6.2): big (icon over the label, spans the band) or small (icon left of the
   *  label, three to a column); else the shell's look table, else big. WO-3294: 'menu' puts the
   *  action in the group caption's ▾ menu instead of the band. */
  readonly form?: 'big' | 'small' | 'menu'
  /** The owner 11-14 (a narrower Form ribbon): the group's actions that share a stack id draw as one
   *  drop-down button in the band, with the stack's first tool's icon and name and a ▾; it opens
   *  the stack's tools. A stacked tool is never trimmed on its own. */
  readonly stack?: string
  /** M3 B8: what a press does now, when that depends on the selection (the button's tooltip). */
  hint?(): MessageKey
}

/** A group of tools in the ribbon band. `order` sorts groups across lanes (lower first; ties keep
 *  registration order). A group with `mode` shows only while that mode is active, and while a mode
 *  is active only its groups and the Exit group show. `replaces` names a group of the shell's own
 *  table (owner 'shell') that this group takes over; it is the only way to take a group over. */
export interface RibbonGroupRegistration {
  readonly id: string
  readonly workspace: RegistryScope
  readonly order: number
  readonly captionKey: MessageKey
  readonly actions: readonly RibbonActionSpec[]
  readonly mode?: string
  readonly replaces?: string
  /** Never trimmed or folded when the band runs out of room, like the Exit group: a mode's Finish
   *  (Form's Finish Form, Relief's Apply) must stay one press away at every window size. */
  readonly keep?: boolean
  /** Always drawn as one menu button (the folded look: its first tool's icon over its caption ▾),
   *  for tools used once per piece of work (Form's Shape and Build, the owner 11-14), so the band stays
   *  narrow. Its tools stay one click into the menu and in command search. */
  readonly menu?: boolean
  /** WO-3299 (R1): drawn inside the group in place of `actions` (split buttons, latched tools, a
   *  menu); layout only, every button runs a registered command. `actions` still lists the
   *  group's commands for command search. */
  readonly Component?: ComponentType
}

/** A mode of one workspace (Form, Relief and Drawing in Model; Nest in Setup): its own ribbon
 *  groups (groups that name its id in `mode`) and an Exit that returns to the workspace's own
 *  ribbon. Lanes enter and leave through `registry.enterMode(id)` / `registry.exitMode(workspace)`. */
export interface ModeRegistration {
  readonly id: string
  readonly workspace: Workspace
  readonly labelKey: MessageKey
  readonly exitLabelKey: MessageKey
  /** WO-3383: the Exit button's icon, in the register of the band it sits in (spec 8.0); default 'mode-exit'. */
  readonly exitIcon?: string
  onExit?(): void
  /** WO-3299 (R2): more buttons in the mode's Exit group, after Exit (Cancel beside Finish). */
  readonly exitActions?: readonly RibbonActionSpec[]
  /** Spec 6.2 (C2 ruling): the mode's Finish (Form's Finish Form, Relief's Apply), first in its Exit
   *  group, before Exit: one group captioned "Exit" at the right end of the band. */
  readonly finishActions?: readonly RibbonActionSpec[]
  /** One Finish (the owner 11-05): the mode's Properties card carries its Finish and Cancel, so the
   *  ribbon draws no Exit group for it. Esc still cancels. */
  readonly cardExit?: boolean
}

/** A section of the Browser card, in `order`. Once a workspace has any section registered the
 *  sections replace its hosted Browser panel. */
export interface BrowserSectionRegistration {
  readonly id: string
  readonly workspace: RegistryScope
  readonly order: number
  readonly titleKey: MessageKey
  readonly Component: ComponentType
  /** 'header': the section is the Browser card's header instead of a body section: its title is
   *  the card's title and its Component draws the header tools (the lowest `order` wins). */
  readonly placement?: 'header'
  /** WO-3299: a header section's live title (the open sketch's name); a hook the shell calls in
   *  the card. Without it the title is `titleKey`'s words. */
  readonly useTitle?: () => string
}

/** The Browser card's header for one workspace (Model: the model's name, with search and add), in
 *  place of the shell's word "Browser". One per workspace. `Title` draws in the title's place (the
 *  card's accessible name stays `titleKey`); `Actions` draws the header's icon buttons; `Below`
 *  draws under the header, above the sections (a search field the header opened). */
export interface BrowserHeaderRegistration {
  readonly id: string
  readonly workspace: RegistryScope
  readonly titleKey: MessageKey
  readonly Title: ComponentType
  readonly Actions?: ComponentType
  readonly Below?: ComponentType
}

/** The Properties card for one selection kind of a workspace. `kind` is unique per workspace;
 *  `matches` reads the store; with several matching, the lowest `order` wins. A selection no card
 *  matches keeps today's hosted Properties panel. */
export interface PropertiesCardRegistration {
  readonly id: string
  readonly workspace: RegistryScope
  readonly kind: string
  readonly order: number
  readonly titleKey?: MessageKey
  /** The card draws its own header (its name, state, menu and close, as M1 draws a Properties
   *  card), so the shell shows it without the slot's "Properties" frame. */
  readonly ownHeader?: boolean
  /** The card header's icon (an icon id of the icon set). */
  readonly icon?: IconId
  /** A hook the shell calls while this card is the one shown: the header's status pill and the
   *  footer's ghost and primary actions (spec 6.3). Called the same way on every render. */
  useChrome?(): PropertiesCardChrome
  matches(state: RegistryState): boolean
  readonly Component: ComponentType
  /** 'own': the Component draws the whole card (its kit Card with header pill, menu, close and
   *  footer) in place of the shell's titled Card. */
  readonly frame?: 'own'
}

/** What a Properties card puts in its frame beside its body. */
export interface PropertiesCardChrome {
  readonly status?: PillProps
  readonly footer?: { readonly ghost?: CardAction; readonly primary?: CardAction }
}

/** Something drawn over the clear view, beside the View cube (left), the Show card (right), at
 *  the top centre (the one prompt bar, spec 9), or straight on the view's overlay layer, placing
 *  itself (`view`: the view toolbar at the bottom centre, a prompt at the top). */
export type OverlayPlacement = 'left' | 'right' | 'top' | 'view'

export interface ViewOverlayRegistration {
  readonly id: string
  readonly workspace: RegistryScope
  readonly order: number
  readonly placement: OverlayPlacement
  readonly Component: ComponentType
}

/** A row of the Show card. `isOn` reads the store; `toggle` flips it. */
export interface ShowRowRegistration {
  readonly id: string
  readonly workspace: RegistryScope
  readonly order: number
  readonly labelKey: MessageKey
  /** A colour key for the row (a CSS custom property name from tokens.ts). */
  readonly swatchVar?: `--${string}`
  /** The heading the row sits under: 'view' lists what is in the view, 'moves' the toolpath moves
   *  (folded into one row that counts the ones that are on), 'more' a fold-out row below them. */
  readonly group?: 'view' | 'moves' | 'more'
  /** A 'more' row: what opens under it (height planes, section view). Its row has no eye. */
  readonly Fold?: ComponentType
  /** M3 B12: the 'more' row starts open (Simulate's settings, which the old panel always showed). */
  readonly foldOpen?: boolean
  /** The row checkbox enables its controls directly, without a disclosure button. */
  readonly toggleFold?: boolean
  /** Drawn after the row's label, before its eye (the grid's spacing). */
  readonly After?: ComponentType
  /** A row whose lamp reads something besides the cam store (the Model port, ui prefs): the card
   *  calls `notify` when that changes, so it reads the lamp again. Returns the undo. */
  subscribe?(notify: () => void): () => void
  /** The row is drawn only while this is true (default: always). */
  present?(state: RegistryState): boolean
  isOn(state: RegistryState): boolean
  toggle(): void
}

/** The ids of today's hosted windows (src/ui2/shell/hosts.tsx WindowHosts). A window registration
 *  names one in `replaces` to take it over; the hosted one then stops mounting. */
export const HOSTED_WINDOW_IDS = [
  'setup', 'machine-library', 'tool-library', 'new-operation', 'sketch-entry', 'model-entry', 'settings',
  'export', 'help', 'about', 'post-process', 'nest', 'project-startup', 'guided-setup', 'boolean-mesh',
  'mesh-viewer', 'confirm', 'multi-body-import', 'import-stock-choice', 'tooltip',
] as const
export type HostedWindowId = (typeof HOSTED_WINDOW_IDS)[number]

/** A window mounted once at the root of the New UI; it decides for itself when it is open. */
export interface WindowRegistration {
  readonly id: string
  readonly Component: ComponentType
  readonly replaces?: HostedWindowId
}

/** An item in the app bar: `status` beside the machine pill, `actions` among the window buttons. */
export interface AppBarItemRegistration {
  readonly id: string
  readonly order: number
  readonly area: 'status' | 'actions'
  readonly Component: ComponentType
}

/** An item in the console strip, beside today's console. */
export interface StripItemRegistration {
  readonly id: string
  readonly workspace: RegistryScope
  readonly order: number
  readonly Component: ComponentType
}

/** WO-3299: a workspace tab's label while a lane has something open in it ("Editing Sketch 2").
 *  `useLabel` is a hook; null keeps the tab's own word. The lowest order is the one asked. */
export interface TabLabelRegistration {
  readonly id: string
  readonly workspace: Workspace
  readonly order: number
  readonly useLabel: () => string | null
}

/** M3 (B3): what a right-click menu is about: an object of the project tree (a row, or the thing
 *  under the cursor in the 3D view), a ribbon button (its menu pins it to Quick access), or the 3D
 *  view itself (a right-click over empty space: the camera and what the view shows). */
export type MenuTarget =
  | ProjectObjectRef
  | { readonly kind: 'ribbon-action'; readonly workspace: Workspace; readonly actionId: string }
  | { readonly kind: 'view' }
  // M3 B1: a part folder of the Parts list, and the Parts list itself (its caption: New folder)
  | { readonly kind: 'part-folder'; readonly folderId: string }
  | { readonly kind: 'parts-section' }
  // M3 B1: a 2D part's layer, and one loop of it
  | { readonly kind: 'part-layer'; readonly geometryId: string; readonly layerId: string }
  | { readonly kind: 'part-loop'; readonly geometryId: string; readonly loopId: string }
  // review B-15: a part card on the Design home (its own menu: open, rename, duplicate, place, delete)
  | { readonly kind: 'design-part'; readonly partId: string; readonly partKind: 'model-item' | 'geometry' }
export type MenuTargetKind = MenuTarget['kind']

/** The bands of a right-click menu, top to bottom, with a rule between bands that have entries:
 *  act on it (move, turn, edit), make more of it or keep it (place another, save to a library),
 *  show or hide it, and last remove it. */
export const MENU_SECTIONS = ['act', 'more', 'show', 'remove'] as const
export type MenuSection = (typeof MENU_SECTIONS)[number]

/** What an object command sees: the workspace and the object it was opened on. */
export interface ObjectCommandContext<T extends MenuTarget = MenuTarget> extends CommandContext {
  readonly target: T
}

/** M3 (B3): a command that acts on one object. It lists the object kinds it applies to, so every
 *  right-click menu on those objects (a tree row, the 3D view) offers it; no screen builds a menu
 *  of its own. */
export interface ObjectCommandSpec {
  readonly id: CommandId
  readonly labelKey: MessageKey
  readonly icon?: IconId
  readonly appliesTo: readonly MenuTargetKind[]
  /** The workspaces whose menus offer it (default every one). */
  readonly workspace?: RegistryScope
  readonly section: MenuSection
  /** Sorts entries within a band, across lanes (lower first). */
  readonly order: number
  /** A plain command that does the same to the selection: the menu shows its shortcut. */
  readonly shortcutOf?: CommandId
  /** Draws the entry in the danger colour (remove, delete). */
  readonly danger?: boolean
  /** Whether the entry is offered for this object (Lock on an unlocked part, Unlock on a locked
   *  one); default yes. An entry not offered is left out, never shown as refused. */
  present?(ctx: ObjectCommandContext): boolean
  /** Ready, or the reason it cannot run now (rule 11); default ready. */
  availability?(ctx: ObjectCommandContext): Availability
  /** The entries a ▸ submenu offers for this object (Move to stock ▸: one per stock); the entry
   *  opens them instead of running. An empty list leaves the entry out. */
  submenu?(ctx: ObjectCommandContext): readonly ObjectSubmenuEntry[]
  run(ctx: ObjectCommandContext): void | Promise<void>
}

/** One entry of an object command's submenu: its words are already worked out (a stock's name). */
export interface ObjectSubmenuEntry {
  readonly id: string
  readonly label: string
  run(): void
}

/** Everything one lane contributes. All parts optional. */
export interface WorkspaceRegistration {
  readonly owner: OwnerId
  readonly ribbonGroups?: readonly RibbonGroupRegistration[]
  readonly modes?: readonly ModeRegistration[]
  readonly browserSections?: readonly BrowserSectionRegistration[]
  readonly browserHeaders?: readonly BrowserHeaderRegistration[]
  readonly propertiesCards?: readonly PropertiesCardRegistration[]
  readonly viewOverlays?: readonly ViewOverlayRegistration[]
  readonly showRows?: readonly ShowRowRegistration[]
  readonly windows?: readonly WindowRegistration[]
  readonly appBarItems?: readonly AppBarItemRegistration[]
  readonly stripItems?: readonly StripItemRegistration[]
  readonly tabLabels?: readonly TabLabelRegistration[]
  readonly commands?: readonly CommandSpec[]
  /** M3 (B3): commands on one object, offered by the right-click menus. */
  readonly objectCommands?: readonly ObjectCommandSpec[]
}

/** A one-thing slot was registered twice. The message names both owners. */
export class RegistryConflictError extends Error {
  readonly slot: string
  readonly key: string
  readonly first: OwnerId
  readonly second: OwnerId
  constructor(slot: string, key: string, first: OwnerId, second: OwnerId) {
    super(`${slot} "${key}" is registered by both "${first}" and "${second}"`)
    this.name = 'RegistryConflictError'
    this.slot = slot
    this.key = key
    this.first = first
    this.second = second
  }
}

export interface WorkspaceRegistry {
  /** Add a lane's registration. Throws RegistryConflictError, adding nothing, when a one-thing slot
   *  (a group id, a mode id, a Properties kind per workspace, a command id, an id of any other
   *  part) is already held. Returns the undo. */
  register(registration: WorkspaceRegistration): () => void
  /** Ribbon groups for a workspace: its mode's groups and Exit while a mode is active, else the
   *  groups without a mode; by order. */
  ribbonGroups(workspace: Workspace): readonly RibbonGroupRegistration[]
  /** Every ribbon action once, with the first place it shows (command search lists these). */
  ribbonPlaces(): readonly { readonly workspace: Workspace; readonly group: RibbonGroupRegistration; readonly action: RibbonActionSpec }[]
  browserSections(workspace: Workspace): readonly BrowserSectionRegistration[]
  /** The Browser header a lane registered for this workspace, if any. */
  browserHeader(workspace: Workspace): BrowserHeaderRegistration | undefined
  propertiesCards(workspace: Workspace): readonly PropertiesCardRegistration[]
  viewOverlays(workspace: Workspace, placement: OverlayPlacement): readonly ViewOverlayRegistration[]
  showRows(workspace: Workspace): readonly ShowRowRegistration[]
  windows(): readonly WindowRegistration[]
  /** The hosted windows a registered window took over. */
  replacedWindows(): ReadonlySet<HostedWindowId>
  appBarItems(area: 'status' | 'actions'): readonly AppBarItemRegistration[]
  stripItems(workspace: Workspace): readonly StripItemRegistration[]
  /** WO-3299: the tab label registrations for a workspace, by order. */
  tabLabels(workspace: Workspace): readonly TabLabelRegistration[]
  /** The live command registry every lane's `commands` are declared into (the shell adds the
   *  workspace.<id> tab commands). Ribbon buttons, shortcuts and command search read it. */
  readonly commandRegistry: CommandRegistry
  /** M3 (B3): the object commands a right-click menu on `target` offers in `workspace`, in band
   *  order (MENU_SECTIONS) then `order`. `present` is the menu's to ask. */
  objectMenu(target: MenuTarget, workspace: Workspace): readonly ObjectCommandSpec[]
  modes(workspace: Workspace): readonly ModeRegistration[]
  activeMode(workspace: Workspace): ModeRegistration | undefined
  enterMode(id: string): void
  exitMode(workspace: Workspace): void
  /** Changes whenever a registration or the active mode changes (for useSyncExternalStore). */
  readonly version: () => number
  subscribe(listener: () => void): () => void
}
