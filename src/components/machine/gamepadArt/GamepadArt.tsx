// WO-3260 round 4: the controller illustration in the "Set up gamepad"
// window. The owner (2026-11-03): "Still looks bad. Try again. There are so
// many good examples out there on how to do this well (Steam, EmulationStation,
// Recalbox, etc). And it could easily change the layout based on what
// controller was plugged in (Xbox Controller, PS4/5 style, Others)".
//
// What the references do, and this drawing does (round3/REFERENCES.md):
//  - a true-to-shape silhouette with grips, drawn as one outline;
//  - subtle depth: a top-lit body gradient, an inner highlight, a soft shadow,
//    recessed stick wells with a domed cap, a real D-pad cross;
//  - face buttons in proportion with the family's own glyphs;
//  - every control named in a callout beside the picture, joined by a thin
//    leader line, instead of letters squeezed onto the art;
//  - the pressed control lights up, and so does its callout line.
//
// Shells and control centres: sampled front-view proportions, uniformly scaled;
// see round4/*-reference.json for sources, landmarks and normalization.
// Three layouts: Xbox (left stick high, D-pad low), PlayStation (both sticks
// low, D-pad high, touchpad) and a generic twin-stick pad. Painted only from
// the app's theme tokens, so it reads in dark and light. Original drawing; no
// trademark art or logos.
//
// NOTHING HERE MOVES THE MACHINE. This paints what it is told.

import type { ReactNode } from 'react'
import { SCALE, WIDGET } from '../../../theme/tokens'
import { faceGlyph, type PadPart, type PadStyle } from './padStyle'

type Pt = { x: number; y: number }
type Arrow = 'up' | 'down' | 'left' | 'right' | 'press'

/** One raw input a callout line stands for, with the glyph before its role. */
interface GroupInput { part: PadPart; raw: string; arrow?: Arrow }

/** One callout: a title part, where its leader lands, and its lines. */
interface Group { side: 'left' | 'right' | 'top' | 'bottom'; part: PadPart; anchor: Pt; inputs: GroupInput[] }

interface Layout {
  body: string
  shoulders: Record<'LB' | 'RB' | 'LT' | 'RT', string>
  sticks: { LS: Pt; RS: Pt }
  stickWell: number
  stickCap: number
  dpad: Pt
  dpadArm: number
  dpadWidth: number
  face: Record<'A' | 'B' | 'X' | 'Y', Pt>
  faceRadius: number
  small: { View: Pt; Menu: Pt; Guide: Pt }
  smallShape: 'round' | 'pill'
  guideRadius: number
  touchpad: { x: number; y: number; w: number; h: number } | null
  groups: Group[]
}

const STICK = (side: 'LS' | 'RS'): GroupInput[] => {
  const h = side === 'LS' ? 0 : 2
  const press = side === 'LS' ? 'LSPress' : 'RSPress'
  const pressIndex = side === 'LS' ? 10 : 11
  return [
    { part: side, raw: `axis:${h + 1}:-`, arrow: 'up' },
    { part: side, raw: `axis:${h + 1}:+`, arrow: 'down' },
    { part: side, raw: `axis:${h}:-`, arrow: 'left' },
    { part: side, raw: `axis:${h}:+`, arrow: 'right' },
    { part: press, raw: `button:${pressIndex}`, arrow: 'press' },
  ]
}
const DPAD: GroupInput[] = [
  { part: 'DUp', raw: 'button:12', arrow: 'up' },
  { part: 'DDown', raw: 'button:13', arrow: 'down' },
  { part: 'DLeft', raw: 'button:14', arrow: 'left' },
  { part: 'DRight', raw: 'button:15', arrow: 'right' },
]
const FACE: GroupInput[] = [
  { part: 'Y', raw: 'button:3' },
  { part: 'X', raw: 'button:2' },
  { part: 'B', raw: 'button:1' },
  { part: 'A', raw: 'button:0' },
]
const one = (part: PadPart, index: number): GroupInput[] => [{ part, raw: `button:${index}` }]

// Every layout lives in a 620 x 420 box; the picture places it at PAD.
// Owner 11-21: spend the callouts' empty space on readable type. Keep the
// drawing's proportions and room for the generic layout's two-line names.
const PAD: Pt = { x: 324, y: 100 }
const VIEW = { w: 1268, h: 816 }

