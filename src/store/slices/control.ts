// WO-3298 (UI M2 W2-5a): Control's slice of screen state, the view the page shows (Main, Offsets,
// Tools, Probing, Routines, Machine). It lived in ControlPage's own state; held here, the New UI's
// command registry can switch it too (control.view.<id>). It is screen state only and resets to
// Main whenever the page unmounts, as the page's own state did.
import { create } from 'zustand'
import { readRegisteredLocalData, writeRegisteredLocalData } from '../persistedKeys'

export const CONTROL_VIEWS = ['main', 'offsets', 'tools', 'probing', 'routines', 'machine'] as const
export type ControlViewId = (typeof CONTROL_VIEWS)[number]

interface ControlViewState {
  readonly view: ControlViewId
  setView(view: ControlViewId): void
}

export const useControlView = create<ControlViewState>()((set) => ({
  view: 'main',
  setView: (view) => set({ view }),
}))

/** The Control preview's layer row (New UI): which scene layers are drawn. Stock is the intended
 *  stock block and keeps its own persisted pref (useIntendedStockVisible); Toolpath and Model are
 *  screen state here. Model is off until the operator turns it on. */
interface PreviewLayerState {
  readonly toolpath: boolean
  readonly model: boolean
  setToolpath(on: boolean): void
  setModel(on: boolean): void
}

export const usePreviewLayers = create<PreviewLayerState>()((set) => ({
  toolpath: true,
  model: false,
  setToolpath: (toolpath) => set({ toolpath }),
  setModel: (model) => set({ model }),
}))

/** The Run layout's column widths and preview / G-code list split as the operator dragged them, in
 *  logical px per machine (CONTROL-LAYOUT section 4: they belong with the layout, not the window).
 *  A width left unset follows the window size; the layout clamps every width it is given. Kept on a
 *  key of its own; a damaged value reads as unset. */
export type RunWidthId = 'left' | 'right' | 'gcode'
export type RunWidths = Readonly<Partial<Record<RunWidthId, number>>>

function readRunWidths(): Readonly<Record<string, RunWidths>> {
  try {
    const raw = JSON.parse(readRegisteredLocalData('controlRunWidths') ?? '{}') as unknown
    if (typeof raw !== 'object' || raw === null) return {}
    const out: Record<string, RunWidths> = {}
    for (const [machine, value] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof value !== 'object' || value === null) continue
      const widths: Partial<Record<RunWidthId, number>> = {}
      for (const id of ['left', 'right', 'gcode'] as const) {
        const n = (value as Record<string, unknown>)[id]
        if (typeof n === 'number' && Number.isFinite(n) && n > 0) widths[id] = n
      }
      out[machine] = widths
    }
    return out
  } catch { return {} }
}

interface RunWidthState {
  readonly machines: Readonly<Record<string, RunWidths>>
  /** Set one width (null: back to the window size's own). `save` false keeps it on screen only
   *  (a drag under way); the release saves it. */
  setWidth(machine: string, id: RunWidthId, px: number | null, save?: boolean): void
}

export const useControlRunWidths = create<RunWidthState>()((set, get) => ({
  machines: readRunWidths(),
  setWidth: (machine, id, px, save = true) => {
    const next: Partial<Record<RunWidthId, number>> = { ...get().machines[machine] }
    if (px === null) delete next[id]
    else next[id] = Math.round(px)
    const machines = { ...get().machines, [machine]: next }
    if (save) try { writeRegisteredLocalData('controlRunWidths', JSON.stringify(machines)) } catch { /* private window */ }
    set({ machines })
  },
}))
