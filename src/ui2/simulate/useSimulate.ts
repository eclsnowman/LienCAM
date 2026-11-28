// WO-3297: the view-model of the Simulate screen. The clock lives in SimulationPanel; this joins
// what it publishes (simController) with the viewer flags the shipped panel already reads, so the
// ribbon, the card and the strip show one state and call the same handlers.
import { useCamStore } from '../../store'
import { sectionOnPatch } from '../view/sectionRange'
import { getSimSnapshot, simActions, useSimSnapshot } from '../../components/simulation/simController'
import { toolpathRolesPresent } from '../../lib/viewport/toolpathRoles'
import type { RegistryState } from '../registry'

export type SimDisplayMode = 'stock' | 'compare' | 'target'

export function formatClock(ms: number): string {
  const s = Math.floor(Math.max(0, ms) / 1000)
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

/** Play, or pause while playing: the one press the ribbon and the strip share. */
export function playPause(): void {
  const actions = simActions()
  if (actions === null) return
  if (getSimSnapshot().playing) actions.pause()
  else actions.play()
}

/** One step along the speed presets, clamped at both ends. */
export function stepSpeed(direction: 1 | -1): void {
  const actions = simActions()
  if (actions === null) return
  const sim = getSimSnapshot()
  actions.setSpeedIdx(Math.max(0, Math.min(sim.speeds.length - 1, sim.speedIdx + direction)))
}

export function toggleSection(): void {
  const store = useCamStore.getState()
  store.setSectionView(sectionOnPatch(store.project, store.viewer, !store.viewer.sectionEnabled))
}

export function rolesPresent(state: RegistryState): readonly string[] {
  return toolpathRolesPresent(state.project)
}

/** Compare and Target need the carved stock, so choosing one turns stock removal on (rule 11: do
 *  it and say so in the lamp), then picks the mode. */
export function chooseDisplayMode(mode: SimDisplayMode): void {
  const store = useCamStore.getState()
  if (!store.viewer.stockSimEnabled) simActions()?.setStockSim(true)
  store.setStockSimDisplayMode(mode)
}

export function toggleStockRemoval(): void {
  simActions()?.setStockSim(!useCamStore.getState().viewer.stockSimEnabled)
}

/** The Setup sheet is part of the post-process window's output; Report > Setup sheet opens it. */
export function openSetupSheet(): void {
  useCamStore.getState().openModal('post-process')
}

export function useSimulate() {
  const sim = useSimSnapshot()
  const viewer = useCamStore(s => s.viewer)
  const store = useCamStore.getState()
  return {
    sim,
    stockSim: viewer.stockSimEnabled,
    resolution: viewer.stockSimResolution,
    displayMode: viewer.stockSimDisplayMode as SimDisplayMode,
    hideToolpath: viewer.simHideToolpath,
    opacity: viewer.stockSimOpacity,
    setResolution: store.setStockSimResolution,
    setDisplayMode: store.setStockSimDisplayMode,
    setHideToolpath: store.setSimHideToolpath,
    setOpacity: store.setStockSimOpacity,
  }
}