const XBOX: Layout = {
  body: 'M192.87 48.2 C200.94 47.8 208.35 46.88 227.81 46.62 C247.27 46.36 282.07 46.62 309.6 46.62 C337.13 46.62 373.13 46.36 392.98 46.62 C412.83 46.88 412.96 45.16 428.71 48.2 C444.46 51.24 469.75 58.92 487.48 64.88 C505.22 70.84 523.74 74.54 535.12 83.94 C546.5 93.34 549.42 105.91 555.77 121.26 C562.12 136.61 567.28 153.68 573.24 176.05 C579.2 198.42 586.6 230.98 591.5 255.46 C596.4 279.94 600.37 305.89 602.62 322.96 C604.87 340.03 605.53 347.18 605.0 357.9 C604.47 368.62 603.15 379.87 599.44 387.28 C595.74 394.69 590.71 398.12 582.77 402.36 C574.83 406.6 561.59 411.63 551.8 412.69 C542.0 413.75 533.79 411.77 524.0 408.72 C514.21 405.68 504.41 401.83 493.03 394.42 C481.65 387.01 468.68 374.7 455.71 364.25 C442.74 353.8 427.13 339.23 415.22 331.69 C403.31 324.15 396.03 321.77 384.25 318.99 C372.47 316.21 356.98 315.81 344.54 315.01 C332.1 314.21 321.25 314.22 309.6 314.22 C297.95 314.22 286.97 314.21 274.66 315.01 C262.35 315.81 247.4 316.21 235.75 318.99 C224.1 321.77 216.69 324.15 204.78 331.69 C192.87 339.23 177.26 353.8 164.29 364.25 C151.32 374.7 138.35 387.01 126.97 394.42 C115.59 401.83 105.8 405.68 96.0 408.72 C86.2 411.77 78.0 413.75 68.2 412.69 C58.41 411.63 45.17 406.6 37.23 402.36 C29.29 398.12 24.26 394.69 20.56 387.28 C16.86 379.87 15.53 368.62 15.0 357.9 C14.47 347.18 15.13 340.03 17.38 322.96 C19.63 305.89 23.6 279.94 28.5 255.46 C33.4 230.98 40.8 198.42 46.76 176.05 C52.71 153.68 57.48 136.61 64.23 121.26 C70.98 105.91 75.48 93.34 87.26 83.94 C99.04 74.54 119.56 70.7 134.91 64.88 C150.26 59.06 169.71 51.78 179.37 49.0 C189.03 46.22 184.8 48.6 192.87 48.2 Z',
  shoulders: {
    LT: 'M94 61 C100 41 139 30 184 22 C197 20 210 34 226 36 L226 48 C180 40 134 56 94 72 Z',
    RT: 'M526 61 C520 41 481 30 436 22 C423 20 410 34 394 36 L394 48 C440 40 486 56 526 72 Z',
    LB: 'M91 78 C122 61 163 46 188 48',
    RB: 'M529 78 C498 61 457 46 432 48',
  },
  sticks: { LS: { x: 159.52, y: 144.29 }, RS: { x: 386.63, y: 235.61 } },
  stickWell: 48,
  stickCap: 33,
  dpad: { x: 233.37, y: 243.55 },
  dpadArm: 36,
  dpadWidth: 13,
  face: { Y: { x: 472.39, y: 101.41 }, X: { x: 429.51, y: 144.29 }, B: { x: 513.68, y: 144.29 }, A: { x: 472.39, y: 187.17 } },
  faceRadius: 20,
  small: { View: { x: 266.72, y: 144.29 }, Menu: { x: 353.28, y: 144.29 }, Guide: { x: 309.6, y: 78.38 } },
  smallShape: 'round',
  guideRadius: 22,
  touchpad: null,
  groups: [
    { side: 'left', part: 'LT', anchor: { x: 118, y: 42 }, inputs: one('LT', 6) },
    { side: 'left', part: 'LB', anchor: { x: 91, y: 78 }, inputs: one('LB', 4) },
    { side: 'left', part: 'LS', anchor: { x: 111.52, y: 144.29 }, inputs: STICK('LS') },
    { side: 'left', part: 'DUp', anchor: { x: 197.37, y: 243.55 }, inputs: DPAD },
    { side: 'right', part: 'RT', anchor: { x: 502, y: 42 }, inputs: one('RT', 7) },
    { side: 'right', part: 'RB', anchor: { x: 529, y: 78 }, inputs: one('RB', 5) },
    { side: 'right', part: 'A', anchor: { x: 533.68, y: 144.29 }, inputs: FACE },
    { side: 'right', part: 'RS', anchor: { x: 434.63, y: 235.61 }, inputs: STICK('RS') },
    { side: 'top', part: 'View', anchor: { x: 266.72, y: 132.29 }, inputs: one('View', 8) },
    { side: 'top', part: 'Guide', anchor: { x: 309.60, y: 56.38 }, inputs: one('Guide', 16) },
    { side: 'top', part: 'Menu', anchor: { x: 353.28, y: 132.29 }, inputs: one('Menu', 9) },
  ],
}

