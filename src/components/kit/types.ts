// WO-3275 (UI M2 Wave 0): the component kit contract (M2-PLAN standard 1, spec section 6).
// Props for every kit part, and the four action kinds every control that acts declares
// (standard 3, spec 7.1). Focus, Escape, keyboard navigation, theming and accessibility live
// inside the kit, never in screens.
//
// Labels arrive already in the operator's language (the screen resolves its catalogue key with
// resolveMessage from src/notices; an unavailable control's tooltip text is the resolved
// availability reason);
// numbers arrive in stored units (mm, degrees, mm/min) and the kit formats them through the
// units service. Colours and sizes come only from src/theme/tokens.ts custom properties; a
// position computed at run time (AnchoredValue, Tooltip, Window) is passed as a CSS custom
// property (style={{ '--kit-x': x + 'px' }}), which the lint allows.
//
// Who fills which stub (each lane edits only its own folder; ./index.ts never changes):
//   ./inputs   W1-A  NumberField, TextField, Select, Segmented, Toggle, Slider
//   ./surfaces W1-B  Card, Section, PropRow, Pill, Tooltip, Dialog, Window, Confirm, BrowserRow
//   ./actions  W1-C  Button, RibbonGroup, PromptBar, AnchoredValue, ShowCard, ViewCube
//   Notice is the notice part of src/notices/ (W1-D); its props are here so every part is typed
//   in one place.
// Only the Wave 0 owner changes this file.
import type { ReactElement, ReactNode } from 'react'
import type { Availability, CommandId, IconId } from '../../commands/types'
import type { Notice } from '../../notices/types'
import type { Quantity, UnitPrefs } from '../../lib/units/types'

// ---------------------------------------------------------------- action kinds (spec 7.1)
/** momentary acts while pressed; latched stays on until pressed again and always shows a lamp;
 *  choice is one of several (its selected segment is its on state); transport keeps its status
 *  colours (start green, hold amber, stop red). */
export const ACTION_KINDS = ['momentary', 'latched', 'choice', 'transport'] as const
export type ActionKind = (typeof ACTION_KINDS)[number]
export function isActionKind(value: unknown): value is ActionKind {
  return typeof value === 'string' && (ACTION_KINDS as readonly string[]).includes(value)
}

/** The icon hook (WO-3289, requested by W1-C): these names are the contract for the span a part's
 *  `icon` renders, `<span class="kit-icon" data-icon="<id>">` (the parts render it in their own lanes). The icon set (W1-I) styles `.kit-icon[data-icon]`
 *  and draws the glyph; the kit never draws one. */
export const ICON_CLASS = 'kit-icon'
export const ICON_ID_ATTRIBUTE = 'data-icon'

/** The kit's part names, in the order of standard 1. The kit barrel exports each one. */
export const KIT_PARTS = [
  'Card', 'Section', 'PropRow', 'Button', 'Segmented', 'Select', 'NumberField', 'TextField',
  'Toggle', 'Slider', 'Tooltip', 'Dialog', 'Window', 'Confirm', 'Notice', 'PromptBar',
  'AnchoredValue', 'RibbonGroup', 'BrowserRow', 'Pill', 'ShowCard', 'ViewCube',
] as const
export type KitPart = (typeof KIT_PARTS)[number]

export type StatusTone = 'ok' | 'warn' | 'err'
export type Tone = 'neutral' | 'accent' | StatusTone

/** Every part takes these. testId lands as data-testid. */
export interface KitBaseProps {
  readonly testId?: string
}

// ---------------------------------------------------------------- inputs (W1-A)
interface FieldBase extends KitBaseProps {
  /** Accessible name; the PropRow label when the field sits in one. */
  readonly ariaLabel: string
  /** Not editable now; the reason shows in the tooltip (spec 7, never only greyed out). */
  readonly availability?: Availability
}

