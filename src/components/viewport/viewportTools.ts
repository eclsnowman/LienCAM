// M3 (B2): the 3D view's part tools (lay on face, set projection plane) as the viewport publishes
// them, so a toolbar outside the viewport (the New UI's view toolbar) can run them. The viewport
// keeps the interaction state; this only mirrors it and its enter/exit actions.
import { useSyncExternalStore } from 'react'

export type ViewportInteractionMode = 'normal' | 'lay-on-face' | 'project-plane'

export interface ViewportTools {
  readonly interactionMode: ViewportInteractionMode
  enterLayOnFace(): void
  exitLayOnFace(): void
  enterProjectPlane(): void
  exitProjectPlane(): void
}

let current: ViewportTools | null = null
const listeners = new Set<() => void>()

export const viewportTools = (): ViewportTools | null => current

/** The mounted viewport's tools, or null when it unmounts. */
export function publishViewportTools(tools: ViewportTools | null): void {
  current = tools
  for (const l of listeners) l()
}

export function useViewportTools(): ViewportTools | null {
  return useSyncExternalStore(
    notify => { listeners.add(notify); return () => { listeners.delete(notify) } },
    () => current,
  )
}