const PLAYSTATION: Layout = {
  body: 'M205.0 30.33 C216.94 29.22 227.5 27.55 245.0 27.0 C262.5 26.45 288.33 27.0 310.0 27.0 C331.67 27.0 357.5 26.45 375.0 27.0 C392.5 27.55 403.06 29.22 415.0 30.33 C426.94 31.44 434.45 32.0 446.67 33.67 C458.89 35.34 472.77 37.27 488.33 40.33 C503.88 43.38 527.78 42.28 540.0 52.0 C552.22 61.72 554.45 80.89 561.67 98.67 C568.89 116.45 577.22 138.39 583.33 158.67 C589.44 178.95 594.72 199.5 598.33 220.33 C601.94 241.16 604.17 265.06 605.0 283.67 C605.83 302.28 605.0 317.56 603.33 332.0 C601.66 346.44 599.17 360.33 595.0 370.33 C590.83 380.33 585.28 386.72 578.33 392.0 C571.38 397.28 562.5 399.22 553.33 402.0 C544.16 404.78 530.0 408.67 523.33 408.67 C516.66 408.67 517.22 408.11 513.33 402.0 C509.44 395.89 504.72 383.67 500.0 372.0 C495.28 360.33 490.0 344.78 485.0 332.0 C480.0 319.22 475.0 304.5 470.0 295.33 C465.0 286.16 460.56 281.17 455.0 277.0 C449.44 272.83 446.39 271.16 436.67 270.33 C426.95 269.5 410.84 271.72 396.67 272.0 C382.5 272.28 366.12 272.0 351.67 272.0 C337.23 272.0 323.89 272.0 310.0 272.0 C296.11 272.0 282.77 272.0 268.33 272.0 C253.88 272.0 237.5 272.28 223.33 272.0 C209.16 271.72 193.05 269.5 183.33 270.33 C173.61 271.16 170.56 272.83 165.0 277.0 C159.44 281.17 155.0 286.16 150.0 295.33 C145.0 304.5 140.0 319.22 135.0 332.0 C130.0 344.78 124.72 360.33 120.0 372.0 C115.28 383.67 110.56 395.89 106.67 402.0 C102.78 408.11 103.34 408.67 96.67 408.67 C90.0 408.67 75.84 404.78 66.67 402.0 C57.5 399.22 48.62 397.28 41.67 392.0 C34.73 386.72 29.17 380.33 25.0 370.33 C20.83 360.33 18.34 346.44 16.67 332.0 C15.0 317.56 14.17 302.28 15.0 283.67 C15.83 265.06 18.06 241.16 21.67 220.33 C25.28 199.5 30.56 178.95 36.67 158.67 C42.78 138.39 51.11 116.45 58.33 98.67 C65.55 80.89 67.78 61.72 80.0 52.0 C92.22 42.28 116.11 43.38 131.67 40.33 C147.22 37.27 161.11 35.34 173.33 33.67 C185.55 32.0 193.06 31.44 205.0 30.33 Z',
  shoulders: {
    LT: 'M90 48 L92 37 C115 25 142 18 165 22 L170 37 Z',
    RT: 'M530 48 L528 37 C505 25 478 18 455 22 L450 37 Z',
    LB: 'M81 53 C112 45 142 39 172 36',
    RB: 'M539 53 C508 45 478 39 448 36',
  },
  sticks: { LS: { x: 216.67, y: 212.0 }, RS: { x: 403.33, y: 212.0 } },
  stickWell: 44,
  stickCap: 31,
  dpad: { x: 130.0, y: 130.33 },
  dpadArm: 34,
  dpadWidth: 12,
  face: { Y: { x: 488.33, y: 88.67 }, X: { x: 446.67, y: 130.33 }, B: { x: 530.0, y: 130.33 }, A: { x: 488.33, y: 172.0 } },
  faceRadius: 19,
  small: { View: { x: 178.33, y: 72.0 }, Menu: { x: 443.33, y: 72.0 }, Guide: { x: 310.0, y: 210.33 } },
  smallShape: 'pill',
  guideRadius: 15,
  touchpad: { x: 205, y: 30.33, w: 210, h: 116.67 },
  groups: [
    { side: 'left', part: 'LT', anchor: { x: 102, y: 35 }, inputs: one('LT', 6) },
    { side: 'left', part: 'LB', anchor: { x: 81, y: 53 }, inputs: one('LB', 4) },
    { side: 'left', part: 'DUp', anchor: { x: 96, y: 130.33 }, inputs: DPAD },
    { side: 'left', part: 'LS', anchor: { x: 172.67, y: 212 }, inputs: STICK('LS') },
    { side: 'right', part: 'RT', anchor: { x: 518, y: 35 }, inputs: one('RT', 7) },
    { side: 'right', part: 'RB', anchor: { x: 539, y: 53 }, inputs: one('RB', 5) },
    { side: 'right', part: 'A', anchor: { x: 549, y: 130.33 }, inputs: FACE },
    { side: 'right', part: 'RS', anchor: { x: 447.33, y: 212 }, inputs: STICK('RS') },
    { side: 'top', part: 'View', anchor: { x: 178.33, y: 59 }, inputs: one('View', 8) },
    { side: 'top', part: 'Touchpad', anchor: { x: 310, y: 30.33 }, inputs: one('Touchpad', 17) },
    { side: 'top', part: 'Menu', anchor: { x: 443.33, y: 59 }, inputs: one('Menu', 9) },
    { side: 'bottom', part: 'Guide', anchor: { x: 310, y: 225.33 }, inputs: one('Guide', 16) },
  ],
}

