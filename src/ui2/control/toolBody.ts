// WO-3298 (UI M2 W2-5a): the tool body in Control's preview, drawn from the tool's own profile like
// Simulate (spec 9; TOOL_BODY: flutes green, the rest red, see-through). The preview's marker is
// built by the viewport from this description; the profile builder there is the same one the
// Tool library diagram and the simulation use, so the three always agree.
import { useEffect, useSyncExternalStore } from 'react'
import type { Tool, ToolHolder } from '../../types'
import { useCamStore } from '../../store'
import { useCurrentTool } from '../../components/machine/ToolGlance'
import { isNewUiOn, subscribeNewUi } from '../newUiSwitch'

/** What the viewport's tool marker is built from (CNCViewport.updateToolGeometry). */
export interface PreviewToolGeometry {
  readonly type: string
  readonly diameter: number
  readonly shankDiameter: number
  readonly fluteLength: number
  readonly shoulderLength: number
  readonly overallLength: number
  readonly cornerRadius: number
  readonly angleFromAxisDeg: number
  readonly tipDiameter?: number
  readonly neckDiameter?: number
  readonly lengthBelowHolder?: number
  readonly holderSegments?: { height: number; lowerDiameter: number; upperDiameter: number }[]
}

/** The marker the preview draws when it knows nothing about the tool (the viewport's own default). */
export const DEFAULT_PREVIEW_TOOL: PreviewToolGeometry = {
  type: 'flat_end_mill', diameter: 6, shankDiameter: 6,
  fluteLength: 20, shoulderLength: 20, overallLength: 50,
  cornerRadius: 0, angleFromAxisDeg: 59,
}

/** The body of tool number `toolNumber`: the project's tool with that number, drawn from its
 *  profile and holder; else, when the machine's tool table states a diameter, the default body at
 *  that diameter; else null (usePreviewToolBody then draws the default body). */
export function previewToolGeometry(
  toolNumber: number | null,
  library: readonly Tool[],
  holders: readonly ToolHolder[],
  tableDiameter: number | null = null,
): PreviewToolGeometry | null {
  if (toolNumber === null || toolNumber <= 0) return null
  const tool = library.find(t => t.toolNumber === toolNumber)
  if (tool) {
    const holder = tool.holderId ? holders.find(h => h.id === tool.holderId) : undefined
    return {
      type: tool.type,
      diameter: tool.diameter,
      shankDiameter: tool.shankDiameter,
      fluteLength: tool.fluteLength,
      shoulderLength: tool.shoulderLength ?? tool.fluteLength,
      overallLength: tool.overallLength,
      cornerRadius: tool.cornerRadius ?? 0,
      angleFromAxisDeg: tool.angleFromAxisDeg ?? 59,
      tipDiameter: tool.tipDiameter,
      neckDiameter: tool.neckDiameter,
      lengthBelowHolder: tool.lengthBelowHolder,
      holderSegments: holder?.segments.map(s => ({ height: s.height, lowerDiameter: s.lowerDiameter, upperDiameter: s.upperDiameter })),
    }
  }
  if (tableDiameter !== null && Number.isFinite(tableDiameter) && tableDiameter > 0) {
    return { ...DEFAULT_PREVIEW_TOOL, diameter: tableDiameter, shankDiameter: Math.max(tableDiameter, DEFAULT_PREVIEW_TOOL.shankDiameter) }
  }
  return null
}

/** With the New UI on, keep the preview's tool marker the body of the tool in the spindle; a tool
 *  the project and the table know nothing about (or no tool) shows the default body, so the
 *  previous tool's body and holder never stay on screen. Off, nothing is called and the preview
 *  keeps today's marker. */
export function usePreviewToolBody(apply: (geometry: PreviewToolGeometry) => void): void {
  const on = useSyncExternalStore(subscribeNewUi, isNewUiOn, () => false)
  const { currentTool, entry } = useCurrentTool()
  const library = useCamStore(s => s.toolLibrary)
  const holders = useCamStore(s => s.holders)
  const tableDiameter = entry?.dia ?? null
  useEffect(() => {
    if (!on) return
    apply(previewToolGeometry(currentTool, library, holders, tableDiameter) ?? DEFAULT_PREVIEW_TOOL)
  }, [on, currentTool, library, holders, tableDiameter, apply])
}
