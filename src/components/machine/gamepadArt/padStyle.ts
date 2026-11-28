// WO-3260 round 3: which controller picture to draw, read from the browser's
// Gamepad id (the owner, 2026-11-03: "it could easily change the layout based
// on what controller was plugged in (Xbox Controller, PS4/5 style, Others)").
//
// The browser's "standard" mapping gives every pad the same button and axis
// indices (0 = bottom face button, 7 = right trigger, 12-15 = D-pad, axes
// 0/1 = left stick, 2/3 = right stick). The picture and the names change per
// pad family; the indices, and so the stored mapping, do not.
//
// NOTHING HERE MOVES THE MACHINE. Pure functions over strings and indices.

import type { GamepadRawInput } from '../../../lib/machine/gamepadJogInput'

export type PadStyle = 'xbox' | 'playstation' | 'generic'
export const PAD_STYLES: readonly PadStyle[] = ['xbox', 'playstation', 'generic']

/** A drawn part of the pad, named by the browser's standard layout. */
export type PadPart =
  | 'A' | 'B' | 'X' | 'Y' | 'LB' | 'RB' | 'LT' | 'RT' | 'View' | 'Menu' | 'Guide'
  | 'LSPress' | 'RSPress' | 'DUp' | 'DDown' | 'DLeft' | 'DRight' | 'LS' | 'RS'
  | 'Touchpad'

/** Standard-layout button index -> part. Index 17 is the DualShock/DualSense
 *  touchpad press, which Chrome reports after the sixteen standard buttons. */
export const BUTTON_PARTS: readonly PadPart[] = [
  'A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'View', 'Menu', 'LSPress', 'RSPress',
  'DUp', 'DDown', 'DLeft', 'DRight', 'Guide', 'Touchpad',
]

/** The part a raw input belongs to on a standard-layout pad, or null. */
export function padPartOf(input: GamepadRawInput | null): PadPart | null {
  if (input === null) return null
  if (input.kind === 'button') return BUTTON_PARTS[input.index] ?? null
  if (input.index === 0 || input.index === 1) return 'LS'
  if (input.index === 2 || input.index === 3) return 'RS'
  return null
}

/** One key per raw input: "button:7", "axis:0:+". */
export function rawKey(input: GamepadRawInput): string {
  return input.kind === 'button' ? `button:${input.index}` : `axis:${input.index}:${input.sign === 1 ? '+' : '-'}`
}

const SONY = /playstation|dualshock|dualsense|054c|sony|\bps[345]\b/i
const MICROSOFT = /xbox|xinput|045e|microsoft/i

/** The pad family a Gamepad id names. Chrome writes
 *  "Xbox 360 Controller (XInput STANDARD GAMEPAD)",
 *  "Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)" (a
 *  DualShock 4) and "DualSense Wireless Controller (...)"; Firefox writes
 *  "054c-09cc-Wireless Controller". Anything else is drawn generic. */
export function detectPadStyle(id: string | null | undefined): PadStyle {
  if (typeof id !== 'string') return 'generic'
  if (SONY.test(id)) return 'playstation'
  if (MICROSOFT.test(id)) return 'xbox'
  return 'generic'
}

/** The glyph printed on a face button in this family, or null for a plain
 *  disc. Xbox prints letters; PlayStation prints shapes (drawn, not text). */
export type FaceGlyph =
  | { kind: 'letter'; text: string; tone: 'green' | 'red' | 'blue' | 'amber' }
  | { kind: 'shape'; shape: 'cross' | 'circle' | 'square' | 'triangle' }

export function faceGlyph(style: PadStyle, part: 'A' | 'B' | 'X' | 'Y'): FaceGlyph | null {
  if (style === 'xbox') {
    const tone = part === 'A' ? 'green' : part === 'B' ? 'red' : part === 'X' ? 'blue' : 'amber'
    return { kind: 'letter', text: part, tone }
  }
  if (style === 'playstation') {
    const shape = part === 'A' ? 'cross' : part === 'B' ? 'circle' : part === 'X' ? 'square' : 'triangle'
    return { kind: 'shape', shape }
  }
  return null
}
