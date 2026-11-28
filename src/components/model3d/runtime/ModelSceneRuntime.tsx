// WO-3300 (UI M2 W2-7a): the Model scene runtime mounted without the old page's chrome. It runs the
// very same runtime as the old workbench page (useWorkbenchRuntime) and draws only the view: the
// canvas with its overlays, the value entries and dialogs anchored to it, the mode palettes and
// the tool dialogs. No tool rail or console, and the old left panel and status line only where the
// host hands it a slot: the New UI shell puts its own Browser, ribbon, cards and strip around it
// (WO-3310) and runs tools through the model.* commands, which read what this runtime publishes.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore, type ReactElement } from 'react'
import { createPortal } from 'react-dom'
import { getDocumentGeneration, LEGACY_MODEL_ITEM_ID, subscribeDocumentGeneration } from '../../../doc/documentHolder'
import { useText } from '../../../i18n'
import { clearModelRuntime, publishModelRuntime, railSectionsOf } from './modelRuntimeTools'
import type { WorkbenchScope } from './scope'
import { CardHostContext, useCardStandsIn } from './runningCard'
import { closeInspect, useInspectState } from './inspectSlot'
import { closeInspectWhenSketchStarts } from './sketchClosesInspect'
import { WorkbenchInspectBody } from '../workbench/chrome/WorkbenchInspectBody'
import { cardDialogOf, useModelPort } from './useModelPort'
import { useWorkbenchRuntime } from './useWorkbenchRuntime'
import { SceneSidePanels } from './view/SceneSidePanels'
import { SceneView } from './view/SceneView'
import { ToolDialogs } from './view/ToolDialogs'
import { WorkbenchRoot } from './view/WorkbenchRoot'
import { InViewHostContext } from '../inview/host'
import { ModeCardHost } from './modeSlot'
import { useEdgeResolver, useFaceRimResolver } from '../inview/useEdgeResolver'
import { WorkbenchLeftPanel } from '../workbench/chrome/WorkbenchLeftPanel'
import { WorkbenchStatusLine } from '../workbench/chrome/WorkbenchStatusStrip'
import type { SolidsWorkbenchPageProps } from './workbenchProps'

/** Publishes the runtime's tools, status and busy state after every render (the values the old
 *  page's rail and status strip show), and withdraws them on unmount. A layout effect, so the state
 *  the model.* commands read changes in the same commit as the port the cards read (its scope is a
 *  layout effect too): a command run just after a card change sees that change, not the last render. */
function usePublishModelRuntime(w: WorkbenchScope): void {
  const token = useRef({}).current
  useLayoutEffect(() => {
    publishModelRuntime(token, {
      status: w.status,
      busy: w.featureAdoptionPending,
      mode: w.form.active ? 'form' : w.relief.active ? 'relief' : null,
      picking: w.anyPickModeArmed,
      sections: railSectionsOf(w),
    })
  })
  useEffect(() => () => clearModelRuntime(token), [token])
}

/** Design tree gaps (11-01): the Design ribbon's Inspect tool drives the runtime's own UI-4 tool
 *  (Measure and Appearance pick on the canvas); its panel draws in the Inspect card's slot. A
 *  runtime that unmounts shuts the tool, so a new part does not open on a stale panel. */
function useInspectTool(w: WorkbenchScope): ReactElement | null {
  const { tool, slot } = useInspectState()
  const { setActiveUi4Tool } = w
  useEffect(() => {
    const want = tool === 'measure' || tool === 'appearance' ? tool : 'none'
    setActiveUi4Tool((t) => (t === want ? t : want))
  }, [tool, setActiveUi4Tool])
  useEffect(() => () => closeInspect(), [])
  // P1-83: a sketch that starts takes the card slot from an open Inspect tool
  useEffect(() => closeInspectWhenSketchStarts(), [])
  return tool !== null && slot !== null ? createPortal(<WorkbenchInspectBody w={w} tool={tool} />, slot) : null
}

export interface ModelSceneRuntimeProps extends SolidsWorkbenchPageProps {
  /** Where the model's tree, bodies, parameters and inspect panels draw (the shell's Browser).
   *  They render through a portal, so they stay in this runtime's React tree. */
  browserSlot?: Element | null
  /** Where the model's status line (kernel, solver, document load, Cancel) draws. */
  statusSlot?: Element | null
}

/** Remounts on a new document exactly as the old page does (see SolidsWorkbenchPage). */
export function ModelSceneRuntime(props: ModelSceneRuntimeProps): ReactElement {
  useText('sketch-and-model-workbench')
  const modelItemId = props.modelItemId ?? LEGACY_MODEL_ITEM_ID
  const subscribe = useCallback(
    (listener: () => void) => subscribeDocumentGeneration(listener, modelItemId),
    [modelItemId],
  )
  const getSnapshot = useCallback(() => getDocumentGeneration(modelItemId), [modelItemId])
  const documentGeneration = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  return <ModelSceneRuntimeDocument key={`${modelItemId}:${documentGeneration}`} {...props} />
}

function ModelSceneRuntimeDocument({ browserSlot, statusSlot, ...props }: ModelSceneRuntimeProps): ReactElement {
  const w = useWorkbenchRuntime(props)
  usePublishModelRuntime(w)
  useModelPort(w)
  const inspect = useInspectTool(w)
  const resolveEdge = useEdgeResolver(w.cacheRef, () => w.meshesRef.current.keys())
  const resolveFaceRim = useFaceRimResolver(w.cacheRef, () => w.meshesRef.current.keys())
  // In-view handles: this host turns them on (the old page provides no host, so draws none)
  // the offset plane's source plane, as the plane tool's preview shows it
  const planeReference = w.offsetPlanePreviewReference
  const resolvePlane = useCallback((planeId: string) => {
    if (planeReference === null || planeReference.id !== planeId) return null
    const { origin, normal, xDir } = planeReference.frame
    const l = Math.hypot(normal.x, normal.y, normal.z)
    if (!(l > 1e-12)) return null
    return { anchor: [origin.x, origin.y, origin.z] as const, dir: [normal.x / l, normal.y / l, normal.z / l] as const, xDir: [xDir.x, xDir.y, xDir.z] as const }
  }, [planeReference])
  const inViewHost = useMemo(() => ({ resolveEdge, resolveFaceRim, resolvePlane }), [resolveEdge, resolveFaceRim, resolvePlane])
  // The feature card stands in for the open tool dialog while the dialog publishes one; the dialog
  // stays mounted (it owns the values) and comes back when it shows a refusal the card cannot.
  const cardKind = cardDialogOf(w).kind
  const cardStandsIn = useCardStandsIn(cardKind)
  return (
    <CardHostContext.Provider value={cardKind}>
    <ModeCardHost>
    <InViewHostContext.Provider value={inViewHost}>
      <WorkbenchRoot w={w}>
        <SceneView w={w} />
        <SceneSidePanels w={w} />
        <div className="model-runtime-dialogs" data-testid="model-runtime-dialogs" data-card-stands-in={cardStandsIn} hidden={cardStandsIn}>
          <ToolDialogs w={w} />
        </div>
        {browserSlot && createPortal(<WorkbenchLeftPanel w={w} />, browserSlot)}
        {statusSlot && createPortal(<WorkbenchStatusLine w={w} />, statusSlot)}
        {inspect}
      </WorkbenchRoot>
    </InViewHostContext.Provider>
    </ModeCardHost>
    </CardHostContext.Provider>
  )
}
