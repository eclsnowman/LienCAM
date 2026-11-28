// In-view handles (B1): the running tool's values drawn where the work is. Each HandleSpec the open
// tool's card lists gets an arrow from the geometry and a small value box at its tip:
//   - drag the arrow's grip: the value follows the pointer along the arrow, in steps that follow
//     the zoom (Alt or Ctrl: free); a cheap prism shows at once while the real preview catches up;
//   - type in the box, or just start typing once the tool has its geometry: the first digit goes
//     into the box; Enter sets the value and runs OK, Up/Down step it (Shift x10, Alt x0.1);
//   - the card on the right edits the same field.
// The arrow, its grip and the box are placed every frame from a ref (no React render per frame),
// and while dragging the card's field (so the real preview) is written only when the pointer rests,
// or on release (restGate.ts): the proxy alone follows the pointer.
// Drawn in the view's own container, only under a host that turns handles on (InViewHostContext,
// provided by the New UI's ModelSceneRuntime): the old workbench page draws none.
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactElement, type RefObject } from 'react'
import { NumberField, Tooltip } from '../../kit'
import { useText } from '../../../i18n'
import { useTypeAhead } from '../../../commands'
import type { SceneRuntime } from '../sceneRuntime'
import { getRunningCard, useRunningCard, type RunningCard } from '../runtime/runningCard'
import { closestAxisParam } from './axisDrag'
import { arcPoint, faceArc, handleTip, planeArc, type HandleSpec } from './handleSpec'
import { InViewHostContext } from './host'
import { edgeToolAxis } from './edgeFrame'
import { buildPrismProxy, type PrismProxyObject } from './prismProxy'
import { asHex } from '../../../theme/viewportColors'
import { snapStep, snapValue } from './snapStep'
import { inViewProbe } from './probe'
import { useRestGate } from './restGate'
import { previewActivity } from '../previewActivity'
import { place, tenth, vec } from './placeHandle'
import { isClear, placeBox, viewFurnitureRects, viewLabelRects, type Obstacles } from './boxPlacement'
import { clampBox, createBoxDrops, dragBoxTo, type BoxDrops, type BoxPoint } from './boxDrop'
import { cssZoomOf } from './cssZoom'
import './inview.css'

/** Where the box sits from the grip (px). */
const BOX_OFFSET = { x: 14, y: -14 }
/** How far beyond the grip the box starts, along the arrow (px). */
const BOX_GAP = 16
/** After release the proxy stays this long, covering the released value's preview compute. */
const PROXY_HOLD_MS = 400
/** P2-18: the pointer has rested this long mid-drag, with no value waiting and no preview computing: paint the
 *  fine tessellation the drag's coarse previews owe (previewActivity.ts). */
const REFINE_REST_MS = 350




/** Where a pointer ray meets an angular handle's plane, as degrees from its 0 direction
 *  (-180..180), or null when the ray runs along the plane. */
function rayAngle(ray: { origin: { x: number; y: number; z: number }; direction: { x: number; y: number; z: number } }, spec: HandleSpec): number | null {
  const n = spec.dir
  const d = [ray.direction.x, ray.direction.y, ray.direction.z]
  const den = d[0] * n[0] + d[1] * n[1] + d[2] * n[2]
  if (Math.abs(den) < 1e-6) return null
  const o = [ray.origin.x, ray.origin.y, ray.origin.z]
  const c = spec.anchor
  const t = ((c[0] - o[0]) * n[0] + (c[1] - o[1]) * n[1] + (c[2] - o[2]) * n[2]) / den
  const v = [o[0] + d[0] * t - c[0], o[1] + d[1] * t - c[1], o[2] + d[2] * t - c[2]]
  const ref = spec.ref ?? [1, 0, 0]
  const side = [n[1] * ref[2] - n[2] * ref[1], n[2] * ref[0] - n[0] * ref[2], n[0] * ref[1] - n[1] * ref[0]]
  const x = v[0] * ref[0] + v[1] * ref[1] + v[2] * ref[2]
  const y = v[0] * side[0] + v[1] * side[1] + v[2] * side[2]
  return (Math.atan2(y, x) * 180) / Math.PI
}



