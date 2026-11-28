// WO-3304: what the Settings window reads and writes. Every value is the classic window's own
// stored setting (same store, same setter, same default); this hook only gathers them. Reset page
// reads the Settings table (./table.ts).
import { useCamStore } from '../../store'
import { mcpServerHost, useUiPrefs } from '../../store/uiPrefs'

export const PROJECTION_PRESETS = { draft: 0.1, standard: 0.02, fine: 0.005 } as const
export type ProjectionPreset = keyof typeof PROJECTION_PRESETS | 'custom'

export function projectionPresetFor(tolerance: number): ProjectionPreset {
  const hit = (Object.entries(PROJECTION_PRESETS) as [keyof typeof PROJECTION_PRESETS, number][])
    .find(([, value]) => Math.abs(value - tolerance) < 1e-9)
  return hit?.[0] ?? 'custom'
}

export function useSettingsModel() {
  const settings = useCamStore(s => s.appSettings)
  const store = useCamStore.getState
  const ui = useUiPrefs()
  return {
    settings,
    projectionPreset: projectionPresetFor(settings.projectionToleranceDefault),
    mcpAvailable: mcpServerHost() !== undefined,
    ui,
    setDisplayUnits: (v: typeof settings.displayUnits) => store().setDisplayUnits(v),
    setExportUnits: (v: typeof settings.exportUnits) => store().setExportUnits(v),
    setProjectionTolerance: (v: number) => store().setProjectionToleranceDefault(v),
    setStockThickness: (v: number) => store().setDefaultStockThickness(v),
    setStockPadding: (v: number) => store().setDefaultStockPadding(v),
    setOrbitAround: (v: typeof settings.orbitAround) => store().setOrbitAround(v),
    setOrbitCoasting: (v: boolean) => store().setOrbitCoasting(v),
    setNavPreset: (v: typeof settings.navPreset) => store().setNavPreset(v),
    setInvertZoom: (v: boolean) => store().setInvertZoom(v),
    setInvertPan: (v: boolean) => store().setInvertPan(v),
    setBrepQuality: (v: typeof settings.brepTessellationQuality) => store().setBrepTessellationQuality(v),
    setSimulationEngine: (v: typeof settings.simulationEngine) => store().setSimulationEngine(v),
    setShowSplash: (v: boolean) => store().setShowSplash(v),
  }
}
