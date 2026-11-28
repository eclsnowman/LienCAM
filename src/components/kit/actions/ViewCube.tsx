// WO-3280: the view cube, lower left of the view. It reports a picked view through its callback and
// knows nothing of the viewport. M3 (B2): it only turns the view; the look moved to the Show card.
// Right-click (or the menu key on a face) offers every view and the home view.
// M3 B13: every face names its view in a tooltip on hover (a tooltip on every button).
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { ViewCubePose, ViewCubeProps, ViewPreset } from '../types'
import { Glyph } from './Glyph'
import { ContextMenu, type ContextMenuItem } from '../surfaces/ContextMenu'
import { useText } from '../../../i18n'

type V3 = readonly [number, number, number]
/** A face of the cube: its outward normal, and the directions its text reads along (right, down). */
const CUBE_FACES: readonly { readonly view: ViewPreset; readonly n: V3; readonly u: V3; readonly w: V3 }[] = [
  { view: 'front', n: [0, -1, 0], u: [1, 0, 0], w: [0, 0, -1] },
  { view: 'back', n: [0, 1, 0], u: [-1, 0, 0], w: [0, 0, -1] },
  { view: 'right', n: [1, 0, 0], u: [0, 1, 0], w: [0, 0, -1] },
  { view: 'left', n: [-1, 0, 0], u: [0, -1, 0], w: [0, 0, -1] },
  { view: 'top', n: [0, 0, 1], u: [1, 0, 0], w: [0, -1, 0] },
  { view: 'bottom', n: [0, 0, -1], u: [1, 0, 0], w: [0, 1, 0] },
]
const CUBE_EDGE = 52
/** The world axes drawn from the cube's lower corner (x, y, z), with their letters. */
const AXES: readonly { readonly id: 'x' | 'y' | 'z'; readonly d: V3 }[] = [{ id: 'x', d: [1, 0, 0] }, { id: 'y', d: [0, 1, 0] }, { id: 'z', d: [0, 0, 1] }]
const AXIS_LEN = 1.3
/** The camera of the isometric view (from front, right and above), as a quaternion. */
const ISO_POSE: readonly [number, number, number, number] = (() => {
  const z = [1, -1, 1].map(c => c / Math.sqrt(3))
  const x = [1, 1, 0].map(c => c / Math.SQRT2)
  const y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]]
  const [m00, m10, m20, m01, m11, m21, m02, m12, m22] = [x[0], x[1], x[2], y[0], y[1], y[2], z[0], z[1], z[2]]
  const w = Math.sqrt(Math.max(0, 1 + m00 + m11 + m22)) / 2
  return [(m21 - m12) / (4 * w), (m02 - m20) / (4 * w), (m10 - m01) / (4 * w), w] as const
})()