/** What a handle edits: the running tool's card in the Model view, or the operation the Toolpath
 *  view shows (G1). Only `setField` is needed; the tool's OK and Cancel are read from the running
 *  card when the handle takes the tool's keys. */
export interface HandleCard {
  setField(id: string, value: number): void
}

/** The view a handle is drawn over: the Model view's runtime, or the Toolpath view's adapter on
 *  the CAM viewport (src/ui2/toolpath/DepthArrow.tsx). */
export type HandleRuntime = Pick<SceneRuntime, 'projectToCanvas' | 'screenToRay' | 'addObject' | 'removeObject' | 'requestRender'>

/** Screen pixels the tip moves per unit of value (for the zoom-following step). */
function pxPerUnit(runtime: HandleRuntime, spec: HandleSpec, value = 0): number {
  if (spec.kind === 'angular') {
    const a = runtime.projectToCanvas(vec(arcPoint(spec, value)))
    const b = runtime.projectToCanvas(vec(arcPoint(spec, value + 1)))
    return a === null || b === null ? 0 : Math.hypot(b.x - a.x, b.y - a.y)
  }
  const a = runtime.projectToCanvas(vec(spec.anchor))
  const b = runtime.projectToCanvas(vec(handleTip(spec, 1)))
  return a === null || b === null ? 0 : Math.hypot(b.x - a.x, b.y - a.y)
}


function proxyColor(host: Element): string {
  const accent = getComputedStyle(host).getPropertyValue('--accent').trim()
  return accent === '' ? asHex('--accent') : accent
}

/** What one handle's box must stay clear of: the boxes of the handles drawn before it (so two
 *  boxes never chase each other), every other handle's arrow, arc and grip, and the view's own
 *  labels over the part (the Narrowest gap number, #515). Read from the live layer each frame;
 *  `sig` changes whenever any of them moves. */
function siblingObstacles(host: HTMLElement, ownGrip: Element | null, ownLine: Element | null, ownArc: Element | null,
  ownBox: HTMLElement | null): { obstacles: Obstacles; sig: string } {
  const o: Obstacles = { rects: [...viewLabelRects(host), ...viewFurnitureRects(host)], segs: [] }
  const shown = (el: Element) => (el as HTMLElement | SVGElement).style.visibility !== 'hidden'
  for (const b of host.querySelectorAll<HTMLElement>('.inview-box')) {
    if (b === ownBox) break
    if (b.dataset.bx === undefined || !shown(b)) continue
    o.rects.push({ x: Number(b.dataset.bx), y: Number(b.dataset.by), w: b.offsetWidth, h: b.offsetHeight })
  }
  for (const g of host.querySelectorAll<HTMLElement>('.inview-grip')) {
    if (g === ownGrip || g.dataset.gx === undefined || !shown(g)) continue
    const r = g.offsetWidth / 2
    o.rects.push({ x: Number(g.dataset.gx) - r, y: Number(g.dataset.gy) - r, w: 2 * r, h: 2 * r })
  }
  for (const l of host.querySelectorAll<SVGElement>('line.inview-arrow-line')) {
    if (l === ownLine || !shown(l) || !l.hasAttribute('x1')) continue
    const n = (a: string) => Number(l.getAttribute(a))
    o.segs.push({ x1: n('x1'), y1: n('y1'), x2: n('x2'), y2: n('y2') })
  }
  for (const a of host.querySelectorAll<SVGElement>('polyline.inview-arrow-line')) {
    if (a === ownArc || !shown(a)) continue
    const pts = (a.getAttribute('points') ?? '').trim().split(/\s+/).filter(Boolean).map((q) => q.split(',').map(Number))
    for (let i = 1; i < pts.length; i += 1) o.segs.push({ x1: pts[i - 1][0], y1: pts[i - 1][1], x2: pts[i][0], y2: pts[i][1] })
  }
  const sig = o.rects.map((r) => `${tenth(r.x)},${tenth(r.y)},${r.w},${r.h}`).join(';') + '/' + o.segs.map((q) => `${tenth(q.x1)},${tenth(q.y1)},${tenth(q.x2)},${tenth(q.y2)}`).join(';')
  return { obstacles: o, sig }
}