export interface NumberFieldProps extends FieldBase {
  /** In stored units; null = empty. */
  readonly value: number | null
  readonly quantity: Quantity
  /** A standard-defined field unit, e.g. a unified thread's inch pilot. */
  readonly unitPrefs?: UnitPrefs
  onChange(value: number | null): void
  readonly min?: number
  readonly max?: number
  /** Arrow-key step in stored units. */
  readonly step?: number
  /** Decimal places shown (else spec 3: mm 2, inches 3, feed/speed 0). */
  readonly precision?: number
  /** Tool/holder diameter: up to 3 mm or 4 inch places, with trailing zeros dropped (spec 3). */
  readonly diameter?: boolean
  /** Empty allowed (else an empty entry restores the last value). */
  readonly optional?: boolean
  /** B-04: the formula that drives this value ('h2', 'height*2'), if any. The field then shows it
   *  with an fx mark and the value it works out to beside it. */
  readonly formula?: string
  /** B-04: given, the field also takes a parameter name or a formula. Text that is not a plain
   *  number comes here; the answer is null when it was taken, or the sentence that says why not
   *  (the field keeps the text and shows it). Null text: the formula was cleared (the value stays). */
  onFormula?(text: string | null): string | null
  /** B-04: the tooltip of a field that takes formulas. */
  readonly formulaHint?: string
  /** What an empty optional field says ("not set"), so empty reads as a state, not a missing field. */
  readonly placeholder?: string
  /** P11-10: a short line on what is off about the value; the field shows a warning outline and
   *  a sign after the value, with this line on hover and while selected. The value is still kept (rule 11). */
  readonly warning?: string
}

export interface TextFieldProps extends FieldBase {
  readonly value: string
  onChange(value: string): void
  readonly placeholder?: string
  readonly mono?: boolean
  /** P11-10: as NumberFieldProps.warning. */
  readonly warning?: string
}

export interface SelectOption<T extends string = string> {
  readonly value: T
  readonly label: string
  readonly icon?: IconId
  /** Segmented: the option's test id. */
  readonly testId?: string
  /** Native Select options use the browser's option hover; Segmented uses the kit tooltip. */
  readonly hint?: string
  readonly disabled?: boolean
  /** GroupedSelect: options with the same group sit under one heading, in first-seen order. */
  readonly group?: string
}

export interface SelectProps<T extends string = string> extends FieldBase {
  readonly inputTestId?: string
  readonly value: T
  readonly options: readonly SelectOption<T>[]
  onChange(value: T): void
}

/** 2 to 4 exclusive choices in one field (no radio buttons, spec 6.5). */
export interface SegmentedProps<T extends string = string> extends FieldBase {
  readonly value: T
  readonly options: readonly SelectOption<T>[]
  onChange(value: T): void
}

/** The checkbox control (independent on/off). */
export interface ToggleProps extends FieldBase {
  readonly on: boolean
  onChange(on: boolean): void
  /** 11-05 kit move: the checkbox's own test id, for callers whose tests drive the input itself. */
  readonly inputTestId?: string
  /** 11-05 kit move: the checkbox's id, so a row's own <label htmlFor> elsewhere in the row ticks it. */
  readonly inputId?: string
  /** Some but not all (a scope over many rows), or a value nobody has stated yet: a dash in the box,
   *  the input's indeterminate state. Never drawn checked; a click states it (turns it on). */
  readonly mixed?: boolean
  /** 11-05 kit move: the controller's own spelling, kept as the checkbox's `value` for readers that ask. */
  readonly inputValue?: string
  /** Visible text beside the box (may hold a value drawn inside the sentence). */
  readonly label: ReactNode
}

export interface SliderProps extends FieldBase {
  readonly value: number
  readonly min: number
  readonly max: number
  readonly step?: number
  readonly quantity?: Quantity
  onChange(value: number): void
}

// ---------------------------------------------------------------- surfaces (W1-B)
/** A footer or header action that is not a kit Button instance (the card draws it). */
export interface CardAction {
  readonly label: string
  onPress(): void
  readonly availability?: Availability
  readonly commandId?: CommandId
}

/** A Card with a close handler must name the close button (WO-3289, requested by W1-B). */
type CardClose =
  | { onClose?: undefined; readonly closeLabel?: string }
  | { onClose(): void; readonly closeLabel: string }

export type CardProps = CardBase & CardClose

interface CardBase extends KitBaseProps {
  readonly title: string
  readonly icon?: IconId
  readonly status?: PillProps
  /** The overflow (⋯) menu contents. */
  readonly menu?: ReactNode
  /** Accessible name of the overflow button (the screen's word for More). */
  readonly menuLabel?: string
  /** Footer, spec 6.3: at most one ghost action, Cancel, and the one primary action. WO-3302: a
   *  second ghost beside the first (the M1 Tool library's Import… and Export…). */
  readonly footer?: {
    readonly ghost?: CardAction
    readonly ghost2?: CardAction
    readonly cancel?: CardAction
    /** A window with its primary action in the page can keep a secondary footer action. */
    readonly secondary?: CardAction
    readonly primary?: CardAction
  }
  /** WO-3302: a pill right beside the title (the status pill sits at the far end). */
  readonly tag?: PillProps
  /** WO-3302: shown in the header in place of the title text (a Segmented); the title still names the card. */
  readonly headerContent?: ReactNode
  /** WO-3302: icon buttons at the header's end, before the overflow menu. */
  readonly headerTools?: ReactNode
  readonly children?: ReactNode
}

