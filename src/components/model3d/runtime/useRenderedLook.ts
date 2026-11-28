import { useEffect } from 'react'
import { useCamStore } from '../../../store'
import { partRenderedSurface } from '../../../lib/viewport/partAppearance'
import { useRenderedPreferences } from '../../viewport/useRenderedPreferences'
import type { RenderedSurface } from '../../../lib/viewport/renderedMaterials'
import type { SceneRuntime } from '../sceneRuntime'

/** The Show card's Rendered look in Design: its Light and Exposure and the open part's material and finish,
 *  drawn by the same Rendered display the Setup viewport runs. */
export function useRenderedLook({ runtimeState, modelItemId }: { runtimeState: SceneRuntime | null; modelItemId: string }): Record<string, never> {
  const rendered = useRenderedPreferences()
  // A string snapshot: an unrelated store change re-renders nothing.
  const surface = useCamStore(s => JSON.stringify(partRenderedSurface(s.project, modelItemId)))
  useEffect(() => {
    runtimeState?.setRendered?.(rendered.enabled, JSON.parse(surface) as RenderedSurface, { environment: rendered.environment, exposure: rendered.exposure })
  }, [runtimeState, rendered.enabled, rendered.environment, rendered.exposure, surface])
  return {}
}
