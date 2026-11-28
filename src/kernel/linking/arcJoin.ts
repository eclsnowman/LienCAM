// P1-49: a proved program's co-centric arc pieces as the posted arcs.
//
// The stay-down turnaround (cuttingTransition) cuts each biarc element into pieces of at most
// pi/30 sweep so Z can follow its blend, and the linker replays its stock move by move along
// those pieces. On a flat turnaround Z never changes, so after linking each half is one arc
// written ~15 times. This joins them, once the program is proved and fitted: never before the
// linker's own replay, which sweeps each move as its chord.

/** Largest sweep one joined arc may span: a half turn keeps every post's arc form unambiguous. */
const JOINED_SWEEP_RAD = Math.PI
/** Z off the straight-in-sweep helix that still counts as on it, mm. */
const JOIN_Z_MM = 1e-6
/** Centre and radius agreement, mm. */
const SAME_MM = 1e-9

type Arcable = { t: string; x: number; y: number; z: number; f?: number; role?: string; i?: number; j?: number; cw?: boolean }
type P = { x: number; y: number; z: number }

/** Consecutive arc moves on one centre and radius, turning the same way, at one feed and role, whose
 * Z is linear in sweep (flat, or one steady helix), become one arc: the same path. Moves carrying any
 * other field differently stay apart; pieces whose Z bends stay apart. The first move is the start. */
export function joinCoCentricArcs<M extends Arcable>(moves: readonly M[]): M[] {
  const out: M[] = []
  let at: P | undefined
  let run: { head: M; tail: M; from: P; cx: number; cy: number; r: number; marks: { a: number; z: number }[] } | undefined
  const angle = (q: P, cx: number, cy: number) => Math.atan2(q.y - cy, q.x - cx)
  const close = () => {
    if (!run) return
    out.push(run.head === run.tail ? run.head : { ...run.head, x: run.tail.x, y: run.tail.y, z: run.tail.z })
    run = undefined
  }
  for (const move of moves) {
    if (move.t !== 'arc' || !at || move.i === undefined || move.j === undefined) { close(); out.push(move); at = move; continue }
    const cx = at.x + move.i, cy = at.y + move.j, r = Math.hypot(move.i, move.j), sign = move.cw ? -1 : 1
    let sweep = (angle(move, cx, cy) - angle(at, cx, cy)) * sign
    while (sweep <= 0) sweep += 2 * Math.PI
    if (run && sameExceptGeometry(run.head, move) && Math.hypot(cx - run.cx, cy - run.cy) <= SAME_MM && Math.abs(r - run.r) <= SAME_MM
      && run.marks[run.marks.length - 1].a + sweep <= JOINED_SWEEP_RAD + 1e-12) {
      const marks = [...run.marks, { a: run.marks[run.marks.length - 1].a + sweep, z: move.z }]
      const total = marks[marks.length - 1].a, z0 = run.from.z
      if (marks.every(m => Math.abs(z0 + (move.z - z0) * m.a / total - m.z) <= JOIN_Z_MM)) {
        run.marks = marks; run.tail = move; at = move; continue
      }
    }
    close()
    run = { head: move, tail: move, from: at, cx, cy, r, marks: [{ a: sweep, z: move.z }] }
    at = move
  }
  close()
  return out
}

/** Every field but the end point and the centre offset agrees (feed, role, direction, link facts). */
function sameExceptGeometry(a: Arcable, b: Arcable): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)])
  for (const k of keys) {
    if (k === 'x' || k === 'y' || k === 'z' || k === 'i' || k === 'j') continue
    if ((a as Record<string, unknown>)[k] !== (b as Record<string, unknown>)[k]) return false
  }
  return true
}
