import type { OrthographicCamera, PerspectiveCamera } from 'three'
import { controlFitFrame, frameFromEdges } from './fitFrame'

/** The shell keeps its former centre column as a framing/overlay anchor. The
 * renderer and all picking/label coordinates use the full canvas instead. */
export function visibleFrame(element: HTMLElement) {
  const control = element.closest?.('.ui2-control-floating') ? controlFitFrame(element) : null
  if (control) return control
  const width = element.clientWidth || 1
  const height = element.clientHeight || 1
  const workspace = element.closest?.<HTMLElement>('.ui2-cam[data-floating="true"]')
  const style = workspace ? getComputedStyle(workspace) : null
  const left = Number.parseFloat(style?.getPropertyValue('--ui2-browser-inset') || '0') || 0
  const right = Number.parseFloat(style?.getPropertyValue('--ui2-properties-inset') || '0') || 0
  const simulate = element.closest?.('.ui2-shell[data-workspace="simulate"]')
  const canvas = simulate ? element.getBoundingClientRect() : null
  const view = element.closest?.('.ui2-view')
  const toolbar = view?.querySelector<HTMLElement>('.ui2-vtool')
  const playback = view?.querySelector<HTMLElement>('.sim-panel')
  const lowerEdges = [toolbar, playback].filter(node => node && node.getClientRects().length)
    .map(node => node!.getBoundingClientRect().top)
  const bottom = canvas?.height && lowerEdges.length
    ? (Math.min(...lowerEdges) - canvas.top) * height / canvas.height : height
  return frameFromEdges(width, height, left, width - right, 0, bottom)
}

export function applyVisibleFrame(camera: OrthographicCamera | PerspectiveCamera, element: HTMLElement): void {
  const frame = visibleFrame(element)
  if (frame.width !== frame.fullWidth || frame.height !== frame.fullHeight || frame.top || frame.left) {
    if ('isOrthographicCamera' in camera) {
      // Keep OrbitControls' world-units-per-full-canvas-pixel correct in both axes.
      // A view offset retains the visible centre when zoom changes.
      const centre = (camera.left + camera.right) / 2
      const halfHeight = (camera.top - camera.bottom) * frame.fullHeight / frame.height / 2
      const halfWidth = halfHeight * frame.fullWidth / frame.fullHeight
      camera.left = centre - halfWidth
      camera.right = centre + halfWidth
      camera.top = halfHeight
      camera.bottom = -halfHeight
      const right = frame.fullWidth - frame.width - frame.left
      const bottom = frame.fullHeight - frame.height - frame.top
      camera.setViewOffset(frame.fullWidth, frame.fullHeight, (right - frame.left) / 2, (bottom - frame.top) / 2, frame.fullWidth, frame.fullHeight)
    } else camera.setViewOffset(frame.width, frame.height, -frame.left, -frame.top, frame.fullWidth, frame.fullHeight)
  } else if (camera.view?.enabled) camera.clearViewOffset()
}