const GENERIC: Layout = {
  body: 'M64 84 C90 58 200 50 310 50 C420 50 530 58 556 84 C594 118 610 180 602 236 C596 290 570 350 546 390 C524 424 476 422 456 384 C440 350 424 318 392 304 C360 294 260 294 228 304 C196 318 180 350 164 384 C144 422 96 424 74 390 C50 350 24 290 18 236 C10 180 26 118 64 84 Z',
  shoulders: {
    LT: 'M92 22 h76 a10 10 0 0 1 10 10 v26 h-96 v-26 a10 10 0 0 1 10 -10 z',
    RT: 'M442 22 h76 a10 10 0 0 1 10 10 v26 h-96 v-26 a10 10 0 0 1 10 -10 z',
    LB: 'M74 82 C96 62 150 54 190 52',
    RB: 'M546 82 C524 62 470 54 430 52',
  },
  sticks: { LS: { x: 218, y: 262 }, RS: { x: 402, y: 262 } },
  stickWell: 46,
  stickCap: 32,
  dpad: { x: 126, y: 150 },
  dpadArm: 34,
  dpadWidth: 12,
  face: { Y: { x: 494, y: 108 }, X: { x: 452, y: 150 }, B: { x: 536, y: 150 }, A: { x: 494, y: 192 } },
  faceRadius: 19,
  small: { View: { x: 262, y: 150 }, Menu: { x: 358, y: 150 }, Guide: { x: 310, y: 100 } },
  smallShape: 'pill',
  guideRadius: 16,
  touchpad: null,
  groups: [
    { side: 'left', part: 'LT', anchor: { x: 82, y: 40 }, inputs: one('LT', 6) },
    { side: 'left', part: 'LB', anchor: { x: 68, y: 86 }, inputs: one('LB', 4) },
    { side: 'left', part: 'DUp', anchor: { x: 92, y: 150 }, inputs: DPAD },
    { side: 'left', part: 'LS', anchor: { x: 172, y: 262 }, inputs: STICK('LS') },
    { side: 'right', part: 'RT', anchor: { x: 528, y: 40 }, inputs: one('RT', 7) },
    { side: 'right', part: 'RB', anchor: { x: 552, y: 86 }, inputs: one('RB', 5) },
    { side: 'right', part: 'A', anchor: { x: 555, y: 150 }, inputs: FACE },
    { side: 'right', part: 'RS', anchor: { x: 448, y: 262 }, inputs: STICK('RS') },
    { side: 'top', part: 'View', anchor: { x: 262, y: 140 }, inputs: one('View', 8) },
    { side: 'top', part: 'Guide', anchor: { x: 310, y: 84 }, inputs: one('Guide', 16) },
    { side: 'top', part: 'Menu', anchor: { x: 358, y: 140 }, inputs: one('Menu', 9) },
  ],
}

const LAYOUTS: Record<PadStyle, Layout> = { xbox: XBOX, playstation: PLAYSTATION, generic: GENERIC }

export type LineState = 'off' | 'idle' | 'lit' | 'teach'

/** What one raw input does right now: its role text and how to paint it. */
export interface InputDescription { text: string; state: LineState }

export interface GamepadArtProps {
  style: PadStyle
  lit: ReadonlySet<PadPart>
  teach: ReadonlySet<PadPart>
  sticks: { LS: Pt; RS: Pt }
  label: string
  /** The family's name for a part ("Right trigger (RT)", "R2", "D-pad"). */
  partName: (part: PadPart) => string
  /** A callout group's title ("Left stick", "D-pad", "Face buttons"). */
  groupName: (part: PadPart) => string
  /** The role a raw input ("button:7", "axis:0:+") carries, and its state. */
  describe: (raw: string) => InputDescription
}

const LIT = 'var(--accent)'
const TEACH = 'var(--warning)'
// P2-12 (the owner 11-21: "the gamepad iconography in the middle and the text could use some improved
// contrast" - his shop monitor is low contrast): outlines, leaders and box edges in the muted text
// colour instead of the border greys, printed marks and callout words one step brighter. Card answer
// 11-22: the drawing never changes between an asleep and an awake pad ("unnecessary complexity");
// the window's status line says when the pad is asleep.
const OUTLINE = 'var(--text-muted)'
const INK = 'var(--text-secondary)'
const CALLOUT_TEXT = 'var(--text-primary)'
const CALLOUT_OFF = 'var(--text-secondary)'
const ARROWS: Record<Arrow, string> = { up: '↑', down: '↓', left: '←', right: '→', press: '●' }
const CALLOUT_W = WIDGET.tooltip + SCALE.space[6]
const TITLE_SIZE = SCALE.type.display
const LINE_H = TITLE_SIZE + SCALE.space[4]
const PAD_X = SCALE.space[1]
const PAD_Y = SCALE.space[0]
const GAP = SCALE.space[3]

/** Stack boxes near their anchors without overlap, inside [top, bottom]. */
function stack(items: { want: number; h: number }[], top: number, bottom: number): number[] {
  const ys: number[] = []
  let cursor = top
  for (const it of items) {
    const y = Math.max(cursor, it.want - it.h / 2)
    ys.push(y)
    cursor = y + it.h + GAP
  }
  const overflow = cursor - GAP - bottom
  if (overflow > 0) {
    // Push everything up by the overflow, then re-separate from the top.
    let floor = top
    for (let i = 0; i < ys.length; i++) {
      ys[i] = Math.max(floor, ys[i] - overflow)
      floor = ys[i] + items[i].h + GAP
    }
  }
  return ys
}