export interface SectionProps extends KitBaseProps {
  readonly caption: string
  /** One-line summary of the section's values, shown open or closed. */
  readonly summary?: string
  /** Controlled open state; omit for uncontrolled with defaultOpen. */
  readonly open?: boolean
  readonly defaultOpen?: boolean
  onToggle?(open: boolean): void
  /** Buttons on the caption line, after the summary (a Browser section's Import). */
  readonly actions?: ReactNode
  readonly children?: ReactNode
}

export interface PropRowProps extends KitBaseProps {
  readonly label: string
  readonly children: ReactNode
  /** Spec 6.5: help follows the label text, moving to the start of the value column when
   *  it cannot fit. Its tooltip describes the field; a press opens the supplied help topic. */
  readonly help?: FieldHelpProps
  /** M3-B4: the label as a caption over a value too wide for the label column (an icon row). */
  readonly stacked?: boolean
}

export interface FieldHelpProps extends KitBaseProps {
  /** A few words on what the field is. */
  readonly text: string
  /** The glyph's accessible name ("Help: Origin"). */
  readonly label: string
  readonly onPress?: () => void
}

/** WO-3384 (spec 7.2): an empty card or list keeps its size: one line saying what would be here,
 *  then the one command that fills it, as a secondary button at the top of the body. */
export interface EmptyStateProps extends KitBaseProps {
  readonly line: string
  readonly command?: CardAction
}

/** WO-3384 (spec 6.5, "read-only value with an action"): the value as a stat value, then an icon
 *  button (line glyph) beside it. Never a field that looks editable but is not. */
export interface ReadOnlyValueProps extends KitBaseProps {
  readonly value: string
  readonly action?: { readonly glyph: string; readonly label: string; onPress(): void }
}

/** WO-3384 (spec 6.5, "notes"): a text area the card's width, its label above it, 3 lines tall,
 *  growing to 8, then scrolling. */
export interface NotesProps extends KitBaseProps {
  readonly label: string
  readonly value: string
  readonly placeholder?: string
  onChange(value: string): void
}

export interface PillProps extends KitBaseProps {
  readonly tone: Tone
  readonly label: string
}

export interface TooltipProps extends KitBaseProps {
  readonly text: string
  readonly shortcut?: string
  /** One focusable element the tooltip describes. */
  readonly children: ReactElement
}

export interface DialogProps extends KitBaseProps {
  readonly open: boolean
  readonly title: string
  /** Escape and the close button call this (through the one dialog stack). */
  onClose(): void
  /** Accessible name of the close button (the screen's word for Close). */
  readonly closeLabel: string
  readonly footer?: CardProps['footer']
  /** An icon before the title. */
  readonly icon?: IconId
  readonly children?: ReactNode
}

export interface WindowNavItem extends KitBaseProps {
  readonly id: string
  readonly label: string
  readonly icon?: IconId
  /** The caption of the group the item sits under; a group is a run of items with the same caption
   *  (WO-3321: the Machine window's LIBRARY and DEFINITION groups; WO-3304: the Settings "Moved" links). */
  readonly group?: string
  /** Drawn smaller and indented under its group caption (the pages of one record). */
  readonly sub?: boolean
  /** A count drawn as a round badge (what still needs fixing); 0 or none draws nothing. */
  readonly badge?: number
  /** The badge's words for assistive tech ("2 to fix"). */
  readonly badgeLabel?: string
  /** Short words at the right end of the item ("active"). */
  readonly meta?: string
  /** WO-3304: a hint at the right end of the row (where the page moved to). */
  readonly trailing?: string
}

/** Settings, Tool library, Machine: a card sized to what it holds, with a left navigation list. */
export interface WindowProps extends DialogProps {
  /** The M1 Settings look: the navigation list and the page drawn as two bordered panels. */
  readonly panels?: boolean
  readonly nav?: readonly WindowNavItem[]
  readonly activeNav?: string
  onNav?(id: string): void
  /** 'partial' (default) is the card at 80%; 'full' fills the app window less a small margin
   *  (spec 5.1 dense tools: Tool library, WO-3302; Machine, WO-3321). With `nav` a full window lays
   *  the navigation and the page out as panes (WO-3321). */
  readonly size?: 'partial' | 'full'
  readonly icon?: IconId
  /** WO-3302: header content right after the title (the Tool library's library choice). */
  readonly headerExtra?: ReactNode
  /** WO-3321: the header strip's parts before the title (a state pill) and after it (a kind pill). */
  readonly headerStart?: ReactNode
  readonly headerEnd?: ReactNode
  /** WO-3302: a Help button before the close button; its label names it. */
  readonly help?: CardAction
  /** WO-3321, 'full' only: the navigation pane's own title and header buttons. */
  readonly navTitle?: string
  readonly navActions?: ReactNode
  /** WO-3321: footer actions at the left end, before the ghost (a dense window's import and export). */
  readonly footerStart?: readonly CardAction[]
}

