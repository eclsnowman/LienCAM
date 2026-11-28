// WO-3378: the smallest inside corner and the narrowest gap of what is picked, and which library
// tools fit them. Picked is the selected operation's own loops (its part and the loops it cuts), else
// the selected part's closed loops. The card shows two short measures and a selected-tool warning;
// fitting tools are hover-only. A ring marks the corner and a line marks the gap, with their numbers, drawn
// over the view at the part's own points. View only: nothing here changes an operation.
import type { CSSProperties } from 'react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useText } from '../../i18n'
import { cornerGapReport } from '../../lib/geometry/cornerGap'
import { useCamStore } from '../../store'
import type { ImportedGeometry } from '../../types'
import { mm, pickedLoops } from './cornerGapPick'
import { cssZoomOf } from '../../components/model3d/inview/cssZoom'
import { useUiPrefs } from '../../store/uiPrefs'
import { useViewEditDensity } from './viewEditDensity'
import './cornerGapOverlay.css'

interface SpotViewport {
  partPointToScreen?(geoId: string, p: { x: number; y: number; z: number }): { x: number; y: number } | null
  worldPointToScreen?(p: { x: number; y: number; z: number }): { x: number; y: number } | null
}
const viewport = (): SpotViewport | undefined => Reflect.get(window, '__cncViewport') as SpotViewport | undefined

/** A point of a loop as the view draws it: in the part's own frame, or in world space. */
interface Spot { readonly frame: 'part' | 'world'; readonly x: number; readonly y: number; readonly z: number }

/** Where the view draws a loop's (u, v) point, mirroring how it draws the loop itself: a layer
 *  projected onto a plane in the part's frame unflattens on that plane; a layer baked in world space
 *  (a mesh's projection) is world XY cast onto its plane; anything else lies flat in the part frame. */
function placeSpot(geometry: ImportedGeometry, loopId: string, p: { x: number; y: number }): Spot {
  const loop = (geometry.loops ?? []).find(l => l.id === loopId)
  const layer = (geometry.layers2d ?? []).find(l => l.id === loop?.layerId)
  const fp = layer?.projectionPlane
  if (!fp) return { frame: 'part', x: p.x, y: p.y, z: loop?.z ?? 0 }
  if (layer.frame === 'geometry_local') {
    return {
      frame: 'part',
      x: fp.origin.x + fp.xAxis.x * p.x + fp.yAxis.x * p.y,
      y: fp.origin.y + fp.xAxis.y * p.x + fp.yAxis.y * p.y,
      z: fp.origin.z + fp.xAxis.z * p.x + fp.yAxis.z * p.y,
    }
  }
  const n = { x: fp.xAxis.y * fp.yAxis.z - fp.xAxis.z * fp.yAxis.y, y: fp.xAxis.z * fp.yAxis.x - fp.xAxis.x * fp.yAxis.z, z: fp.xAxis.x * fp.yAxis.y - fp.xAxis.y * fp.yAxis.x }
  const z = Math.abs(n.z) > 1e-6 ? fp.origin.z - (n.x * (p.x - fp.origin.x) + n.y * (p.y - fp.origin.y)) / n.z : fp.origin.z
  return { frame: 'world', x: p.x, y: p.y, z }
}

function useScreen(geoId: string, spot: Spot | undefined) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  useEffect(() => {
    let frame = 0
    const tick = () => {
      const v = viewport()
      const s = !spot ? null : spot.frame === 'world' ? v?.worldPointToScreen?.(spot) ?? null : v?.partPointToScreen?.(geoId, spot) ?? null
      setAt(prev => (prev && s && Math.abs(prev.x - s.x) < 0.5 && Math.abs(prev.y - s.y) < 0.5 ? prev : s))
      if (spot) frame = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(frame)
  }, [geoId, spot])
  return at
}

/** The pick, kept as the same object while it names the same part record and the same loops.
 *  `project` changes on every operation update (a running compute's progress, a result landing),
 *  and the corner and gap report walks every loop pair, so re-measuring on each of those held the
 *  page thread for minutes in a job of several operations. Part records are replaced, never edited
 *  in place, so the same record and the same loop records are the same shape. */
function useStablePick(next: ReturnType<typeof pickedLoops>): ReturnType<typeof pickedLoops> {
  const kept = useRef(next)
  const prev = kept.current
  const same = prev === next || (!!prev && !!next && prev.geometry === next.geometry
    && prev.loops.length === next.loops.length && prev.loops.every((loop, i) => loop === next.loops[i]))
  if (!same) kept.current = next
  return kept.current
}

