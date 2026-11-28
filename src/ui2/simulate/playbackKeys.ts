// Simulate controls audit (restore lane): the playback strip's keyboard steps and its hover lookup.

/** Simulate controls audit: where an arrow, Page or Home/End key moves the playhead. The range's own
 *  step is 1 ms (so a drag lands anywhere), which made an arrow press move 1 ms. An arrow moves one
 *  second, Shift or Page ten, Home and End to the ends; null for any other key. */
export function scrubKeyTarget(key: string, shift: boolean, nowMs: number, totalMs: number): number | null {
  const by = (ms: number) => Math.max(0, Math.min(totalMs, nowMs + ms))
  switch (key) {
    case 'ArrowRight': case 'ArrowUp': return by(shift ? 10_000 : 1000)
    case 'ArrowLeft': case 'ArrowDown': return by(shift ? -10_000 : -1000)
    case 'PageUp': return by(10_000)
    case 'PageDown': return by(-10_000)
    case 'Home': return 0
    case 'End': return totalMs
    default: return null
  }
}

/** The operation segment under a point of the bar, by the segments' drawn boxes. */
export function segmentIndexAt(x: number, boxes: readonly { left: number; right: number }[]): number {
  return boxes.findIndex(b => x >= b.left && x <= b.right)
}

/** P1-92: one operation's stretch of the bar, as drawn (fractions of the bar's width) and in
 *  program time. */
export interface BarSpan { readonly from: number; readonly to: number; readonly startMs: number; readonly endMs: number }

/** P1-92: where each operation's segment sits along the bar. The segments are drawn with a gap
 *  between them and a 14 px floor, so a run of short operations pushes a long one narrower than its
 *  share of the time; the bar's position and the program time must follow those drawn boxes, or the
 *  thumb stands over one operation while the tool plays another (the owner, 11-22: the thumb in the
 *  pocket, the tool still in the adaptive). Before layout (no widths) the spans are the time shares. */
export function barSpans(
  segments: readonly { startMs: number; endMs: number }[],
  boxes: readonly { left: number; right: number }[],
  barLeft: number,
  barWidth: number,
  totalMs: number,
): BarSpan[] {
  const measured = barWidth > 0 && boxes.length === segments.length && boxes.every(b => b.right > b.left)
  return segments.map((seg, i) => measured
    ? { from: (boxes[i].left - barLeft) / barWidth, to: (boxes[i].right - barLeft) / barWidth, startMs: seg.startMs, endMs: seg.endMs }
    : { from: totalMs > 0 ? seg.startMs / totalMs : 0, to: totalMs > 0 ? seg.endMs / totalMs : 1, startMs: seg.startMs, endMs: seg.endMs })
}

// The bar's breakpoints: [fraction, ms] pairs from (0, 0) to (1, total), through each segment's ends.
function barKnots(spans: readonly BarSpan[], totalMs: number): [number, number][] {
  const knots: [number, number][] = [[0, 0]]
  for (const s of spans) {
    const last = knots[knots.length - 1]
    knots.push([Math.max(last[0], s.from), Math.max(last[1], s.startMs)])
    knots.push([Math.max(last[0], s.to), Math.max(last[1], s.endMs)])
  }
  const last = knots[knots.length - 1]
  knots.push([Math.max(last[0], 1), Math.max(last[1], totalMs)])
  return knots
}

function along(knots: readonly [number, number][], value: number, from: 0 | 1, to: 0 | 1): number {
  const first = knots[0], end = knots[knots.length - 1]
  if (value <= first[from]) return first[to]
  if (value >= end[from]) return end[to]
  for (let k = 1; k < knots.length; k++) {
    const a = knots[k - 1], b = knots[k]
    if (value > b[from]) continue
    const span = b[from] - a[from]
    return span > 0 ? a[to] + ((value - a[from]) / span) * (b[to] - a[to]) : b[to]
  }
  return end[to]
}

/** P1-92: the program time at a point of the bar (0 to 1), by the drawn segments. A point in the
 *  gap between two segments is the time between those operations. */
export function barToMs(fraction: number, spans: readonly BarSpan[], totalMs: number): number {
  return along(barKnots(spans, totalMs), fraction, 0, 1)
}

/** P1-92: where a program time sits on the bar (0 to 1), by the drawn segments. */
export function msToBar(ms: number, spans: readonly BarSpan[], totalMs: number): number {
  return along(barKnots(spans, totalMs), ms, 1, 0)
}