/** Title, one sentence saying what will happen, Cancel, and the action named by its verb. */
export interface ConfirmProps extends KitBaseProps {
  readonly open: boolean
  readonly title: string
  readonly sentence: string
  /** The verb ("Delete 3 operations"), never "OK". */
  readonly actionLabel: string
  /** The screen's word for Cancel. */
  readonly cancelLabel: string
  readonly danger?: boolean
  readonly altLabel?: string
  readonly closeLabel?: string
  readonly focusAction?: boolean
  readonly dismissOnBackdrop?: boolean
  onAlt?(): void
  onConfirm(): void
  onCancel(): void
}

export interface BrowserRowProps extends KitBaseProps {
  readonly depth: number
  readonly name: string
  readonly icon?: IconId
  readonly meta?: string
  readonly status?: StatusTone
  readonly selected?: boolean
  /** Suppressed or not yet run: name in the hint colour. */
  readonly muted?: boolean
  /** undefined = no chevron (a leaf). */
  readonly expanded?: boolean
  onToggle?(): void
  /** Accessible name of the chevron (the screen's words for expand/collapse). */
  readonly toggleLabel?: string
  onSelect?(): void
  /** Row actions; shown only on hover or selection. */
  readonly actions?: ReactNode
  /** Drawn right after the name, always shown (a part row's setup chips). */
  readonly after?: ReactNode
  /** P11-8: a right-click or the Menu key opens this row's menu; the row (not its wrapper) says so. */
  readonly hasMenu?: boolean
}

// ---------------------------------------------------------------- notice (W1-D)
export interface NoticeProps extends KitBaseProps {
  readonly notice: Notice
  onDismiss?(id: string): void
  /** Accessible name of the dismiss button (the screen's word for Close). */
  readonly closeLabel?: string
}

// ---------------------------------------------------------------- actions (W1-C)
export type ButtonForm = 'big' | 'small' | 'text' | 'icon'
export type ButtonEmphasis = 'primary' | 'secondary' | 'ghost' | 'danger'

interface ButtonBase extends KitBaseProps {
  /** Initial focus target when this button is inside a kit dialog. */
  readonly initialFocus?: boolean
  readonly label: string
  readonly icon?: IconId
  readonly form?: ButtonForm
  readonly emphasis?: ButtonEmphasis
  /** Not ready = the unavailable look (dashed edge, reason in the tooltip; lock glyph when
   *  availability.lock). The press does nothing. */
  readonly availability?: Availability
  /** The registry command this button runs, when it comes from the registry. */
  readonly commandId?: CommandId
  /** What a press does now, when that depends on the selection: the tooltip shows it even while
   *  the label is visible. */
  readonly hint?: string
}

export interface MomentaryButtonProps extends ButtonBase {
  readonly kind: 'momentary'
  onPress(): void
  /** For press-and-hold actions (a jog key); called when the press ends. The press starts on
   *  pointer down or Enter/Space key down and ends on pointer up, pointer leave or key up. */
  onRelease?(): void
}

export interface LatchedButtonProps extends ButtonBase {
  readonly kind: 'latched'
  /** Drives the lamp: hollow when off, lit when on. */
  readonly on: boolean
  onToggle(next: boolean): void
}

export interface ChoiceButtonProps extends ButtonBase {
  readonly kind: 'choice'
  readonly selected: boolean
  onSelect(): void
}

export interface TransportButtonProps extends ButtonBase {
  readonly kind: 'transport'
  readonly transport: 'start' | 'hold' | 'stop'
  /** Lit while the machine is in this state (Feed hold while held). */
  readonly active?: boolean
  onPress(): void
  onRelease?(): void
}

/** A button without a kind is refused (standard 3): tsc rejects it, and the kit throws for an
 *  untyped caller. */
export type ButtonProps = MomentaryButtonProps | LatchedButtonProps | ChoiceButtonProps | TransportButtonProps

