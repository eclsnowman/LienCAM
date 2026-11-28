// WO-3298 (UI M2 W2-5a): the Run layout's sizes (docs/design/control/CONTROL-LAYOUT.md 3.8).
// Where each module sits is the operator's layout (WO-3308, src/ui2/control-arrange/layout.ts);
// window sizes change widths only, never the column or the order of a module.
import { sizeClassFor, type SizeClass } from '../../theme/tokens'

/** How the right column shows its modules: each open (tall windows), Overrides, Spindle and
 *  Macros in one tab stack under Jog (short windows), or all four in one stack with Jog first
 *  (compact). Stacking never moves a module: it stays in its column, in its order. */
export type RightStack = 'none' | 'belowJog' | 'all'

/** Column widths and the fold-backs for one window, in logical px (after interface scale). */
export interface ControlMetrics {
  readonly sizeClass: SizeClass
  readonly left: number
  readonly right: number
  /** The G-code list beside the preview; the Run section takes the same width under it. */
  readonly gcode: number
  readonly stack: RightStack
  /** Compact: the G-code column is gone; the list opens over the preview from a button, and the
   *  Run section sits under the right column's stack, beside a full-width preview (3.8). */
  readonly gcodeDrawer: boolean
  /** The machine bar sits in the shell's tab row (narrow windows), else in the band under it. */
  readonly barInTabs: boolean
  /** A short window (under STACK_BELOW_WINDOW screen px): a side column's lower panels may share
   *  one tab stack, but only as many as it measures it needs to fit without a scroll bar. */
  readonly fitStack: boolean
}

/** Under this logical height the right column's lower modules share one tab stack. */
export const STACK_BELOW_HEIGHT = 800
/** Small screens (Owner 11-11: "I do not want the combined tab unless the users super low res
 *  requires it. Only do it if required to avoid scroll bars."): only a window under this many
 *  screen px tall, at any interface scale, may combine panels, and only those it measures would
 *  scroll. Owner's 1680 x 979 and every taller window are untouched. */
export const STACK_BELOW_WINDOW = 800

/** Side columns grow by at most 36 px from the 1440 reference to 2560 (CONTROL-LAYOUT 3.8 rule 2);
 *  every other pixel goes to the preview. */
export const CONTROL_WIDTHS = {
  compact: { left: 264, right: 264, gcode: 0 },
  /** a regular window under NARROW_BELOW (1280 x 720, 1366 x 768): the M1 c6 widths */
  narrow: { left: 264, right: 264, gcode: 272 },
  regular: { left: 284, right: 284, gcode: 300 },
  /** owner 11-18: from ROOMY_LEFT_FROM the left column is 20 px wider so the DRO's machine numbers
   *  read at 14 px beside 30 px work numbers (his 1680 screens; the preview gives the room) */
  regularRoomy: { left: 304, right: 284, gcode: 300 },
  wide: { left: 304, right: 304, gcode: 340 },
  wideLarge: { left: 320, right: 320, gcode: 380 },
} as const
/** Under this logical width the machine bar sits in the tab row and the side columns take their
 *  narrow widths (the M1 1024 x 600 and 1280 x 720 pictures); from it, in the band under the tabs. */
export const BAR_IN_TABS_BELOW = 1300
/** Under this logical width a regular window takes the narrow side columns. */
export const NARROW_BELOW = 1400
/** From this logical width a regular window takes the 20 px wider left column (owner 11-18, DRO).
 *  Under it the preview would shrink against the 1366 narrow class. */
export const ROOMY_LEFT_FROM = 1600
/** From this logical width the wide class takes its larger G-code list (2560 x 1440 target). */
export const WIDE_LARGE_FROM = 2400

export function controlMetrics(windowWidth: number, windowHeight: number, scale = 1): ControlMetrics {
  const s = Number.isFinite(scale) && scale > 0 ? scale : 1
  const w = windowWidth / s
  const sizeClass = sizeClassFor(w, windowHeight / s)
  const widths = sizeClass.width === 'wide'
    ? (w >= WIDE_LARGE_FROM ? CONTROL_WIDTHS.wideLarge : CONTROL_WIDTHS.wide)
    : sizeClass.width === 'regular' && w < NARROW_BELOW ? CONTROL_WIDTHS.narrow
    : sizeClass.width === 'regular' && w >= ROOMY_LEFT_FROM ? CONTROL_WIDTHS.regularRoomy
    : CONTROL_WIDTHS[sizeClass.width]
  const compact = sizeClass.width === 'compact'
  const stack: RightStack = compact ? 'all' : windowHeight / s < STACK_BELOW_HEIGHT ? 'belowJog' : 'none'
  return { sizeClass, ...widths, stack, gcodeDrawer: compact, barInTabs: w < BAR_IN_TABS_BELOW,
    fitStack: !compact && windowHeight < STACK_BELOW_WINDOW }
}

/** The widths an operator may drag each column to, in logical px. The preview keeps the rest, so
 *  it stays the largest region at every target size. */
export const RUN_WIDTH_LIMITS = {
  left: { min: 240, max: 420 },
  right: { min: 240, max: 420 },
  gcode: { min: 220, max: 480 },
} as const

/** Room the Run layout keeps besides its three columns: the gutters, the page padding and the
 *  centre card's own padding, in logical px. */
export const RUN_GUTTERS = 48

/** The operator's widths as this window can give them: when the three columns would leave the
 *  preview narrower than the widest of them, the widths dragged past the window size's own are
 *  taken back toward it (never below it), in proportion to how far each was dragged. */
export function fitRunWidths(
  widths: Readonly<Record<'left' | 'right' | 'gcode', number>>,
  base: Readonly<Record<'left' | 'right' | 'gcode', number>>,
  available: number,
): Record<'left' | 'right' | 'gcode', number> {
  const out = { ...widths }
  const ids = ['left', 'right', 'gcode'] as const
  for (let i = 0; i < 4; i++) {
    const preview = available - RUN_GUTTERS - out.left - out.right - out.gcode
    const over = Math.max(out.left, out.right, out.gcode) - preview
    if (over <= 0) break
    const extra = ids.map(id => Math.max(0, out[id] - base[id]))
    const total = extra.reduce((a, b) => a + b, 0)
    if (total <= 0) break
    // taking x back widens the preview by x (and may narrow the widest column too); a few rounds settle it
    const take = Math.min(total, over)
    ids.forEach((id, k) => { out[id] = Math.round(out[id] - take * extra[k] / total) })
  }
  return out
}

export function clampRunWidth(id: keyof typeof RUN_WIDTH_LIMITS, px: number): number {
  const { min, max } = RUN_WIDTH_LIMITS[id]
  return Math.round(Math.min(max, Math.max(min, Number.isFinite(px) ? px : min)))
}