export function GamepadArt({ style, lit, teach, sticks, label, partName, groupName, describe }: GamepadArtProps) {
  const L = LAYOUTS[style]
  const g = (p: Pt): Pt => ({ x: p.x + PAD.x, y: p.y + PAD.y })
  const on = (part: PadPart) => lit.has(part) || teach.has(part)
  const fill = (part: PadPart, rest: string) => teach.has(part) ? TEACH : lit.has(part) ? LIT : rest
  const stroke = (part: PadPart, rest = OUTLINE) => teach.has(part) ? TEACH : lit.has(part) ? LIT : rest
  const ink = (part: PadPart, rest: string) => on(part) ? 'var(--text-on-accent)' : rest
  const marks = (part: PadPart) => ({ 'data-pad-part': part, 'data-lit': on(part) ? '1' : '0' })
  const uid = `gp-${style}`

  // ── Parts ──────────────────────────────────────────────────────────────
  const shoulder = (part: 'LB' | 'RB' | 'LT' | 'RT') => {
    const at = `translate(${PAD.x} ${PAD.y})`
    if (part === 'LT' || part === 'RT') {
      return (
        <path key={part} {...marks(part)} d={L.shoulders[part]} transform={at}
          fill={fill(part, `url(#${uid}-trigger)`)} stroke={stroke(part)} strokeWidth={1.5} strokeLinejoin="round" />
      )
    }
    return (
      <g key={part} {...marks(part)}>
        <path d={L.shoulders[part]} transform={at} fill="none" stroke={stroke(part, OUTLINE)} strokeWidth={15} strokeLinecap="round" />
        <path d={L.shoulders[part]} transform={at} fill="none" stroke={fill(part, 'var(--surface-hover)')} strokeWidth={12} strokeLinecap="round" />
      </g>
    )
  }

  const stick = (part: 'LS' | 'RS') => {
    const press = part === 'LS' ? 'LSPress' : 'RSPress'
    const c = g(L.sticks[part])
    const push = sticks[part]
    const cap = { x: c.x + push.x * 12, y: c.y + push.y * 12 }
    const active = on(part) || on(press)
    const tone = on(part) ? part : press
    return (
      <g key={part} {...marks(part)} data-press-lit={on(press) ? '1' : '0'}>
        <circle cx={c.x} cy={c.y} r={L.stickWell} fill={`url(#${uid}-well)`} stroke={stroke(part, OUTLINE)} strokeWidth={1.5} />
        <circle cx={c.x} cy={c.y} r={L.stickWell - 7} fill="none" stroke="var(--overlay-white-2)" strokeWidth={1} />
        {on(part) && (push.x !== 0 || push.y !== 0) && (
          <line x1={c.x} y1={c.y} x2={c.x + push.x * (L.stickWell - 6)} y2={c.y + push.y * (L.stickWell - 6)}
            stroke={teach.has(part) ? TEACH : LIT} strokeWidth={5} strokeLinecap="round" opacity={0.55} />
        )}
        <ellipse cx={cap.x} cy={cap.y + 4} rx={L.stickCap} ry={L.stickCap * 0.9} fill="var(--overlay-scrim-1)" opacity={0.5} />
        <circle cx={cap.x} cy={cap.y} r={L.stickCap} fill={active ? fill(tone, LIT) : `url(#${uid}-cap)`}
          stroke={stroke(tone)} strokeWidth={1.5} />
        <circle cx={cap.x} cy={cap.y} r={L.stickCap - 10} fill={active ? 'var(--overlay-scrim-1)' : `url(#${uid}-dimple)`}
          stroke={active ? 'var(--overlay-white-3)' : 'var(--overlay-white-1)'} strokeWidth={1} />
        <path d={`M${cap.x - L.stickCap * 0.7} ${cap.y - L.stickCap * 0.45} A${L.stickCap - 3} ${L.stickCap - 3} 0 0 1 ${cap.x - L.stickCap * 0.1} ${cap.y - L.stickCap * 0.82}`}
          fill="none" stroke="var(--overlay-white-3)" strokeWidth={2} strokeLinecap="round" pointerEvents="none" />
      </g>
    )
  }

  const dpad = () => {
    const c = g(L.dpad)
    const a = L.dpadArm
    const w = L.dpadWidth
    const r = 5
    const cross = [
      `M${c.x - w} ${c.y - a + r} a${r} ${r} 0 0 1 ${r} -${r} h${2 * w - 2 * r} a${r} ${r} 0 0 1 ${r} ${r}`,
      `V${c.y - w} H${c.x + a - r} a${r} ${r} 0 0 1 ${r} ${r} v${2 * w - 2 * r} a${r} ${r} 0 0 1 -${r} ${r}`,
      `H${c.x + w} V${c.y + a - r} a${r} ${r} 0 0 1 -${r} ${r} h-${2 * w - 2 * r} a${r} ${r} 0 0 1 -${r} -${r}`,
      `V${c.y + w} H${c.x - a + r} a${r} ${r} 0 0 1 -${r} -${r} v-${2 * w - 2 * r} a${r} ${r} 0 0 1 ${r} -${r} H${c.x - w} Z`,
    ].join(' ')
    const inset = 3
    const arm = (part: 'DUp' | 'DDown' | 'DLeft' | 'DRight') => {
      const vertical = part === 'DUp' || part === 'DDown'
      const x = vertical ? c.x - w + inset : part === 'DLeft' ? c.x - a + inset : c.x + w
      const y = vertical ? (part === 'DUp' ? c.y - a + inset : c.y + w) : c.y - w + inset
      const width = vertical ? 2 * w - 2 * inset : a - w - inset
      const height = vertical ? a - w - inset : 2 * w - 2 * inset
      const tip = part === 'DUp' ? `M${c.x - 5} ${c.y - a + 15} l5 -7 l5 7 z`
        : part === 'DDown' ? `M${c.x - 5} ${c.y + a - 15} l5 7 l5 -7 z`
          : part === 'DLeft' ? `M${c.x - a + 15} ${c.y - 5} l-7 5 l7 5 z`
            : `M${c.x + a - 15} ${c.y - 5} l7 5 l-7 5 z`
      return (
        <g key={part} {...marks(part)}>
          <rect x={x} y={y} width={width} height={height} rx={3} fill={fill(part, 'var(--surface-input)')} stroke="none" />
          <path d={tip} fill={ink(part, INK)} />
        </g>
      )
    }
    return (
      <g key="dpad">
        <circle cx={c.x} cy={c.y} r={a + 10} fill={`url(#${uid}-well)`} stroke={OUTLINE} strokeWidth={1.5} />
        <path d={cross} fill="var(--surface-input)" stroke={OUTLINE} strokeWidth={1.5} strokeLinejoin="round" />
        {arm('DUp')}{arm('DDown')}{arm('DLeft')}{arm('DRight')}
        <circle cx={c.x} cy={c.y} r={5} fill="none" stroke="var(--overlay-white-2)" strokeWidth={1} />
      </g>
    )
  }

  const face = (part: 'A' | 'B' | 'X' | 'Y') => {
    const c = g(L.face[part])
    const r = L.faceRadius
    const glyph = faceGlyph(style, part)
    const tones = { green: 'var(--green-500)', red: 'var(--red-500)', blue: 'var(--blue-400)', amber: 'var(--amber-400)' }
    let mark: ReactNode = null
    if (glyph?.kind === 'letter') {
      mark = (
        <text x={c.x} y={c.y + 0.5} textAnchor="middle" dominantBaseline="central" fontSize={15} fontWeight={700}
          fill={ink(part, tones[glyph.tone])} pointerEvents="none">{glyph.text}</text>
      )
    } else if (glyph?.kind === 'shape') {
      const k = ink(part, 'var(--text-primary)')
      const s = 6.5
      mark = glyph.shape === 'cross'
        ? <path d={`M${c.x - s} ${c.y - s} L${c.x + s} ${c.y + s} M${c.x + s} ${c.y - s} L${c.x - s} ${c.y + s}`} stroke={k} strokeWidth={2} strokeLinecap="round" />
        : glyph.shape === 'circle'
          ? <circle cx={c.x} cy={c.y} r={s} fill="none" stroke={k} strokeWidth={2} />
          : glyph.shape === 'square'
            ? <rect x={c.x - s} y={c.y - s} width={2 * s} height={2 * s} rx={1} fill="none" stroke={k} strokeWidth={2} />
            : <path d={`M${c.x} ${c.y - s - 1} L${c.x + s + 1} ${c.y + s - 1} L${c.x - s - 1} ${c.y + s - 1} Z`} fill="none" stroke={k} strokeWidth={2} strokeLinejoin="round" />
    }
    return (
      <g key={part} {...marks(part)}>
        <circle cx={c.x} cy={c.y + 2} r={r} fill="var(--overlay-scrim-1)" opacity={0.45} />
        <circle cx={c.x} cy={c.y} r={r} fill={on(part) ? fill(part, LIT) : `url(#${uid}-cap)`} stroke={stroke(part)} strokeWidth={1.5} />
        {mark}
      </g>
    )
  }

  const small = (part: 'View' | 'Menu' | 'Guide') => {
    const c = g(L.small[part])
    if (part === 'Guide') {
      const r = L.guideRadius
      return (
        <g key={part} {...marks(part)}>
          <circle cx={c.x} cy={c.y} r={r} fill={on(part) ? fill(part, LIT) : `url(#${uid}-cap)`} stroke={stroke(part)} strokeWidth={1.5} />
          <circle cx={c.x} cy={c.y} r={r - 6} fill="none" stroke={ink(part, INK)} strokeWidth={1.5} />
        </g>
      )
    }
    const pill = L.smallShape === 'pill'
    const shape = pill
      ? <rect x={c.x - 7} y={c.y - 13} width={14} height={26} rx={7} fill={fill(part, 'var(--surface-input)')} stroke={stroke(part)} strokeWidth={1.5} />
      : <circle cx={c.x} cy={c.y} r={12} fill={fill(part, 'var(--surface-input)')} stroke={stroke(part)} strokeWidth={1.5} />
    const k = ink(part, INK)
    const icon = part === 'View'
      ? <path d={`M${c.x - 4} ${c.y - 2} h6 v6 h-6 z M${c.x - 1} ${c.y - 5} h6 v6`} fill="none" stroke={k} strokeWidth={1.2} />
      : <path d={`M${c.x - 4} ${c.y - 3} h8 M${c.x - 4} ${c.y} h8 M${c.x - 4} ${c.y + 3} h8`} stroke={k} strokeWidth={1.2} />
    return <g key={part} {...marks(part)}>{shape}{icon}</g>
  }

  const touchpad = () => {
    if (L.touchpad === null) return null
    const t = L.touchpad
    const p = g({ x: t.x, y: t.y })
    return (
      <g key="touchpad" {...marks('Touchpad')}>
        <rect x={p.x} y={p.y} width={t.w} height={t.h} rx={10} fill={fill('Touchpad', `url(#${uid}-touch)`)} stroke={stroke('Touchpad')} strokeWidth={1.5} />
        <rect x={p.x + 6} y={p.y + 6} width={t.w - 12} height={t.h - 12} rx={7} fill="none" stroke={on('Touchpad') ? 'var(--overlay-white-3)' : 'var(--overlay-white-1)'} strokeWidth={1} />
      </g>
    )
  }

  // ── Callouts ───────────────────────────────────────────────────────────
  const columns = (['left', 'right'] as const).map((side) => {
    const groups = L.groups.filter((gr) => gr.side === side)
    const items = groups.map((gr) => {
      const multi = gr.inputs.length > 1
      const lines = multi ? gr.inputs.length * (style === 'generic' && gr.part === 'A' ? 2 : 1) + 1 : 2
      return { want: g(gr.anchor).y, h: PAD_Y * 2 + lines * LINE_H }
    })
    const ys = stack(items, 8, VIEW.h - 8)
    return groups.map((gr, i) => ({ gr, y: ys[i], h: items[i].h, x: side === 'left' ? 16 : VIEW.w - 16 - CALLOUT_W }))
  })
  // The centre buttons sit too close for one box each over its anchor, so
  // their boxes share a row across the top and the leaders fan down to them.
  const topGroups = L.groups.filter((gr) => gr.side === 'top')
  const TOP_W = WIDGET.menu
  const TOP_RAIL = 44
  const topSpan = topGroups.length * TOP_W + (topGroups.length - 1) * 12
  const topMid = topGroups.length === 0 ? 0 : topGroups.reduce((sum, gr) => sum + g(gr.anchor).x, 0) / topGroups.length
  const tops = topGroups.map((gr, i) => ({ gr, x: topMid - topSpan / 2 + i * (TOP_W + 12), y: 6, w: TOP_W, h: PAD_Y * 2 + 2 * LINE_H }))
  const bottoms = L.groups.filter((gr) => gr.side === 'bottom').map((gr) => {
    const a = g(gr.anchor)
    const w = WIDGET.menu
    return { gr, x: a.x - w / 2, y: PAD.y + 372, w, h: PAD_Y * 2 + 2 * LINE_H }
  })

  const lineState = (gr: Group): LineState => {
    const states = gr.inputs.map((inp) => describe(inp.raw).state)
    if (states.includes('teach')) return 'teach'
    if (states.includes('lit')) return 'lit'
    return 'idle'
  }
  const colour = (state: LineState, rest: string) => state === 'teach' ? TEACH : state === 'lit' ? LIT : rest

  const box = (gr: Group, x: number, y: number, w: number, h: number) => {
    const multi = gr.inputs.length > 1
    const state = lineState(gr)
    const title = multi ? groupName(gr.part) : partName(gr.part)
    const tx = x + PAD_X
    const lines: ReactNode[] = []
    if (multi) {
      lines.push(
        <text key="title" x={tx} y={y + PAD_Y + LINE_H / 2} dominantBaseline="central" fontSize={TITLE_SIZE} fontWeight={700}
          fill={colour(state, 'var(--text-primary)')}>{title}</text>,
      )
      gr.inputs.forEach((inp, i) => {
        const d = describe(inp.raw)
        const split = style === 'generic' && gr.part === 'A'
        const ly = y + PAD_Y + (i * (split ? 2 : 1) + 1) * LINE_H + LINE_H / 2
        const k = d.state === 'off' ? CALLOUT_OFF : colour(d.state, CALLOUT_TEXT)
        const prefix = inp.arrow !== undefined ? ARROWS[inp.arrow] : partName(inp.part)
        lines.push(
          <text key={inp.raw} x={tx} y={ly} dominantBaseline="central" fontSize={TITLE_SIZE} fill={k}
            fontWeight={d.state === 'lit' || d.state === 'teach' ? 700 : 400}
            data-callout-input={inp.raw} data-state={d.state}>
            <tspan fontWeight={700} fill={d.state === 'off' ? CALLOUT_OFF : colour(d.state, 'var(--text-primary)')}>{prefix}</tspan>
            {split ? <tspan x={tx} dy={LINE_H}>{d.text}</tspan> : <tspan dx={6}>{d.text}</tspan>}
          </text>,
        )
      })
    } else {
      const d = describe(gr.inputs[0].raw)
      const k = d.state === 'off' ? CALLOUT_OFF : colour(d.state, CALLOUT_TEXT)
      lines.push(
        <text key={gr.inputs[0].raw} x={tx} y={y + PAD_Y + LINE_H / 2} dominantBaseline="central" fontSize={TITLE_SIZE} fill={k}
          fontWeight={d.state === 'lit' || d.state === 'teach' ? 700 : 400}
          data-callout-input={gr.inputs[0].raw} data-state={d.state}>
          <tspan fontWeight={700} fontSize={TITLE_SIZE} fill={colour(d.state, 'var(--text-primary)')}>{title}</tspan>
          <tspan x={tx} dy={LINE_H}>{d.text}</tspan>
        </text>,
      )
    }
    return (
      <g key={`callout-${gr.part}`} data-callout={gr.part} data-state={state}>
        <rect x={x} y={y} width={w} height={h} rx={SCALE.radius.sm} fill="var(--surface-input)"
          stroke={colour(state, OUTLINE)} strokeWidth={state === 'idle' ? 1.5 : 2} />
        {lines}
      </g>
    )
  }

  const leader = (gr: Group, from: Pt, elbows: Pt | Pt[] | null) => {
    const a = g(gr.anchor)
    const state = lineState(gr)
    const k = colour(state, OUTLINE)
    const via = elbows === null ? [] : Array.isArray(elbows) ? elbows : [elbows]
    const d = [`M${from.x} ${from.y}`, ...via.map((p) => `L${p.x} ${p.y}`), `L${a.x} ${a.y}`].join(' ')
    return (
      <g key={`leader-${gr.part}`} data-leader={gr.part} data-state={state} pointerEvents="none">
        <path d={d} fill="none" stroke={k} strokeWidth={state === 'idle' ? 1.5 : 2} />
        <circle cx={a.x} cy={a.y} r={3} fill={k} />
      </g>
    )
  }

  return (
    <svg viewBox={`0 0 ${VIEW.w} ${VIEW.h}`} width="100%" height="100%" role="img" aria-label={label} data-testid="gamepad-setup-drawing"
      data-pad-style={style}
      style={{ display: 'block', fontFamily: 'var(--font-ui)' }}>
      <defs>
        <linearGradient id={`${uid}-body`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--surface-hover)" />
          <stop offset="0.55" stopColor="var(--surface-2)" />
          <stop offset="1" stopColor="var(--surface-1)" />
        </linearGradient>
        <linearGradient id={`${uid}-sheen`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--overlay-white-3)" />
          <stop offset="0.45" stopColor="var(--overlay-white-3)" stopOpacity={0} />
        </linearGradient>
        <linearGradient id={`${uid}-shade`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0.5" stopColor="var(--overlay-scrim-1)" stopOpacity={0} />
          <stop offset="1" stopColor="var(--overlay-scrim-1)" stopOpacity={0.6} />
        </linearGradient>
        <linearGradient id={`${uid}-bumper`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--surface-hover)" />
          <stop offset="1" stopColor="var(--surface-input)" />
        </linearGradient>
        <linearGradient id={`${uid}-trigger`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--surface-2)" />
          <stop offset="1" stopColor="var(--surface-input)" />
        </linearGradient>
        <linearGradient id={`${uid}-touch`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--surface-input)" />
          <stop offset="1" stopColor="var(--surface-canvas)" />
        </linearGradient>
        <radialGradient id={`${uid}-well`} cx="0.5" cy="0.5" r="0.5">
          <stop offset="0.6" stopColor="var(--surface-canvas)" />
          <stop offset="1" stopColor="var(--surface-input)" />
        </radialGradient>
        <radialGradient id={`${uid}-cap`} cx="0.4" cy="0.35" r="0.75">
          <stop offset="0" stopColor="var(--surface-hover)" />
          <stop offset="1" stopColor="var(--surface-1)" />
        </radialGradient>
        <radialGradient id={`${uid}-dimple`} cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="var(--surface-input)" />
          <stop offset="1" stopColor="var(--surface-2)" />
        </radialGradient>
        <filter id={`${uid}-shadow`} x="-20%" y="-20%" width="140%" height="160%">
          <feGaussianBlur stdDeviation="9" />
        </filter>
      </defs>

      {/* Soft shadow under the pad, then the triggers behind the body. */}
      <ellipse cx={PAD.x + 310} cy={PAD.y + 396} rx={215} ry={16} fill="var(--overlay-scrim-2)" opacity={0.4} filter={`url(#${uid}-shadow)`} />
      {shoulder('LT')}{shoulder('RT')}
      <path data-testid="gamepad-setup-body" d={L.body} transform={`translate(${PAD.x} ${PAD.y})`}
        fill={`url(#${uid}-body)`} stroke={OUTLINE} strokeWidth={2.5} strokeLinejoin="round" />
      <path d={L.body} transform={`translate(${PAD.x} ${PAD.y})`} fill={`url(#${uid}-sheen)`} pointerEvents="none" />
      <path d={L.body} transform={`translate(${PAD.x} ${PAD.y})`} fill={`url(#${uid}-shade)`} pointerEvents="none" />
      {shoulder('LB')}{shoulder('RB')}
      {touchpad()}
      {stick('LS')}
      {dpad()}
      {stick('RS')}
      {face('Y')}{face('X')}{face('B')}{face('A')}
      {small('View')}{small('Menu')}{small('Guide')}

      {/* Leaders first, so a box always sits over its own line. */}
      {columns[0].map(({ gr, y, h }) => leader(gr, { x: 16 + CALLOUT_W, y: y + h / 2 }, { x: 16 + CALLOUT_W + 18, y: y + h / 2 }))}
      {columns[1].map(({ gr, y, h, x }) => leader(gr, { x, y: y + h / 2 }, { x: x - 18, y: y + h / 2 }))}
      {tops.map(({ gr, x, y, w, h }) => leader(gr, { x: x + w / 2, y: y + h }, [{ x: x + w / 2, y: TOP_RAIL }, { x: g(gr.anchor).x, y: TOP_RAIL }]))}
      {bottoms.map(({ gr, x, y, w }) => leader(gr, { x: x + w / 2, y }, null))}
      {columns[0].map(({ gr, x, y, h }) => box(gr, x, y, CALLOUT_W, h))}
      {columns[1].map(({ gr, x, y, h }) => box(gr, x, y, CALLOUT_W, h))}
      {tops.map(({ gr, x, y, w, h }) => box(gr, x, y, w, h))}
      {bottoms.map(({ gr, x, y, w, h }) => box(gr, x, y, w, h))}
    </svg>
  )
}