export interface RibbonGroupProps extends KitBaseProps {
  readonly caption: string
  /** The ▾ on the caption opens the group's full menu. */
  onOpenMenu?(): void
  /** The group is folded into one button that already shows the caption: the caption row stays
   *  empty (its height kept, so the band's captions still line up) and is not read twice. */
  readonly folded?: boolean
  readonly children: ReactNode
}

export interface PromptBarProps extends KitBaseProps {
  /** What the tool waits for now ("Pick the floor face"). */
  readonly prompt: string
  /** Step n of m, when the tool has steps. */
  readonly step?: { readonly index: number; readonly count: number }
  readonly actions?: ReactNode
  onCancel?(): void
  /** One Finish (the owner 11-05): the tool's Cancel is on its Properties card, so the bar shows the
   *  Esc key (Esc still cancels) but no Cancel button of its own. */
  readonly cancelOnCard?: boolean
}

/** A value typed at a point in the viewport (sketch dimension entry). */
export interface AnchoredValueProps extends KitBaseProps {
  /** Screen position in CSS px, relative to the viewport. */
  readonly anchor: { readonly x: number; readonly y: number }
  readonly value: number | null
  readonly quantity: Quantity
  readonly ariaLabel: string
  onCommit(value: number): void
  onCancel(): void
}

export interface ShowItem {
  /** Unavailable rows keep their translated hover/focus reason. */
  readonly availability?: Availability
  readonly id: string
  readonly label: string
  readonly visible: boolean
  /** A CSS custom property name from tokens.ts for the colour key (e.g. '--mv-cut'). */
  readonly swatchVar?: `--${string}`
  /** A heading drawn above the first row of each run of rows that share it. */
  readonly group?: string
  /** Drawn after the label, before the eye (the grid's spacing). */
  readonly after?: ReactNode
  /** A fold-out row: no eye, a chevron, and this opens under it when pressed. */
  readonly fold?: ReactNode
  /** M3 B12: the fold-out row starts open (Simulation's settings, which the old panel always showed). */
  readonly foldOpen?: boolean
  /** The row checkbox enables its controls directly, without a disclosure button. */
  readonly toggleFold?: boolean
}

/** The Show card: bottom right, header is the button, list opens upward. Its top is the Look
 *  control and view options, then the permanently listed move rows under their counted heading.
 *  View options may scroll to keep the move key fully visible. */
export interface ShowCardProps extends KitBaseProps {
  readonly title: string
  readonly items: readonly ShowItem[]
  onToggle(id: string, visible: boolean): void
  /** Above the rows, under its own heading (the Look control). */
  readonly head?: { readonly label: string; readonly content: ReactNode }
  /** This group stays fully listed; the other options may scroll above it. */
  readonly foldedGroup?: { readonly group: string; readonly count: string }
  readonly open?: boolean
  /** The state it starts in when `open` is not given. */
  readonly defaultOpen?: boolean
  /** A short count shown beside the title, e.g. "8 of 10 moves". */
  readonly summary?: string
  onOpenChange?(open: boolean): void
}

export type ViewPreset = 'top' | 'bottom' | 'front' | 'back' | 'left' | 'right' | 'iso'
export type ViewStyle = 'shaded' | 'shaded-edges' | 'wireframe' | 'hidden-edges'

/** The view cube, lower left: it only turns the view (a face, or right-click for the others and the home view). */
export const VIEW_PRESETS: readonly ViewPreset[] = ['top', 'bottom', 'front', 'back', 'left', 'right', 'iso']

export interface ViewCubeProps extends KitBaseProps {
  onView(view: ViewPreset): void
  /** Accessible names of the faces, in the operator's language. */
  readonly faceLabels: Readonly<Record<ViewPreset, string>>
  /** Right-click's "Set as home view": keep the camera as it is now as the home view. */
  onSetHome?(): void
  /** Right-click's "Home view", offered once a home view is set. */
  onHome?(): void
  /** One part editor (11-02): the display styles, one click from the cube (a button beside it and
   *  a right-click entry); opens the Show card, which stays the one place for view options. */
  onDisplayStyles?(): void
  /** The floor grid (11-02): a quick on/off beside the cube and in its right-click menu. */
  readonly floorGrid?: { readonly on: boolean; readonly menuOnly?: boolean; toggle(): void }
  /** The camera the cube mirrors: its orientation as a quaternion [x, y, z, w] (camera to world, Z up),
   *  and a way to hear that it moved. Without one the cube rests at the isometric view. */
  readonly pose?: ViewCubePose
}

export interface ViewCubePose {
  get(): readonly [number, number, number, number] | null
  subscribe(notify: () => void): () => void
}
