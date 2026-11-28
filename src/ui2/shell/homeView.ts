// M3 (B2): the view cube's home view. "Set as home view" keeps the camera as it is (position,
// target, zoom and extent, the pose the viewport already saves); "Home view" puts it back. Kept for
// the session; the cube offers "Home view" only once one is set.
import { useSyncExternalStore } from 'react'

interface CameraPose {
  position: { x: number; y: number; z: number }
  target: { x: number; y: number; z: number }
  zoom: number
  frustumSize?: number
}

interface PoseViewport {
  saveCameraState?(): CameraPose
  restoreCameraState?(pose: CameraPose): void
  markCameraUserPositioned?(): void
}

const viewport = (): PoseViewport | undefined => Reflect.get(window, '__cncViewport') as PoseViewport | undefined

let home: CameraPose | null = null
const listeners = new Set<() => void>()

export function setHomeView(): void {
  const pose = viewport()?.saveCameraState?.()
  if (!pose) return
  home = pose
  for (const l of listeners) l()
}

export function goHomeView(): void {
  const vp = viewport()
  if (!home || !vp?.restoreCameraState) return
  vp.restoreCameraState(home)
  vp.markCameraUserPositioned?.()
}

export function useHasHomeView(): boolean {
  return useSyncExternalStore(
    notify => { listeners.add(notify); return () => { listeners.delete(notify) } },
    () => home !== null,
  )
}
