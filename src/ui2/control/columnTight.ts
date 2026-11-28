// Jog fit (the owner, 2026-11-04): a side column is "tight" when what it holds is taller than the
// column. Measured, never a window size: the column's own height against its body's content
// height plus the section placed under the body (the Run section in a compact window). Tightness
// has levels, each giving more height back, and the column takes the lowest level that fits:
//   1 (option B): the Run section drops its title row and its explainer line, and Home All moves
//     up beside the jog pad;
//   2 ("B - tighten on short screens", the owner 6:12 PM CT): the Jog header drops its step/feed
//     readout while the panel is open, and the Jog body, its header and the column close their
//     padding and gaps to 4 px.
// No control changes size at any level. Each level's need is remembered when it is measured, so
// giving height back can never make the column look roomy again (no flicker): a level ends only
// when the column itself is tall enough for the level below.
import { useLayoutEffect, useRef, useState, type RefObject } from 'react'

export const MAX_TIGHT_LEVEL = 2

export function columnNeedsMore(need: number, available: number): boolean {
  return need > available + 0.5
}

/** Height a column's content wants at its current level: the body's content, the section under it, and the gap. */
export function columnNeed(aside: HTMLElement): number {
  const body = aside.firstElementChild as HTMLElement | null
  if (!body) return 0
  const below = [...aside.children].slice(1) as HTMLElement[]
  // a CSS length in px, not a number an operator reads: the row gap the column lays out with
  const gap = Number(getComputedStyle(aside).rowGap.replace(/px$/, '')) || 0
  return below.reduce((sum, el) => sum + el.getBoundingClientRect().height + gap, body.scrollHeight)
}

/** The next level from the current one: up while this level does not fit, down when the level below fits. */
export function nextTightLevel(level: number, needs: readonly (number | undefined)[], available: number, max = MAX_TIGHT_LEVEL, canGrow = true): number {
  const here = needs[level]
  if (canGrow && here !== undefined && columnNeedsMore(here, available) && level < max) return level + 1
  const below = level > 0 ? needs[level - 1] : undefined
  if (below !== undefined && !columnNeedsMore(below, available)) return level - 1
  return level
}

export function useColumnTight(asideRef: RefObject<HTMLElement | null>, enabled: boolean): number {
  const [level, setLevel] = useState(0)
  const needs = useRef<(number | undefined)[]>([])
  const levelRef = useRef(0)
  useLayoutEffect(() => {
    const aside = asideRef.current
    if (!enabled || !aside || typeof ResizeObserver === 'undefined') {
      levelRef.current = 0
      setLevel(0)
      return
    }
    // a frame queued by this effect must never act after its cleanup (Arrange turning the hook
    // off, or the column unmounting): it is cancelled, and a frame already running sees disposed
    const col: HTMLElement = aside
    let disposed = false
    let frame = 0
    const later = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(measure)
    }
    function measure() {
      if (disposed) return
      // only measure a level once the column shows it (the attribute lands with React's commit)
      if (Number(col.dataset.tight ?? 0) !== levelRef.current) {
        later()
        return
      }
      needs.current[levelRef.current] = columnNeed(col)
      const next = nextTightLevel(levelRef.current, needs.current, col.clientHeight)
      if (next !== levelRef.current) {
        levelRef.current = next
        setLevel(next)
        // measure the new level once it is laid out, even if no observed box changes size
        later()
      }
    }
    const observer = new ResizeObserver(measure)
    observer.observe(aside)
    const body = aside.firstElementChild
    if (body) for (const child of body.children) observer.observe(child)
    for (const el of [...aside.children].slice(1)) observer.observe(el)
    measure()
    return () => {
      disposed = true
      cancelAnimationFrame(frame)
      observer.disconnect()
    }
  }, [asideRef, enabled])
  return level
}

/** Owner 11-11: "I do not want the combined tab unless the users super low res requires it. Only do
 *  it if required to avoid scroll bars." A column's panels share one tab stack only when they would
 *  otherwise scroll, and only as many as it takes: level 0 keeps every panel open, level n puts the
 *  column's lowest n + 1 candidates in one stack. Measured and remembered per level, as the tight
 *  levels are, so the column never flickers between levels. `canGrow` holds the next level back
 *  (the right column tightens first). The column shows its level as `data-stack-level`. */
/** Height of the panels that are never combined (not the tab stack, not a panel that may join it),
 *  in the same layout px as scrollHeight. */
export function openPanelsHeight(aside: HTMLElement, candidates: readonly string[]): number {
  const body = aside.firstElementChild
  if (!body) return 0
  return [...body.children].reduce((sum, el) => (el instanceof HTMLElement && !el.classList.contains('ui2-control-stack')
    && !candidates.includes(el.dataset.module ?? '') ? sum + el.offsetHeight : sum), 0)
}

/** A lower level's remembered need, moved by however much the open panels grew or shrank since it
 *  was measured (Machine folded again, a fold opened): the stack itself never counts. */
export function adjustedNeeds(needs: readonly ({ need: number; open: number } | undefined)[], openNow: number): (number | undefined)[] {
  return needs.map(n => (n === undefined ? undefined : n.need + openNow - n.open))
}

export function useColumnStackLevel(asideRef: RefObject<HTMLElement | null>, enabled: boolean, candidates: readonly string[], canGrow: boolean): number {
  const max = Math.max(0, candidates.length - 1)
  const key = candidates.join(' ')
  const [level, setLevel] = useState(0)
  const needs = useRef<({ need: number; open: number } | undefined)[]>([])
  const levelRef = useRef(0)
  const grow = useRef(canGrow)
  grow.current = canGrow
  useLayoutEffect(() => {
    const aside = asideRef.current
    if (!enabled || max < 1 || !aside || typeof ResizeObserver === 'undefined') {
      levelRef.current = 0
      needs.current = []
      setLevel(0)
      return
    }
    const col: HTMLElement = aside
    let disposed = false
    let frame = 0
    const later = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(measure)
    }
    function measure() {
      if (disposed) return
      // a column that is not laid out (another Control view is showing) is never measured
      if (col.clientHeight === 0) return
      if (Number(col.dataset.stackLevel ?? 0) !== levelRef.current) {
        later()
        return
      }
      const open = openPanelsHeight(col, key.split(' '))
      needs.current[levelRef.current] = { need: columnNeed(col), open }
      const next = nextTightLevel(levelRef.current, adjustedNeeds(needs.current, open), col.clientHeight, max, grow.current)
      if (next !== levelRef.current) {
        levelRef.current = next
        setLevel(next)
        later()
      }
    }
    // the panels change with the level (a stack replaces them), so this effect runs again per level
    const observer = new ResizeObserver(measure)
    observer.observe(aside)
    const body = aside.firstElementChild
    if (body) for (const child of body.children) observer.observe(child)
    measure()
    return () => {
      disposed = true
      cancelAnimationFrame(frame)
      observer.disconnect()
    }
  }, [asideRef, enabled, max, key, canGrow, level])
  return Math.min(level, Math.max(0, max))
}

/** The panels a measured stack level combines: none at level 0, else the lowest level + 1 candidates. */
export function stackAtLevel<T>(candidates: readonly T[], level: number): readonly T[] {
  return level < 1 || candidates.length < 2 ? [] : candidates.slice(-Math.min(candidates.length, level + 1))
}