/** matrix3d (column-major) turning the world axes into what the camera sees: x right, y down, z toward the viewer. */
function worldToScreen(q: readonly [number, number, number, number]): string {
  const [x, y, z, w] = q
  // rows of the camera's rotation (camera to world); its transpose takes world axes into camera space
  const r = [
    [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
    [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
    [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
  ]
  const col = (i: number) => [r[i][0], -r[i][1], r[i][2], 0]
  return `matrix3d(${[...col(0), ...col(1), ...col(2), 0, 0, 0, 1].join(',')})`
}

/** Where a world direction lands on screen (x right, y down) under the camera's pose, and how far it points at the viewer. */
function project(q: readonly [number, number, number, number], d: V3): readonly [number, number, number] {
  const [x, y, z, w] = q
  const r = [
    [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
    [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
    [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
  ]
  const c = [0, 1, 2].map(j => d[0] * r[0][j] + d[1] * r[1][j] + d[2] * r[2][j])
  return [c[0], -c[1], c[2]]
}

function faceTransform(f: (typeof CUBE_FACES)[number], edge = CUBE_EDGE): string {
  const h = edge / 2
  return `matrix3d(${[...f.u, 0, ...f.w, 0, ...f.n, 0, f.n[0] * h, f.n[1] * h, f.n[2] * h, 1].join(',')})`
}

/** Project the cube and its axes into one scene, reserving the measured label extents. */
function useCubePose(pose: ViewCubePose | undefined) {
  const cube = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let edge = CUBE_EDGE
    let disposed = false
    let appliedEdge = -1
    let appliedPose: readonly number[] | null = null
    const measure = () => {
      const el = cube.current
      if (!el || disposed) return
      // Label/font changes alone can grow the cube. Rotation never measures
      // or resizes its bottom-left anchored scene.
      edge = CUBE_EDGE
      for (const face of el.querySelectorAll<HTMLElement>('.kit-viewcube-face')) {
        const label = face.querySelector<HTMLElement>('.kit-viewcube-facelabel')
        const css = getComputedStyle(face)
        edge = Math.max(edge, Math.ceil((label?.offsetWidth ?? 0) + (Number(css.borderLeftWidth.replace('px', '')) || 0) + (Number(css.borderRightWidth.replace('px', '')) || 0)))
      }
      el.style.setProperty('--kit-cube-edge', `${edge}px`)
      for (const f of CUBE_FACES) {
        const face = el.querySelector<HTMLElement>(`[data-view="${f.view}"]`)
        if (face) face.style.transform = faceTransform(f, edge)
      }
      // A rotated point can project no farther than its distance from the
      // origin: cube space diagonal, or an axis tip plus its upright letter.
      const h = edge / 2
      let radius = h * Math.sqrt(3)
      for (const tip of el.parentElement?.querySelectorAll<HTMLElement>('.kit-viewcube-axisletter') ?? []) {
        radius = Math.max(radius, h * Math.hypot(2 * AXIS_LEN - 1, 1, 1) + Math.max(tip.offsetWidth, tip.offsetHeight) / 2)
      }
      if (el.parentElement) {
        const size = `${Math.ceil(radius * 2)}px`
        el.parentElement.style.width = size
        el.parentElement.style.height = size
      }
      apply()
    }
    const apply = () => {
      const el = cube.current
      if (!el || disposed) return
      const q = pose?.get() ?? ISO_POSE
      // Camera normalization jitters by a few ulps while the displayed pose
      // is still. Keep roundoff far below a pixel from invalidating styles.
      if (appliedEdge === edge && appliedPose?.every((value, i) => Math.abs(value - q[i]) < 1e-12)) return
      appliedEdge = edge
      appliedPose = [...q]
      el.style.transform = worldToScreen(q)
      // the axis letters sit at the tips of the axes and stay upright: placed from the projection
      const h = edge / 2
      for (const a of AXES) {
        const tip = el.parentElement?.querySelector<HTMLElement>(`[data-axis="${a.id}"]`)
        if (!tip) continue
        const [sx, sy] = project(q, [-h + a.d[0] * h * AXIS_LEN * 2, -h + a.d[1] * h * AXIS_LEN * 2, -h + a.d[2] * h * AXIS_LEN * 2])
        tip.style.transform = `translate(calc(-50% + ${sx}px), calc(-50% + ${sy}px))`
        const line = el.parentElement?.querySelector<HTMLElement>(`[data-axis-line="${a.id}"]`)
        if (line) {
          const [ox, oy] = project(q, [-h, -h, -h])
          line.style.width = `${Math.hypot(sx - ox, sy - oy)}px`
          line.style.transform = `translate(${ox}px, ${oy}px) rotate(${Math.atan2(sy - oy, sx - ox)}rad)`
        }
      }
    }
    measure()
    void document.fonts?.ready.then(measure)
    const unsubscribe = pose?.subscribe(apply)
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure)
    cube.current?.parentElement?.querySelectorAll('.kit-viewcube-facelabel, .kit-viewcube-axisletter').forEach(label => observer?.observe(label))
    return () => { disposed = true; unsubscribe?.(); observer?.disconnect() }
  }, [pose])
  return cube
}
/** Right-click on the cube: every view in three bands, then the home view. */
const MENU_BANDS: readonly (readonly ViewPreset[])[] = [['top', 'front', 'right'], ['bottom', 'back', 'left'], ['iso']]

export function ViewCube(p: ViewCubeProps) {
  const t = useText('ui2-actions.wo3280')
  const [menu, setMenu] = useState<{ x: number; y: number; host: Element } | null>(null)
  const turning = useCubePose(p.pose)

  const items: ContextMenuItem[] = [
    ...MENU_BANDS.flatMap((band, b) => band.map(v => ({ id: `view-${v}`, label: p.faceLabels[v], band: `b${b}`, run: () => p.onView(v) }))),
    ...(p.onHome ? [{ id: 'home', label: t('homeView'), band: 'home', run: p.onHome }] : []),
    ...(p.onSetHome ? [{ id: 'set-home', label: t('setHomeView'), band: 'home', run: p.onSetHome }] : []),
    ...(p.onDisplayStyles ? [{ id: 'display-styles', label: t('displayStyles'), band: 'look', run: p.onDisplayStyles }] : []),
    ...(p.floorGrid ? [{ id: 'floor-grid', label: t('floorGrid'), band: 'look', run: p.floorGrid.toggle }] : []),
  ]

  return (
    <div className="kit-viewcube" data-kit="ViewCube" data-testid={p.testId}
      onContextMenu={e => { e.preventDefault(); e.stopPropagation(); setMenu({ x: e.clientX, y: e.clientY, host: e.currentTarget.closest('[data-ui2]') ?? document.body }) }}
    >
      <div className="kit-viewcube-cube">
        <div className="kit-viewcube-turn" ref={turning}>
          {CUBE_FACES.map(f => (
            <button key={f.view} type="button" className="kit-viewcube-face" data-view={f.view} aria-label={p.faceLabels[f.view]} data-tooltip={t('faceTip', { view: p.faceLabels[f.view] })} style={{ transform: faceTransform(f) }} onClick={() => p.onView(f.view)}>
              <span className="kit-viewcube-facelabel" aria-hidden="true">{p.faceLabels[f.view]}</span>
            </button>
          ))}
        </div>
        {AXES.map(a => <span key={a.id} className="kit-viewcube-axis" data-axis-line={a.id} aria-hidden="true" />)}
        {AXES.map(a => <span key={a.id} className="kit-viewcube-axisletter" data-axis={a.id} aria-hidden="true">{a.id.toUpperCase()}</span>)}
      </div>
      {(p.onDisplayStyles || (p.floorGrid && !p.floorGrid.menuOnly)) && (
        <div className="kit-viewcube-side">
          {p.floorGrid && !p.floorGrid.menuOnly && (
            <button type="button" className="kit-viewcube-look" data-testid={p.testId ? `${p.testId}-floor` : undefined}
              aria-label={t('floorGrid')} aria-pressed={p.floorGrid.on} data-tooltip={t('floorGridTip')} onClick={p.floorGrid.toggle}>
              <Glyph id="grid" size={14} />
            </button>
          )}
          {p.onDisplayStyles && (
            <button type="button" className="kit-viewcube-look" data-testid={p.testId ? `${p.testId}-look` : undefined}
              aria-label={t('displayStyles')} data-tooltip={t('displayStyles')} onClick={p.onDisplayStyles}>
              <Glyph id="cube" size={14} />
            </button>
          )}
        </div>
      )}
      {/* drawn at the New UI's root, so no card that clips its overflow cuts it off */}
      {menu !== null && createPortal(
        <ContextMenu title={t('viewMenu')} items={items} at={menu} onClose={() => setMenu(null)} testId="kit-viewcube-menu" />,
        menu.host,
      )}
    </div>
  )
}
