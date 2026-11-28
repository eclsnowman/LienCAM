// Owner 11-07: reveal detail only when its physical feature is large enough on screen.
// Layout uses real screen pixels, including CSS zoom; a minimum-length drawn grip is not a feature.
import { useEffect } from 'react'
import { useUiPrefs } from '../../store/uiPrefs'
import { getViewport } from '../../store/slices/setup'
import { viewFurnitureRects, type Rect } from '../../components/model3d/inview/boxPlacement'
import { cssZoomOf } from '../../components/model3d/inview/cssZoom'

interface Point { x: number; y: number; z: number }
type Project = (point: Point) => { x: number; y: number } | null

export function projectedFeaturePx(project: Project, anchor: Point, span: number): number {
  const a = project(anchor)
  if (!a || !Number.isFinite(span) || span <= 0) return 0
  // The largest of three orthogonal diameters handles top and side views alike.
  return Math.max(...(['x', 'y', 'z'] as const).map(axis => {
    const b = project({ ...anchor, [axis]: anchor[axis] + span })
    return b ? Math.hypot(b.x - a.x, b.y - a.y) : 0
  }))
}
export interface ViewEditCandidate {
  id: string; priority: number; px: number; minPx: number; rects: Rect[]
}
const collides = (a: Rect, b: Rect) => a.x < b.x + b.w + 4 && b.x < a.x + a.w + 4
  && a.y < b.y + b.h + 4 && b.y < a.y + a.h + 4

/** Stable priority order: the key handle wins, then secondary edits, then feature labels. */
export function visibleViewEdits(items: ViewEditCandidate[], bounds: Rect, obstacles: readonly Rect[] = []): Set<string> {
  const occupied: Rect[] = [...obstacles]
  const visible = new Set<string>()
  for (const item of [...items].sort((a, b) => a.priority - b.priority)) {
    if (!Number.isFinite(item.px) || item.px < item.minPx || item.rects.length === 0) continue
    if (item.rects.some(r => r.w <= 0 || r.h <= 0 || r.x < bounds.x || r.y < bounds.y
      || r.x + r.w > bounds.x + bounds.w || r.y + r.h > bounds.y + bounds.h
      || occupied.some(o => collides(r, o)))) continue
    visible.add(item.id)
    occupied.push(...item.rects)
  }
  return visible
}

/** Shared surfaces opt in at their frame, not at individual screens. Read the document so
 * portals and the view's sibling panels count too. Hidden/folded surfaces reserve no space. */
function floatingObstacles(doc: Document, toView: (r: DOMRect) => Rect): Rect[] {
  const surfaces = doc.querySelectorAll<HTMLElement>(
    '[data-view-obstacle], [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [role="tooltip"], [popover]',
  )
  return [...surfaces].filter(el => el.getClientRects().length > 0 && !el.closest('[data-view-edit]')
    && el.checkVisibility({ visibilityProperty: true, opacityProperty: true }))
    .flatMap(el => [...el.getClientRects()].filter(r => r.width > 0 && r.height > 0).map(toView))
}

/** One layout pass after the existing handle placement loops, shared by handles and feature tags.
 * Hidden items keep their measurements, so zoom can reveal them without rebuilding the edits. */
export function useViewEditDensity(): void {
  const enabled = useUiPrefs(s => s.editInView)
  useEffect(() => {
    if (!enabled) return
    let frame = 0
    const tick = () => {
      frame = requestAnimationFrame(tick)
      const view = document.querySelector<HTMLElement>('[data-testid="ui2-view"]')
      const vp = getViewport() as { worldPointToScreen?: Project } | null
      if (!view) return
      const at = view.getBoundingClientRect()
      const zoom = cssZoomOf(view)
      const rect = (r: DOMRect): Rect => ({ x: (r.x - at.x) / zoom, y: (r.y - at.y) / zoom, w: r.width / zoom, h: r.height / zoom })
      const elements = [...view.querySelectorAll<HTMLElement>('[data-view-edit]')]
      const candidates = elements.map(el => {
        let px = Number(el.dataset.densityPx ?? 0)
        if (el.dataset.densityWorld && vp?.worldPointToScreen) {
          const [x, y, z, span] = JSON.parse(el.dataset.densityWorld) as number[]
          px = projectedFeaturePx(p => vp.worldPointToScreen!(p), { x, y, z }, span!)
        }
        const boxes = el.matches('.ui2-cornergap-tag') ? [el] : [...el.querySelectorAll<HTMLElement>('.inview-box, .inview-grip')]
        return { id: el.dataset.viewEdit!, priority: Number(el.dataset.densityPriority), px,
          minPx: Number(el.dataset.densityMin), rects: boxes.map(b => rect(b.getBoundingClientRect())) }
      })
      // Owner 2026-11-08 (#673 + #680): view furniture plus every floating surface in the document, all in view pixels.
      const visible = visibleViewEdits(candidates, { x: 0, y: 0, w: view.clientWidth, h: view.clientHeight },
        [...viewFurnitureRects(view), ...floatingObstacles(view.ownerDocument, rect)])
      for (const el of elements) {
        const hidden = String(!visible.has(el.dataset.viewEdit!))
        if (el.dataset.densityHidden !== hidden) el.dataset.densityHidden = hidden
        // A field removed by zoom must not retain keyboard focus invisibly.
        if (hidden === 'true' && el.contains(document.activeElement)) (document.activeElement as HTMLElement)?.blur()
      }
      for (const mark of view.querySelectorAll<SVGElement>('[data-density-mark]')) {
        mark.style.visibility = visible.has(mark.dataset.densityMark!) ? 'visible' : 'hidden'
      }
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [enabled])
}