/** Feature tags keep their own anchor; the shared density pass drops collisions. */
function Tag({ at, id, px, children }: { at: { left: number; top: number }; id: string; px: number; children: string }) {
  return <span className="ui2-cornergap-tag" data-testid={`ui2-corner-gap-${id}-tag`} data-inview-label=""
    data-view-edit={id} data-density-priority="3" data-density-min="40" data-density-px={px} data-density-hidden="true"
    style={{ '--ui2-cornergap-left': `${at.left}px`, '--ui2-cornergap-top': `${at.top}px` } as CSSProperties}>{children}</span>
}

export function CornerGapOverlay() {
  const t = useText('ui2-corner-gap.wo3378') as unknown as (key: string, params?: Record<string, string | number>) => string
  const enabled = useUiPrefs(s => s.editInView)
  useViewEditDensity()
  const project = useCamStore(s => s.project)
  const opId = useCamStore(s => s.project.activeOperationId)
  const geoId = useCamStore(s => s.viewer.selectedGeometryId)
  const picked = useStablePick(useMemo(() => pickedLoops(project, opId, geoId), [project, opId, geoId]))
  const report = useMemo(() => (picked ? cornerGapReport(picked.loops) : null), [picked])
  const geometry = picked?.geometry
  const cornerAt = useMemo(() => (geometry && report?.corner ? placeSpot(geometry, report.corner.loopId, report.corner.at) : undefined), [geometry, report])
  const gapMid = useMemo(() => (geometry && report?.gap ? placeSpot(geometry, report.gap.loopIds[0], { x: (report.gap.from.x + report.gap.to.x) / 2, y: (report.gap.from.y + report.gap.to.y) / 2 }) : undefined), [geometry, report])
  const gapFrom = useMemo(() => (geometry && report?.gap ? placeSpot(geometry, report.gap.loopIds[0], report.gap.from) : undefined), [geometry, report])
  const gapTo = useMemo(() => (geometry && report?.gap ? placeSpot(geometry, report.gap.loopIds[1], report.gap.to) : undefined), [geometry, report])
  const id = picked?.geometry.id ?? ''
  const cornerScreen = useScreen(id, cornerAt)
  const gapA = useScreen(id, gapFrom)
  const gapB = useScreen(id, gapTo)
  const gapM = useScreen(id, gapMid)
  if (!enabled || !picked || !report || (!report.corner && !report.gap)) return null
  const corner = report.corner ? (report.corner.radius === 0 ? t('cornerSharp') : t('corner', { r: mm(report.corner.radius) })) : t('noCorner')
  const gap = report.gap ? t('gap', { w: mm(report.gap.width) }) : t('noGap')
  const viewEl = document.querySelector<HTMLElement>('[data-testid="ui2-view"]')
  // Marks share the furniture holder, whose origin stays between floating cards.
  const view = (viewEl?.querySelector('.ui2-overlays') ?? viewEl)?.getBoundingClientRect()
  // the marks are laid out inside the zoomed shell (Auto 1.5 at 3840): screen pixels from the view's
  // corner, divided once by its zoom (cssZoom.ts), or they land 1.5 times too far out (G1 captures)
  const zoom = cssZoomOf(viewEl)
  const local = (p: { x: number; y: number } | null) => (p && view ? { left: (p.x - view.left) / zoom, top: (p.y - view.top) / zoom } : null)
  const c = local(cornerScreen), a = local(gapA), b = local(gapB), m = local(gapM)
  const gapPx = gapA && gapB ? Math.hypot(gapA.x - gapB.x, gapA.y - gapB.y) : 0
  // A sharp corner has no diameter; its gap supplies the local feature's context.
  const cornerPx = report.corner && report.gap && report.gap.width > 0
    ? gapPx * (report.corner.radius > 0 ? 2 * report.corner.radius / report.gap.width : 1) : 0
  return (
    <>
      <svg className="ui2-cornergap-marks" aria-hidden="true">
        {c && <circle data-testid="ui2-corner-gap-ring" data-density-mark="corner" cx={c.left} cy={c.top} r={9} />}
        {a && b && <line data-testid="ui2-corner-gap-line" data-density-mark="gap" x1={a.left} y1={a.top} x2={b.left} y2={b.top} />}
      </svg>
      {c && <Tag at={{ left: c.left + 12, top: c.top - 10 }} id="corner" px={cornerPx}>{corner}</Tag>}
      {m && report.gap && <Tag at={{ left: m.left + 8, top: m.top + 6 }} id="gap" px={gapPx}>{gap}</Tag>}
    </>
  )
}
