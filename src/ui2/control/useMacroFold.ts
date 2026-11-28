// Control > Macros (plan P2-6): measures the macro grid and its column, and lays the buttons out with
// macroFold.ts - a long name gets the cells it needs, the column shows the rows it has room for, and
// the rest wait behind "N more". The open/folded choice is remembered per machine for the session.
import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { fitRows, layoutMacros, macroSpan, type MacroFoldLayout } from './macroFold'

export interface MacroFoldItem {
  /** The words the button shows. */
  name: string
  /** The short form a narrow column shows instead (Park 1 -> P1), when there is one. */
  short?: string
  /** The button leads with a glyph (a park). */
  glyph?: boolean
  /** Width beside the button in the same cell (the TC chip of a position macro). */
  besideWidth?: number
}

const openByMachine = new Map<string, boolean>()

let canvas: HTMLCanvasElement | null = null
function textWidth(text: string, font: string): number {
  canvas ??= document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) return 0
  ctx.font = font
  return ctx.measureText(text).width
}

/** A computed-style length ("12px") as a number of CSS pixels; 0 when it is not one. */
const px = (v: string) => {
  const n = Number(String(v).trim().replace(/px$/, ''))
  return Number.isFinite(n) ? n : 0
}

interface Geometry { cols: number; spans: number[]; maxRows: number }

const sameGeometry = (a: Geometry | null, b: Geometry) =>
  !!a && a.cols === b.cols && a.maxRows === b.maxRows && a.spans.length === b.spans.length
  && a.spans.every((s, i) => s === b.spans[i])

/** Room left in the macro grid's column: + px when more rows would fit, - px when it runs over.
 *  A column that scrolls is measured against its own box; a column that is only as tall as its
 *  cards (a tall screen) against the foot of the Control run area that holds it. */
function columnSpare(col: HTMLElement): number {
  const box = col.getBoundingClientRect()
  let bottom = box.top
  for (const child of Array.from(col.children)) {
    const r = (child as HTMLElement).getBoundingClientRect()
    if (r.height > 0 || r.width > 0) bottom = Math.max(bottom, r.bottom)
  }
  const s = getComputedStyle(col)
  if (col.scrollHeight > col.clientHeight + 1) return col.clientHeight - px(s.paddingBottom) - (bottom - box.top + col.scrollTop)
  const run = col.closest<HTMLElement>('.ui2-control-run')
  const aside = col.parentElement
  const floor = Math.min(
    run ? run.getBoundingClientRect().bottom : window.innerHeight,
    window.innerHeight,
  ) - (aside ? px(getComputedStyle(aside).marginBottom) + px(getComputedStyle(aside).paddingBottom) : 0)
  return floor - px(s.paddingBottom) - bottom
}

export function useMacroFold(enabled: boolean, machineId: string, items: MacroFoldItem[], keep: number) {
  const gridRef = useRef<HTMLDivElement | null>(null)
  const [geometry, setGeometry] = useState<Geometry | null>(null)
  const [open, setOpenState] = useState(() => openByMachine.get(machineId) ?? false)
  const setOpen = useCallback((next: boolean) => {
    openByMachine.set(machineId, next)
    setOpenState(next)
  }, [machineId])

  const layout: MacroFoldLayout | null = enabled && geometry && geometry.spans.length === items.length
    ? layoutMacros(geometry.spans, geometry.cols, geometry.maxRows, open, keep)
    : null
  const rowsNow = layout?.rows ?? 0
  const key = items.map((i) => `${i.name}|${i.short ?? ''}|${i.glyph ? 1 : 0}|${i.besideWidth ?? 0}`).join('\n')

  const measure = useCallback(() => {
    const grid = gridRef.current
    if (!enabled || !grid) return
    const gs = getComputedStyle(grid)
    const cols = Math.max(1, gs.gridTemplateColumns.split(' ').filter(Boolean).length)
    const gap = px(gs.columnGap)
    const cellWidth = (grid.clientWidth - px(gs.paddingLeft) - px(gs.paddingRight) - gap * (cols - 1)) / cols
    const btn = grid.querySelector<HTMLElement>('.control-macro-btn:not([data-macro-toggle])')
    const name = btn?.querySelector<HTMLElement>('.control-macro-name') ?? null
    if (!btn || !name) return
    const bs = getComputedStyle(btn)
    const ns = getComputedStyle(name)
    const chrome = px(bs.paddingLeft) + px(bs.paddingRight) + px(bs.borderLeftWidth) + px(bs.borderRightWidth) + 2
    // a park button's glyph, where the column still shows it
    const glyph = grid.querySelector<HTMLElement>('.control-macro-btn > svg, .control-macro-btn > .kit-icon')
    const glyphWidth = glyph && glyph.getClientRects().length > 0 ? glyph.getBoundingClientRect().width + px(bs.columnGap || bs.gap) : 0
    const shortProbe = grid.querySelector<HTMLElement>('.control-macro-name[data-short]')
    const shortOn = !!shortProbe && !['none', 'normal', ''].includes(getComputedStyle(shortProbe, '::after').content)
    const shortFont = shortProbe ? getComputedStyle(shortProbe, '::after').font : ns.font
    const spans = items.map((item) => {
      const words = shortOn && item.short ? textWidth(item.short, shortFont) : textWidth(item.name, ns.font)
      const need = Math.ceil(words + chrome + (item.glyph ? glyphWidth : 0) + (item.besideWidth ?? 0))
      return macroSpan(need, cellWidth, gap, cols)
    })
    const rowPitch = btn.getBoundingClientRect().height + px(gs.rowGap)
    const col = grid.closest<HTMLElement>('.ui2-control-col-scroll')
    const maxRows = col && rowsNow > 0 ? fitRows(rowsNow, columnSpare(col), rowPitch) : (geometry?.maxRows ?? Number.POSITIVE_INFINITY)
    const next = { cols, spans, maxRows }
    setGeometry((prev) => (sameGeometry(prev, next) ? prev : next))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, key, rowsNow])

  useLayoutEffect(() => { measure() })

  useLayoutEffect(() => {
    const grid = gridRef.current
    if (!enabled || !grid || typeof ResizeObserver === 'undefined') return
    const col = grid.closest<HTMLElement>('.ui2-control-col-scroll')
    const ro = new ResizeObserver(() => measure())
    ro.observe(grid)
    if (col) {
      ro.observe(col)
      for (const child of Array.from(col.children)) ro.observe(child)
    }
    return () => ro.disconnect()
  }, [enabled, measure])

  return { gridRef, layout, open, setOpen }
}
