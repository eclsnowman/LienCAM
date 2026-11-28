// Control > Macros: how many macro buttons fit, how wide a long name's button is, and where the
// "N more" / "Less" button sits (plan P2-6, the owner 11-19: "long names, how many fit, expand for
// less-used"). Pure layout maths; MacroPanel measures the page and draws what this returns.
//
// - A name that does not fit one cell spans as many cells as it needs (up to the whole row), so it
//   reads in full on one line. Only a name longer than the whole row still shortens (tooltip names it).
// - Folded, the panel shows as many rows as the column has room for. The macros past that, last in
//   the editor's order (the less-used end), wait behind one "N more" button in the last cell.
// - Open, every macro shows and a "Less" button in the last cell folds them back.

/** One placed cell: 1-based grid row and column, and how many columns it spans. */
export interface MacroCell { row: number; col: number; span: number }

export interface MacroFoldLayout {
  /** Which items show, by index, in order. */
  shown: number[]
  /** Where each shown item goes (same order as `shown`). */
  cells: MacroCell[]
  /** The "N more" / "Less" button's cell, or null when everything fits without one. */
  toggle: MacroCell | null
  /** Rows the grid uses. */
  rows: number
}

/** Columns a name needs: `need` px of button in cells `cellWidth` px wide with `gap` px between. */
export function macroSpan(need: number, cellWidth: number, gap: number, cols: number): number {
  if (!(cellWidth > 0) || !(need > 0)) return 1
  for (let s = 1; s < cols; s++) if (need <= s * cellWidth + (s - 1) * gap + 0.5) return s
  return Math.max(1, cols)
}

type Taken = Set<string>

/** The first free run of `span` cells in reading order within `maxRows`, or null. */
function place(taken: Taken, span: number, cols: number, maxRows: number): MacroCell | null {
  span = Math.min(Math.max(1, span), cols)
  for (let row = 1; row <= maxRows; row++) {
    for (let col = 1; col + span - 1 <= cols; col++) {
      let free = true
      for (let c = col; c < col + span && free; c++) if (taken.has(`${row}:${c}`)) free = false
      if (free) {
        for (let c = col; c < col + span; c++) taken.add(`${row}:${c}`)
        return { row, col, span }
      }
    }
  }
  return null
}

const rowsOf = (cells: (MacroCell | null)[]) => cells.reduce((m, c) => Math.max(m, c?.row ?? 0), 0)

/** Packs every item, each in the first free run wide enough for it in reading order (a short name
 *  fills the hole a wide one left at a row's end); `reserved` cells are taken first. */
function packAll(spans: number[], cols: number, maxRows: number, reserved: MacroCell[] = []): MacroCell[] | null {
  const taken: Taken = new Set(reserved.map((c) => `${c.row}:${c.col}`))
  const cells: MacroCell[] = []
  for (const span of spans) {
    const cell = place(taken, span, cols, maxRows)
    if (!cell) return null
    cells.push(cell)
  }
  return cells
}

/**
 * Lays the macro buttons out.
 * @param spans   columns each item needs, in the editor's order; the last `keep` are always shown
 *                (Continue / Stop while a macro runs)
 * @param cols    columns in the grid
 * @param maxRows rows the column has room for (Infinity: no limit)
 * @param open    the operator opened the fold
 */
export function layoutMacros(spans: number[], cols: number, maxRows: number, open: boolean, keep = 0): MacroFoldLayout {
  const n = spans.length
  cols = Math.max(1, Math.floor(cols))
  const limit = Number.isFinite(maxRows) ? Math.max(1, Math.floor(maxRows)) : n + 1
  const every = spans.map((_, i) => i)
  const all = packAll(spans, cols, limit)
  if (all) return { shown: every, cells: all, toggle: null, rows: rowsOf(all) }
  if (open) {
    // Every item, then "Less" in the last cell of the last row (a new row when that cell is taken).
    for (let rows = 1; rows <= n + 1; rows++) {
      const toggle = { row: rows, col: cols, span: 1 }
      const cells = packAll(spans, cols, rows, [toggle])
      if (cells) return { shown: every, cells, toggle, rows }
    }
  }
  // Folded: "N more" takes the last cell of the last row. The kept items go first in line, then the
  // macros in the editor's order, each where it fits; one that does not fit waits behind "more" and a
  // later, shorter one may take its place.
  const foldable = n - keep
  for (let dropFromEnd = 0; dropFromEnd <= foldable; dropFromEnd++) {
    const toggle = { row: limit, col: cols, span: 1 }
    const taken: Taken = new Set([`${limit}:${cols}`])
    const candidates = every.slice(0, foldable - dropFromEnd)
    const kept = every.slice(foldable)
    // macros first so they keep their reading order; kept items must then still fit
    const placed = new Map<number, MacroCell>()
    for (const i of candidates) {
      const cell = place(taken, spans[i], cols, limit)
      if (cell) placed.set(i, cell)
    }
    let fits = true
    for (const i of kept) {
      const cell = place(taken, spans[i], cols, limit)
      if (!cell) { fits = false; break }
      placed.set(i, cell)
    }
    if (!fits) continue
    const shown = every.filter((i) => placed.has(i))
    return { shown, cells: shown.map((i) => placed.get(i)!), toggle, rows: limit }
  }
  return { shown: [], cells: [], toggle: { row: 1, col: cols, span: 1 }, rows: 1 }
}

/** Rows that fit: the rows on screen now plus whole rows of spare column height (minus when over). */
export function fitRows(rowsNow: number, spare: number, rowPitch: number): number {
  if (!(rowPitch > 0)) return Number.POSITIVE_INFINITY
  return Math.max(1, rowsNow + Math.floor((spare + 0.5) / rowPitch))
}
