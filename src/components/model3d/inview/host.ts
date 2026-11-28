// In-view handles: the host switch. Only a host that provides this context draws handles (the New
// UI's ModelSceneRuntime); the old workbench page provides none, so it draws exactly as before.
import { createContext } from 'react'
import type { EdgeFrame } from './edgeFrame'

export interface InViewHost {
  /** Places a handle that sits on a picked edge (fillet, chamfer), from the bodies the view draws. */
  readonly resolveEdge?: (edgeId: string) => EdgeFrame | null
  /** Places a handle on a picked face's rim (shell), from the bodies the view draws. */
  readonly resolveFaceRim?: (faceId: string) => EdgeFrame | null
  /** Places a handle on a source plane (offset plane): its origin and unflipped normal. */
  readonly resolvePlane?: (planeId: string) => EdgeFrame | null
}

export const InViewHostContext = createContext<InViewHost | null>(null)