export interface LinearHandleProps {
  spec: HandleSpec
  card: HandleCard
  runtimeRef: RefObject<HandleRuntime | null>
  canvasRef: RefObject<HTMLCanvasElement | null>
  host: HTMLElement
  /** 'tool' (the Model view): Enter runs the tool's OK once it is ready and one Esc cancels the
   *  tool. 'field' (the Toolpath view, G1): there is no tool to finish; Enter sets the value (one
   *  undo step) and Esc drops what was typed, as in the card's own field. */
  keys?: 'tool' | 'field'
  /** 'rest' (the Model view): a drag writes the field each time the pointer rests, so the real
   *  preview follows. 'release' (G1): a drag writes once, on release, so a drag is one undo step. */
  writes?: 'rest' | 'release'
  /** P2-27: where the open tool's boxes were dragged to (boxDrop.ts). With it the box drags aside and
   *  stays where dropped; without it (the Toolpath view) the box always tracks its handle. */
  drops?: BoxDrops
}

export function LinearHandle({ spec, card, runtimeRef, canvasRef, host, keys = 'tool', writes = 'rest', drops }: LinearHandleProps): ReactElement {
  const t = useText('ui2-model.wo3310')
  const [shown, setShown] = useState(spec.value)
  const live = useRef(spec.value)
  const dragging = useRef<{ pointerId: number; grab: number; last: number } | null>(null)
  const gate = useRestGate()
  const refineTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const proxyTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const proxy = useRef<PrismProxyObject | null>(null)
  const lineRef = useRef<SVGLineElement | null>(null)
  const arcRef = useRef<SVGPolylineElement | null>(null)
  const headRef = useRef<SVGPolygonElement | null>(null)
  const gripRef = useRef<HTMLDivElement | null>(null)
  const boxRef = useRef<HTMLDivElement | null>(null)
  const specRef = useRef(spec)
  const cardRef = useRef(card)
  useLayoutEffect(() => { specRef.current = spec; cardRef.current = card })

  // a value set from the card or the box (not by this drag) moves the handle
  useEffect(() => {
    if (dragging.current !== null) return
    live.current = spec.value
    setShown(spec.value)
  }, [spec.value])

  // place the arrow, grip and box every frame from the camera (orbit moves them without a render)
  useEffect(() => {
    let frame = 0
    let last = ''
    const tick = (): void => {
      frame = requestAnimationFrame(tick)
      const runtime = runtimeRef.current
      const p = runtime === null ? null : place(runtime, specRef.current, live.current, host)
      const others = p === null ? null : siblingObstacles(host, gripRef.current, lineRef.current, arcRef.current, boxRef.current)
      const key = p === null ? 'none' : `${tenth(p.ax)},${tenth(p.ay)},${tenth(p.tx)},${tenth(p.ty)},${p.arc ?? ''}|${others?.sig ?? ''}|${drops?.version ?? 0},${host.clientWidth}x${host.clientHeight}`
      if (key === last) return
      last = key
      const hidden = p === null
      for (const el of [gripRef.current, boxRef.current]) if (el !== null) el.style.visibility = hidden ? 'hidden' : 'visible'
      const isArc = p?.arc !== undefined
      if (lineRef.current !== null) lineRef.current.style.visibility = hidden || isArc ? 'hidden' : 'visible'
      if (arcRef.current !== null) arcRef.current.style.visibility = hidden || !isArc ? 'hidden' : 'visible'
      if (headRef.current !== null) headRef.current.style.visibility = hidden ? 'hidden' : 'visible'
      if (p === null) return
      if (p.arc !== undefined) arcRef.current?.setAttribute('points', p.arc)
      lineRef.current?.setAttribute('x1', String(p.ax))
      lineRef.current?.setAttribute('y1', String(p.ay))
      lineRef.current?.setAttribute('x2', String(p.tx))
      lineRef.current?.setAttribute('y2', String(p.ty))
      const ang = p.hx !== undefined && p.hy !== undefined ? Math.atan2(p.hy, p.hx) : Math.atan2(p.ty - p.ay, p.tx - p.ax)
      const hx = (dx: number, dy: number) => `${p.tx + dx * Math.cos(ang) - dy * Math.sin(ang)},${p.ty + dx * Math.sin(ang) + dy * Math.cos(ang)}`
      headRef.current?.setAttribute('points', `${hx(4, 0)} ${hx(-8, -5)} ${hx(-8, 5)}`)
      if (gripRef.current !== null) {
        gripRef.current.style.transform = `translate(${p.tx}px, ${p.ty}px)`
        gripRef.current.dataset.gx = String(p.tx)
        gripRef.current.dataset.gy = String(p.ty)
      }
      const dropped = drops?.get(specRef.current.fieldId)
      if (boxRef.current !== null && dropped !== undefined) {
        // P2-27: dragged aside: it stays where it was put (inside the view), whatever the handle does
        const { x, y } = clampBox(dropped, { w: boxRef.current.offsetWidth, h: boxRef.current.offsetHeight },
          { w: host.clientWidth, h: host.clientHeight })
        boxRef.current.style.visibility = 'visible'
        boxRef.current.style.transform = `translate(${x}px, ${y}px)`
        boxRef.current.dataset.bx = String(x)
        boxRef.current.dataset.by = String(y)
        boxRef.current.dataset.dropped = ''
      } else if (boxRef.current !== null) {
        delete boxRef.current.dataset.dropped
        const w = boxRef.current.offsetWidth
        const h = boxRef.current.offsetHeight
        // beyond the tip, on the side the arrow runs to, so two handles from one point (a hole's
        // diameter and depth) keep their boxes apart; a tip on its anchor keeps the old corner
        const dl = Math.hypot(Math.cos(ang), Math.sin(ang))
        const along = Math.hypot(p.tx - p.ax, p.ty - p.ay) > 2 || p.hx !== undefined
        const dx = along ? Math.cos(ang) / dl : 0
        const dy = along ? Math.sin(ang) / dl : 0
        const bx = along ? p.tx + dx * BOX_GAP + (dx < -0.3 ? -w : dx > 0.3 ? 0 : -w / 2) : p.tx + BOX_OFFSET.x
        const by = along ? p.ty + dy * BOX_GAP + (dy < -0.3 ? -h : dy > 0.3 ? 0 : -h / 2) : p.ty + BOX_OFFSET.y - h
        // clear of every other handle's box, arrow and grip in the view (measured, B8 bolt circle)
        const { x, y } = placeBox({ x: bx, y: by }, w, h, along ? { dx, dy } : { dx: 0, dy: -1 },
          others?.obstacles ?? { rects: [], segs: [] }, { w: host.clientWidth, h: host.clientHeight })
        // If the view is too crowded to place a field, keep it out of the panel's hit area.
        boxRef.current.style.visibility = isClear({ x, y, w, h }, { rects: viewFurnitureRects(host), segs: [] }) ? 'visible' : 'hidden'
        boxRef.current.style.transform = `translate(${x}px, ${y}px)`
        boxRef.current.dataset.bx = String(x)
        boxRef.current.dataset.by = String(y)
      }
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [runtimeRef, host, drops])

  // P2-27: drag the box (anywhere but its number field) out of the way; it stays where it is dropped.
  // A double-click on it puts it back on its handle.
  const boxDrag = useRef<{ pointerId: number; start: BoxPoint; grab: BoxPoint } | null>(null)
  const onField = (e: { target: EventTarget }): boolean =>
    e.target instanceof Element && e.target.closest('input, button, select, textarea') !== null
  const onBoxPointerDown = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const box = boxRef.current
    if (drops === undefined || box === null || e.button !== 0 || onField(e)) return
    e.preventDefault()
    e.stopPropagation()
    box.setPointerCapture(e.pointerId)
    boxDrag.current = { pointerId: e.pointerId, start: { x: Number(box.dataset.bx ?? 0), y: Number(box.dataset.by ?? 0) },
      grab: { x: e.clientX, y: e.clientY } }
    box.classList.add('inview-box--dragging')
  }
  const onBoxPointerMove = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const drag = boxDrag.current
    const box = boxRef.current
    if (drag === null || drag.pointerId !== e.pointerId || drops === undefined || box === null) return
    drops.set(specRef.current.fieldId, dragBoxTo(drag.start, drag.grab, { x: e.clientX, y: e.clientY }, cssZoomOf(host),
      { w: box.offsetWidth, h: box.offsetHeight }, { w: host.clientWidth, h: host.clientHeight }))
  }
  const onBoxPointerEnd = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const drag = boxDrag.current
    if (drag === null || drag.pointerId !== e.pointerId) return
    boxDrag.current = null
    try { e.currentTarget.releasePointerCapture(e.pointerId) } catch { /* already released */ }
    boxRef.current?.classList.remove('inview-box--dragging')
  }
  const onBoxDoubleClick = (e: React.MouseEvent<HTMLDivElement>): void => {
    if (drops === undefined || onField(e)) return
    drops.release(specRef.current.fieldId)
  }

  const dropProxy = (): void => {
    if (proxyTimer.current !== null) { clearTimeout(proxyTimer.current); proxyTimer.current = null }
    const runtime = runtimeRef.current
    if (proxy.current !== null) {
      runtime?.removeObject(proxy.current.object)
      proxy.current.dispose()
      proxy.current = null
      runtime?.requestRender()
    }
  }
  // P2-18: the fine pass of the coarse drag previews, once the pointer rests (re-armed while the kernel is busy)
  const stopRestRefine = (): void => {
    if (refineTimer.current !== null) clearTimeout(refineTimer.current)
    refineTimer.current = null
  }
  const armRestRefine = (): void => {
    stopRestRefine()
    refineTimer.current = setTimeout(function refineAtRest() {
      refineTimer.current = null
      if (dragging.current === null) return
      if (gate.waiting || !previewActivity.idle()) { refineTimer.current = setTimeout(refineAtRest, REFINE_REST_MS); return }
      previewActivity.refineNow()
    }, REFINE_REST_MS)
  }
  useEffect(() => () => {
    if (proxyTimer.current !== null) clearTimeout(proxyTimer.current)
    if (refineTimer.current !== null) clearTimeout(refineTimer.current)
    if (dragging.current !== null) previewActivity.endDrag(false)
    dropProxy()
  // eslint-disable-next-line react-hooks/exhaustive-deps -- unmount only
  }, [])

  const showProxy = (value: number): void => {
    const s = specRef.current
    const runtime = runtimeRef.current
    if (proxy.current === null || runtime === null || s.proxy === undefined) return
    const n = s.proxy.plane.normal
    const sign = s.dir[0] * n[0] + s.dir[1] * n[1] + s.dir[2] * n[2] < 0 ? -1 : 1
    const reach = value * s.scale
    if (s.proxySpan === 'both') proxy.current.setSpan(-reach, reach)
    else proxy.current.setSpan(0, sign * reach)
    runtime.requestRender()
  }

  // While a drag runs only the proxy follows the pointer; the card (and so the real preview) gets
  // the value once the pointer rests, or on release (restGate.ts).
  const released = useRef<number | null>(null)
  const write = (value: number): void => {
    if (writes === 'release') { released.current = value; return }
    gate.set(() => {
      previewActivity.sent()
      inViewProbe.writes += 1
      performance.mark('inview:write-start')
      cardRef.current.setField(specRef.current.fieldId, value)
      performance.measure('inview:write', 'inview:write-start')
    })
  }

  const rayParam = (e: ReactPointerEvent): number | null => {
    const runtime = runtimeRef.current
    const canvas = canvasRef.current
    if (runtime === null || canvas === null) return null
    const r = canvas.getBoundingClientRect()
    const ray = runtime.screenToRay(((e.clientX - r.left) / r.width) * 2 - 1, -(((e.clientY - r.top) / r.height) * 2 - 1))
    const s = specRef.current
    if (s.kind === 'angular') return rayAngle(ray, s)
    return closestAxisParam(ray.origin, ray.direction, vec(s.anchor), vec(s.dir))
  }

  // an OK waiting for the tool after Enter in the box; a drag or another key drops it
  const pendingApply = useRef<(() => void) | null>(null)
  useEffect(() => () => pendingApply.current?.(), [])
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>): void => {
    pendingApply.current?.()
    pendingApply.current = null
    if (e.button !== 0) return
    const param = rayParam(e)
    if (param === null) return
    e.preventDefault()
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    const s = specRef.current
    dragging.current = { pointerId: e.pointerId, grab: param - live.current * s.scale, last: param }
    gripRef.current?.classList.add('inview-grip--dragging')
    const runtime = runtimeRef.current
    if (runtime !== null && s.proxy !== undefined) {
      dropProxy()
      proxy.current = buildPrismProxy(s.proxy, proxyColor(host))
      if (proxy.current !== null) {
        runtime.addObject(proxy.current.object)
        showProxy(live.current)
      }
    }
    previewActivity.beginDrag()
    inViewProbe.beginDrag()
  }

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const drag = dragging.current
    if (drag === null || drag.pointerId !== e.pointerId) return
    const started = performance.now()
    // any pointer move (not only one that changes the snapped value) means the pointer is not resting
    gate.moved()
    armRestRefine()
    const param = rayParam(e)
    const runtime = runtimeRef.current
    if (param === null || runtime === null) return
    const s = specRef.current
    let at = param
    if (s.kind === 'angular') {
      // an angle wraps at +-180: keep the turn continuous from the last sample (a drag past half a
      // turn goes on to 270, 360)
      while (at - drag.last > 180) at -= 360
      while (at - drag.last < -180) at += 360
      drag.last = at
    }
    const raw = (at - drag.grab) / s.scale
    const snapped = snapValue(raw, snapStep(pxPerUnit(runtime, s, live.current)), s.min, e.altKey || e.ctrlKey)
    const v = s.max === undefined ? snapped : Math.min(s.max, snapped)
    if (v !== live.current) {
      live.current = v
      showProxy(v)
      setShown(v)
      write(v)
    }
    inViewProbe.moveCost(performance.now() - started)
  }

  const endDrag = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const drag = dragging.current
    if (drag === null || drag.pointerId !== e.pointerId) return
    dragging.current = null
    try { e.currentTarget.releasePointerCapture(e.pointerId) } catch { /* already released */ }
    gripRef.current?.classList.remove('inview-grip--dragging')
    stopRestRefine()
    // a value still waiting is sent now and its preview paints both passes; with none, the last coarse preview
    // gets its fine pass (P2-18)
    const valueFollows = gate.waiting || released.current !== null
    previewActivity.endDrag(!valueFollows)
    gate.flush()
    if (released.current !== null) {
      const value = released.current
      released.current = null
      cardRef.current.setField(specRef.current.fieldId, value)
    }
    // the proxy stays up while the released value's real preview is computed, so nothing blinks
    if (proxy.current !== null) proxyTimer.current = setTimeout(dropProxy, PROXY_HOLD_MS)
    inViewProbe.endDrag()
  }

  const onBoxKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    if (keys === 'field') return
    // the field commits its own Enter first; OK runs once that edit has rendered and the tool is
    // ready for it: a typed value restarts the tool's preview, and OK waits for it (applyBlocked)
    // instead of being dropped (fillet, chamfer and shell ignored Enter while their preview ran)
    pendingApply.current?.()
    pendingApply.current = e.key === 'Enter' ? applyWhenReady(getRunningCard) : null
  }
  // Esc in the box cancels the tool in one press, as Esc does anywhere else while it runs (the
  // prompt bar's Esc cap). Taken in the capture phase: the field's own Esc only reverts its draft,
  // and Fillet, Chamfer and Shell skip a typing target, so with the caret here Esc did nothing.
  const onBoxKeyDownCapture = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    if (e.key !== 'Escape' || keys === 'field') return
    e.preventDefault()
    e.stopPropagation()
    pendingApply.current?.()
    pendingApply.current = null
    ;(e.target as HTMLElement).blur?.()
    getRunningCard()?.cancel()
  }

  return (
    <>
      <svg className="inview-arrow" aria-hidden="true">
        <line ref={lineRef} className="inview-arrow-line" />
        <polyline ref={arcRef} className="inview-arrow-line inview-arrow-arc" data-testid={`inview-arc-${spec.fieldId}`} />
        <polygon ref={headRef} className="inview-arrow-head" />
      </svg>
      <Tooltip text={t('inviewDragHint')}>
        <div
          ref={gripRef}
          className="inview-grip"
          role="slider"
          aria-label={spec.label}
          aria-valuenow={shown}
          tabIndex={-1}
          data-testid={`inview-grip-${spec.fieldId}`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onLostPointerCapture={endDrag}
        />
      </Tooltip>
      {spec.box !== false && <div ref={boxRef} className={drops === undefined ? 'inview-box' : 'inview-box inview-box--movable'}
        data-testid={`inview-box-${spec.fieldId}`} data-inview-box="" onKeyDownCapture={onBoxKeyDownCapture} onKeyDown={onBoxKeyDown}
        onPointerDown={onBoxPointerDown} onPointerMove={onBoxPointerMove} onPointerUp={onBoxPointerEnd}
        onPointerCancel={onBoxPointerEnd} onLostPointerCapture={onBoxPointerEnd} onDoubleClick={onBoxDoubleClick}>
        {drops === undefined ? <span className="inview-box-label">{spec.label}</span>
          : <Tooltip text={t('inviewBoxMoveHint')}><span className="inview-box-label">{spec.label}</span></Tooltip>}
        <NumberField
          testId={`inview-value-${spec.fieldId}`}
          ariaLabel={spec.label}
          value={shown}
          quantity={spec.quantity}
          unitPrefs={spec.unitPrefs}
          precision={spec.precision}
          min={spec.min}
          {...(spec.max === undefined ? {} : { max: spec.max })}
          onChange={(v) => { if (v !== null) cardRef.current.setField(specRef.current.fieldId, v) }}
        />
      </div>}
    </>
  )
}

