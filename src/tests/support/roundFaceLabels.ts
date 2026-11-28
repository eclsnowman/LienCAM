// P4-MACHINE-OBS (Architect 11-18): Boss / Bore / Rect touches are named by the
// face or wall the probe meets ("Probe right face", "Probe left wall"), not by
// the internal key ("Probe xNegative"). Plan baselines recorded from main before
// that change carry the old labels; this maps ONLY those labels, so every move,
// height and other word in the baseline still compares exactly.

const KEYS = ['xNegative', 'xPositive', 'yNegative', 'yPositive'] as const
type Key = typeof KEYS[number]

/** The face (outside) or wall (inside) a touch with this key meets. */
export function roundFaceWords(key: Key, inside: boolean): string {
  const plus = key.endsWith('Positive')
  const side = key.startsWith('x') ? (plus === inside ? 'right' : 'left') : (plus === inside ? 'back' : 'front')
  return `${side} ${inside ? 'wall' : 'face'}`
}

function relabel(label: string, inside: boolean): string {
  return label
    .replace(/^Probe (xNegative|xPositive|yNegative|yPositive)$/, (_, k: Key) => `Probe ${roundFaceWords(k, inside)}`)
    .replace(/^(Return toward start after|Lift clear after|Cross above boss to|Lower outside) (xNegative|xPositive|yNegative|yPositive)$/,
      (_, lead: string, k: Key) => `${lead} the ${roundFaceWords(k, inside)}`)
}

/** A copy of a recorded plan baseline with the old round-touch labels renamed.
 *  A step list is "inside" (a bore or pocket) when it returns toward the start
 *  after a touch, as only the seek-only inside plans do. */
export function withRoundFaceLabels<T>(value: T): T {
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) {
      const inside = v.some((e) => typeof (e as { label?: unknown })?.label === 'string'
        && /^Return toward start after /.test((e as { label: string }).label))
      return v.map((e) => {
        const w = walk(e)
        if (w && typeof w === 'object' && typeof (w as { label?: unknown }).label === 'string') {
          return { ...(w as object), label: relabel((w as { label: string }).label, inside) }
        }
        return w
      })
    }
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]))
    return v
  }
  return walk(value) as T
}
