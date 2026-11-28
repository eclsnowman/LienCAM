// WO-3368 round 2 (the owner, 2026-11-03: "try and not have it change under the
// user"): the ONE place a CNCViewport gets its mouse mapping. It applies the
// operator's stored preset + invert toggles from frame one and follows every
// later change, so every CNCViewport -- the CAM view and the Control tab's
// program preview alike -- uses the same mapping. Before this, only the CAM view
// re-applied the chosen preset (through Viewport.tsx); the program preview built
// its own CNCViewport and kept the constructor's default.
import type { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { useCamStore } from '../../store'
import {
  createNavPresetController,
  type NavPresetController,
  type NavPresetControllerOptions,
} from './navPresetController'

export interface CncViewportNav {
  controller: NavPresetController
  /** Stop following the settings and remove the controller's listeners. */
  dispose(): void
}

export function installCncViewportNav(
  controls: OrbitControls,
  domElement: HTMLElement,
  options: NavPresetControllerOptions = {},
): CncViewportNav {
  const controller = createNavPresetController(controls, domElement, {
    ...options,
    getOrbitAround: () => useCamStore.getState().appSettings.orbitAround ?? 'last-zoom-point',
    getOrbitCoasting: () => useCamStore.getState().appSettings.orbitCoasting ?? false,
  })
  let last = useCamStore.getState().appSettings
  controller.apply(last.navPreset, last.invertZoom, last.invertPan)
  const unsubscribe = useCamStore.subscribe((state) => {
    const next = state.appSettings
    if (next.navPreset === last.navPreset && next.invertZoom === last.invertZoom && next.invertPan === last.invertPan) return
    last = next
    controller.apply(next.navPreset, next.invertZoom, next.invertPan)
  })
  return {
    controller,
    dispose: () => {
      unsubscribe()
      controller.dispose()
    },
  }
}