/** Run the card's OK as soon as it is ready: at once when nothing blocks it, else on the first frame
 *  the tool reports ready (no applyBlocked, no refusal shown). A typed value restarts the tool's
 *  preview, and the value typed on the way (the "10" before "1.5") can be refused for a moment, so
 *  neither is final while the preview runs. Gives up when the card closes or nothing settles within
 *  15 s (a value the tool can never take; the tool says why). Returns the cancel: a later edit
 *  drops a pending OK. */
/** How long a card asking for its dialog must hold still before Enter's OK runs (ms). */
const SETTLE_MS = 600

export function applyWhenReady(card: () => RunningCard | null, frame: (step: () => void) => void = requestAnimationFrame, now: () => number = () => performance.now()): () => void {
  const started = now()
  let live = true
  let seen: RunningCard | null = null
  let since = started
  const step = (): void => {
    if (!live) return
    const c = card()
    if (c === null) return
    // the card is republished on every change: note when this one first showed
    if (c !== seen) { seen = c; since = now() }
    // ready: nothing blocks OK, and either no dialog is asked for, or the card has held still for
    // SETTLE_MS (Draft always shows its two-step dialog; a refusal that stays is the tool's to show)
    if (c.applyBlocked === undefined && (c.needsDialog !== true || now() - since >= SETTLE_MS)) { live = false; c.apply(); return }
    if (now() - started < 15_000) frame(step)
  }
  frame(step)
  return () => { live = false }
}

