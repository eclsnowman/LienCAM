// WO-3285 (UI M2 W1-H): the View cube (lower left of the clear view) and the Show card (bottom
// right; its header is the button and the list opens upward), spec 5. They act on the viewport
// that exists today: the cube asks its camera for a standard view, the card flips the same viewer
// flags the viewport already reads. WO-3306: the Show rows and any extra overlays come from the
// workspace registry. M3 (B2): the card is the one place for view options (its Look sets the
// shading); the cube only turns the view, and right-click on it sets and goes to the home view.
import { useEffect, useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react'
import { useText } from '../../i18n'
import { ViewCube, type ViewCubePose, type ViewPreset, type ViewStyle } from '../../components/kit'
import { useCamStore } from '../../store'
import type { ShadingMode } from '../../types'
import { useRegistryVersion, useWorkspaceRegistry, type ViewOverlayRegistration, type Workspace } from '../registry'
import { goHomeView, setHomeView, useHasHomeView } from './homeView'
import { WorkspaceShowCard } from './ShowCardHost'

const VIEW_LABEL = {
  top: 'viewTop', bottom: 'viewBottom', front: 'viewFront', back: 'viewBack', left: 'viewLeft', right: 'viewRight', iso: 'viewIso',
} as const satisfies Record<ViewPreset, string>

/** The Look's four styles and the viewport's shading modes: wireframe is its unshaded mode, and
 *  hidden edges its translucent one (the surfaces see-through, every edge drawn). */
const STYLE_TO_MODE: Record<ViewStyle, ShadingMode> = {
  shaded: 'shaded-no-edges', 'shaded-edges': 'shaded-edges', wireframe: 'unshaded', 'hidden-edges': 'translucent',
}

function styleOf(mode: ShadingMode): ViewStyle {
  return (Object.keys(STYLE_TO_MODE) as ViewStyle[]).find(s => STYLE_TO_MODE[s] === mode) ?? 'shaded-edges'
}

interface ViewportCameraApi {
  setCameraView?(view: ViewPreset): void
  getCamera?(): { quaternion: { x: number; y: number; z: number; w: number } } | null | undefined
}

function viewportCamera(): ViewportCameraApi | undefined {
  return Reflect.get(window, '__cncViewport') as ViewportCameraApi | undefined
}

function cameraQuaternion(): readonly [number, number, number, number] | null {
  const q = viewportCamera()?.getCamera?.()?.quaternion
  return q ? [q.x, q.y, q.z, q.w] : null
}

/** The cube mirrors the viewport's camera: one frame loop (only while a cube is mounted) tells it when the camera turned. */
const CAMERA_POSE: ViewCubePose = {
  get: cameraQuaternion,
  subscribe(notify) {
    let last = ''
    let frame = 0
    const tick = () => {
      const q = cameraQuaternion()
      const key = q ? q.join(',') : ''
      if (key !== last) { last = key; notify() }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  },
}

/** The viewport lifts its own bottom controls above the playback bar by publishing the bar's height
 *  as --sim-panel-h on its root; this mirrors it onto the overlay holder so the cube and the Show
 *  card ride above the bar the same way. */
function useSimPanelHeight(holder: RefObject<HTMLDivElement | null>): void {
  useEffect(() => {
    const view = holder.current?.closest('.ui2-view')
    if (!view || !holder.current) return
    const el = holder.current
    const sync = () => {
      const root = view.querySelector('.viewport-root')
      // The panel sets the value inline on the root; reading it there forces no style recalc on
      // every DOM change in the view (WO-3: that recalc delayed every Generate).
      const h = root instanceof HTMLElement ? root.style.getPropertyValue('--sim-panel-h').trim() : ''
      const height = h === '' ? '0px' : h
      if (el.style.getPropertyValue('--ui2-sim-h') !== height) el.style.setProperty('--ui2-sim-h', height)
    }
    sync()
    const watch = new MutationObserver(sync)
    watch.observe(view, { subtree: true, childList: true, attributes: true, attributeFilter: ['style'] })
    return () => watch.disconnect()
  }, [holder])
}

/** Owner 2026-11-09: Show yields upward with an 8px gap; the toolbar never yields sideways. */
function useShowClearance(holder: RefObject<HTMLDivElement | null>): void {
  useLayoutEffect(() => {
    const el = holder.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const observed = new Set<Element>()
    let frame = 0
    const sync = () => {
      const bar = el.querySelector<HTMLElement>('.ui2-vtool')
      const right = el.querySelector<HTMLElement>(':scope > .ui2-overlay-right')
      for (const node of [el, bar, right]) if (node && !observed.has(node)) { observed.add(node); watch.observe(node) }
      const b = bar?.getBoundingClientRect()
      const r = right?.getBoundingClientRect()
      // Horizontal clearance alone decides the lift, so moving Show upward cannot toggle it back.
      const lift = bar && b && r && b.width > 0 && r.width > 0 && r.left < b.right + 8 && r.right > b.left - 8
        ? `${bar.offsetHeight + 8}px` : '0px'
      if (el.style.getPropertyValue('--ui2-show-lift') !== lift) el.style.setProperty('--ui2-show-lift', lift)
    }
    // Lift changes the corner's height cap. Measure on the next frame rather than feeding
    // that resize back into the same observer delivery.
    const watch = new ResizeObserver(() => { cancelAnimationFrame(frame); frame = requestAnimationFrame(sync) })
    sync()
    // Model's toolbar is portaled here after mounting. Part tools can change its width later.
    const changes = new MutationObserver(sync)
    changes.observe(el, { subtree: true, childList: true, attributes: true, attributeFilter: ['style'] })
    const host = el.closest('.ui2-cam')
    if (host) changes.observe(host, { attributes: true, attributeFilter: ['style'] })
    return () => { cancelAnimationFrame(frame); watch.disconnect(); changes.disconnect() }
  }, [holder])
}

/** The shared full-view layer, including Design's own scene runtime. */
export function ViewFurniture({ children }: { children: ReactNode }) {
  const holder = useRef<HTMLDivElement>(null)
  useSimPanelHeight(holder)
  useShowClearance(holder)
  return <div className="ui2-overlays" ref={holder}>{children}</div>
}

function ExtraOverlays({ items }: { items: readonly ViewOverlayRegistration[] }) {
  if (items.length === 0) return null
  return (
    <div className="ui2-overlay-extra" data-registry="overlays">
      {items.map(item => <item.Component key={item.id} />)}
    </div>
  )
}

export function ViewOverlays({ workspace }: { workspace: Workspace }) {
  const t = useText('ui2-shell.wo3285')
  const registry = useWorkspaceRegistry()
  useRegistryVersion()
  const shading = useCamStore(s => s.viewer.shadingMode)
  const setShading = useCamStore(s => s.setShadingMode)
  const hasHome = useHasHomeView()
  const faceLabels = Object.fromEntries(
    (Object.keys(VIEW_LABEL) as ViewPreset[]).map(v => [v, t(VIEW_LABEL[v])]),
  ) as Record<ViewPreset, string>
  return (
    <ViewFurniture>
      {registry.viewOverlays(workspace, 'view').map(item => <item.Component key={item.id} />)}
      {registry.viewOverlays(workspace, 'top').length > 0 && (
        <div className="ui2-overlay ui2-overlay-top"><ExtraOverlays items={registry.viewOverlays(workspace, 'top')} /></div>
      )}
      <div className="ui2-overlay ui2-overlay-left">
        <ExtraOverlays items={registry.viewOverlays(workspace, 'left')} />
        <ViewCube
          testId="ui2-viewcube"
          faceLabels={faceLabels}
          pose={CAMERA_POSE}
          onView={view => viewportCamera()?.setCameraView?.(view)}
          onSetHome={setHomeView}
          {...(hasHome ? { onHome: goHomeView } : {})}
        />
      </div>
      <div className="ui2-overlay ui2-overlay-right">
        <ExtraOverlays items={registry.viewOverlays(workspace, 'right')} />
        {/* Simulate's approved picture has it open; elsewhere it opens when asked, and Escape closes it */}
        <WorkspaceShowCard
          workspace={workspace}
          defaultOpen={workspace === 'simulate'}
          look={{ value: styleOf(shading), onChange: style => setShading(STYLE_TO_MODE[style]) }}
        />
      </div>
    </ViewFurniture>
  )
}
