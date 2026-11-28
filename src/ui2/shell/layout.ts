// WO-3285 (UI M2 W1-H): the shell's layout rules as pure functions (spec 5.1). The class is read
// from the window AFTER interface scale, so a 1024 x 600 panel at 75 % lays out as 1365 x 800.
// Everything the stylesheet needs per class reaches it through data attributes set from this
// result; nothing in the CSS repeats a threshold.
import { LAYOUT, SCALE, sizeClassFor, type SizeClass } from '../../theme/tokens'

export interface FrameMetrics {
  /** Permanent resize/fold gutter, in logical px, outside each card (Owner 11-07). */
  readonly panelGutter: number
  readonly sizeClass: SizeClass
  /** Browser card width; in the compact class this is the icon rail (the card opens over the view). */
  readonly browserWidth: number
  readonly propertiesWidth: number
  readonly browserRailed: boolean
  readonly groupBand: number
  readonly strip: number
  /** Group captions show unless the window is short. */
  readonly groupCaptions: boolean
  /** Command search folds to its icon in the compact class. */
  readonly searchFolded: boolean
}

export function frameMetrics(windowWidth: number, windowHeight: number, scale = 1): FrameMetrics {
  const s = Number.isFinite(scale) && scale > 0 ? scale : 1
  const sizeClass = sizeClassFor(windowWidth / s, windowHeight / s)
  const compact = sizeClass.width === 'compact'
  const wide = sizeClass.width === 'wide'
  return {
    panelGutter: Math.max(FRAME_GAP, LAYOUT.rules.minHit / s),
    sizeClass,
    browserWidth: compact ? LAYOUT.compact.rail : wide ? LAYOUT.wide.browser : SCALE.width.browser,
    propertiesWidth: compact ? LAYOUT.compact.properties : wide ? LAYOUT.wide.properties : SCALE.width.properties,
    browserRailed: compact,
    // WO-3320: never shorter than three small ribbon buttons at the hit floor after scaling (at 75 %
    // a 20 px button is 27 logical px), plus the caption row when captions show
    groupBand: Math.max(
      sizeClass.short ? LAYOUT.short.groupBand : SCALE.height.groupBand,
      Math.ceil(3 * LAYOUT.rules.minHit / s) + (sizeClass.short ? 0 : SCALE.height.groupCaption),
    ),
    strip: sizeClass.short ? LAYOUT.short.strip : SCALE.height.strip,
    groupCaptions: !sizeClass.short,
    searchFolded: compact,
  }
}

// M3-B4: cards fold to an icon rail and resize by their inner edge. Widths are logical px (before
// interface scale), remembered per workspace. A card keeps its M1 width until the operator drags
// it; the limits keep every card usable and the clear view at its share of the window (spec 5.1
// rule 6), so a drag never breaks the layout rules the shell already holds.
export type PanelSide = 'browser' | 'properties'

/** The narrowest and widest a docked card may be dragged. */
export const PANEL_LIMITS = {
  browser: { min: 200, max: 480 },
  properties: { min: 260, max: 560 },
} as const satisfies Record<PanelSide, { min: number; max: number }>

/** The shell's margin round the main area (--sp4); the outside gutters also fit the hit floor. */
const FRAME_GAP = 8

/** What one card asks for: its stored width (none = the M1 width) and whether it is folded. */
export interface PanelState {
  readonly width?: number
  readonly folded?: boolean
}

export interface PanelLayout {
  /** The width the card draws at: docked in its column, or as the flyout over the view. */
  readonly width: number
  /** The column the card takes: its width docked, the rail folded. */
  readonly column: number
  readonly folded: boolean
  /** The card cannot dock in this window (compact Browser): it is a rail whatever the operator chose. */
  readonly forced: boolean
  readonly min: number
  /** The widest a drag may take it now, with the other card where it is. */
  readonly max: number
  /** The M1 width for this size class, the double-click reset. */
  readonly initial: number
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/** The width the panels may take together so the view keeps its share: everything the window holds
 *  past the clear view, less the frame's margins and column gaps. */
export function panelBudget(logicalWidth: number, gutter: number = LAYOUT.rules.minHit): number {
  return Math.floor(logicalWidth * (1 - LAYOUT.rules.clearWidth)) - 2 * FRAME_GAP - 2 * gutter
}

/** Both cards of a workspace, resolved together: a stored width is clamped to its limits, then, if
 *  the two would squeeze the view under its share, the wider-than-M1 card gives way first. A card
 *  never goes under its M1 width for the budget's sake (at the target sizes the M1 widths fit). */
export function panelLayout(
  metrics: FrameMetrics, logicalWidth: number, state: Readonly<Partial<Record<PanelSide, PanelState>>>,
): Record<PanelSide, PanelLayout> {
  const initial: Record<PanelSide, number> = {
    // a railed Browser opens at the regular width over the view, as it always has
    browser: metrics.browserRailed ? SCALE.width.browser : metrics.browserWidth,
    properties: metrics.propertiesWidth,
  }
  const forced: Record<PanelSide, boolean> = { browser: metrics.browserRailed, properties: false }
  const folded = (side: PanelSide) => forced[side] || state[side]?.folded === true
  const wanted = (side: PanelSide) => {
    const w = state[side]?.width
    return typeof w === 'number' && Number.isFinite(w) ? clamp(Math.round(w), PANEL_LIMITS[side].min, PANEL_LIMITS[side].max) : initial[side]
  }
  const width = { browser: wanted('browser'), properties: wanted('properties') }
  const column = (side: PanelSide) => (folded(side) ? LAYOUT.compact.rail : width[side])
  const budget = panelBudget(logicalWidth, metrics.panelGutter)
  const byGrowth = (['browser', 'properties'] as const).slice().sort((a, b) => (width[b] - initial[b]) - (width[a] - initial[a]))
  for (const side of byGrowth) {
    const over = column('browser') + column('properties') - budget
    if (over > 0 && !folded(side)) width[side] = Math.max(Math.min(width[side], initial[side]), width[side] - over)
  }
  const out = {} as Record<PanelSide, PanelLayout>
  for (const side of ['browser', 'properties'] as const) {
    const other: PanelSide = side === 'browser' ? 'properties' : 'browser'
    const { min } = PANEL_LIMITS[side]
    const max = Math.max(min, Math.min(PANEL_LIMITS[side].max, budget - column(other)), width[side])
    out[side] = { width: width[side], column: column(side), folded: folded(side), forced: forced[side], min, max, initial: initial[side] }
  }
  return out
}