/** Type-first: once the tool shows a handle, a digit typed anywhere but in a text field goes into
 *  the first handle's box, replacing the value it shows; Enter then sets it and runs OK. The key
 *  reaches it through the one shortcut manager (the app's type-ahead), ahead of any shortcut, so
 *  a digit never switches workspace while a box is up. */
function useTypeToStart(layer: RefObject<HTMLDivElement | null>, active: boolean): void {
  useTypeAhead(active, key => {
    if (!/^[0-9.,-]$/.test(key)) return false
    const input = layer.current?.querySelector<HTMLInputElement>('[data-inview-box] input')
    if (input === null || input === undefined) return false
    // the box takes this key, so a typed value starts with it (it replaces the shown value)
    input.focus()
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    setValue?.call(input, key)
    input.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  })
}

export interface InViewHandlesProps {
  runtimeRef: RefObject<SceneRuntime | null>
  canvasRef: RefObject<HTMLCanvasElement | null>
}

/** The open tool's handles, over the canvas. Nothing when the tool lists none. */
export function InViewHandles({ runtimeRef, canvasRef }: InViewHandlesProps): ReactElement | null {
  const inViewHost = useContext(InViewHostContext)
  const resolveEdge = inViewHost?.resolveEdge
  const resolveFaceRim = inViewHost?.resolveFaceRim
  const resolvePlane = inViewHost?.resolvePlane
  const card = useRunningCard()
  const listed = card?.handles
  // an edge or face-rim handle takes its place from the drawn body; one whose edge or face is not
  // drawn is left out
  const handles = useMemo(() => (listed ?? []).flatMap((spec): HandleSpec[] => {
    if (spec.edgeId === undefined && spec.faceId === undefined && spec.planeId === undefined) return [spec]
    const frame = spec.edgeId !== undefined ? resolveEdge?.(spec.edgeId) ?? null
      : spec.faceId !== undefined ? resolveFaceRim?.(spec.faceId) ?? null
        : resolvePlane?.(spec.planeId as string) ?? null
    if (frame === null) return []
    if (spec.kind === 'angular') {
      const placed = spec.faceId !== undefined ? faceArc(spec, frame) : planeArc(spec, frame)
      return placed === null ? [] : [placed]
    }
    // a fillet or chamfer: across the edge, into the arc's (or cut face's) middle
    const axis = spec.edgeTool === undefined ? null : edgeToolAxis(frame, spec.edgeTool)
    if (axis !== null) return [{ ...spec, anchor: frame.anchor, dir: axis.dir, scale: axis.scale }]
    return [{ ...spec, anchor: frame.anchor, dir: frame.dir }]
  }), [listed, resolveEdge, resolveFaceRim, resolvePlane])
  const [host, setHost] = useState<HTMLElement | null>(null)
  const layer = useRef<HTMLDivElement | null>(null)
  // P2-27: boxes dragged aside stay put while this tool is open; another tool starts them on their handles
  const drops = useMemo(() => createBoxDrops(), [])
  const toolKind = card?.kind ?? null
  useLayoutEffect(() => { drops.forTool(toolKind) }, [drops, toolKind])
  useLayoutEffect(() => {
    const next = canvasRef.current?.parentElement ?? null
    if (next !== host) setHost(next)
  })
  useTypeToStart(layer, inViewHost !== null && handles.length > 0)
  // drawn in place, beside the canvas in the view's own container (no portal)
  if (inViewHost === null || host === null || card === null || handles.length === 0) return null
  return (
    <div ref={layer} className="inview-layer" data-testid="inview-layer">
      {handles.map((spec) => (
        <LinearHandle key={spec.fieldId} spec={spec} card={card} runtimeRef={runtimeRef} canvasRef={canvasRef} host={host} drops={drops} />
      ))}
    </div>
  )
}
