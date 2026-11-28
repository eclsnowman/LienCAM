// The Model workbench page (the Model workspace with the New UI switch off, and the standalone
// ?lab3d=1&workbench=1 route). WO-3300 (UI M2 W2-7a): the page is a host. Everything it did lives
// in the scene runtime (./runtime/useWorkbenchRuntime: scene, camera, picking, gizmos, feature
// previews and one file per tool), called in the page's original order; this file draws the old
// chrome around the runtime's view (./workbench/chrome/). The New UI hosts the same runtime
// without this chrome (./runtime/ModelSceneRuntime).
import { useCallback, useSyncExternalStore } from 'react'
import { getDocumentGeneration, LEGACY_MODEL_ITEM_ID, subscribeDocumentGeneration } from '../../doc/documentHolder'
import { useText } from '../../i18n'
import { useWorkbenchRuntime } from './runtime/useWorkbenchRuntime'
import type { SolidsWorkbenchPageProps } from './runtime/workbenchProps'
import { WorkbenchPageLayout } from './workbench/chrome/WorkbenchPageLayout'

// The page's public names, where they lived before the split.
export type { SolidsWorkbenchPageProps } from './runtime/workbenchProps'
export type { SolidsWorkbenchHooks } from './runtime/workbenchHooks'
export { abandonableGeomClient, type AbandonableGeomClient, type GeometryBootPolicy } from './runtime/geometryBoot'
export { __setProfileRecomputeGate } from './runtime/sketchOutlinePaint'
export { resizedHoleLabel } from './runtime/pickModes'
export { currentBodyOwnerForRenderedHit, plainDiagnosticText, shellRefusalReason } from './runtime/workbenchDiagnostics'

/**
 * WO SKC-15C (THE SEVERING) -- what used to live here, and where it went.
 *
 *   `nextSketchEntityId`   the inline draw machine's entity-id minter. THE Sketcher package mints
 *                          its own ids inside `toolMachine`'s commits; the page never names an
 *                          entity again.
 *   `screenToSketchLocal`  the page's own screen->NDC->ray->plane->local(u,v) resolver, a second
 *                          copy of the picking math. The package's host owns exactly one
 *                          (`clientToPlaneWorld`, workbenchSketcherHost.ts), and it is the one the
 *                          package's snap, hover, drag and marquee all read.
 *   `withPointAt` et al.   the page's private arc/drag math. Deleted in WO SKC-12 already.
 *
 * None of them is dead-coded-around: they are gone, and the scan in
 * src/tests/model3d/oneWorkbenchSketchPointerOwner.test.ts is the file that stops them coming back.
 */

/**
 * WO INT-14: the document-lifecycle wrapper. Opening a .camproject replaces the
 * modeling document wholesale, and that CANNOT be served by re-seating `dagRef`
 * in place: `paramTable` and `history` are each constructed exactly once from
 * the dag instance at mount (see the ModelSession block below), and the body,
 * mesh, sketch-outline and appearance caches are all keyed off it. Swapping the
 * ref would leave every one of them bound to the OLD document -- a
 * half-restored workbench, which is precisely the silent partial ADR-0003
 * forbids.
 *
 * Keying the inner page on the holder's document generation remounts it
 * instead, so every document-derived construct is rebuilt from the seed by the
 * SAME code path a fresh mount already uses -- no bespoke reset path to drift
 * out of sync with the real one.
 *
 * This lives at the component's own export rather than at the two mount sites
 * because BOTH mounts render this component (the standalone
 * `?lab3d=1&workbench=1` route, mountLab3DPage.ts:76, and the embedded INT-13
 * child, App.tsx:283). Putting it here is what makes "one document, two mounts"
 * true by construction instead of by two copies of the same wiring.
 *
 * WO INT-17C Stage C1 step 5: the generation subscription is now keyed by
 * `modelItemId` (default `LEGACY_MODEL_ITEM_ID`), and the remount `key`
 * folds the item id in alongside the generation number -- so a future
 * multi-item host that mounts two different `modelItemId`s never collides
 * on one shared React key, and switching which item a single host slot
 * shows remounts exactly like a load already does today. `subscribe`/
 * `getSnapshot` are memoized on `modelItemId` (useSyncExternalStore treats
 * a new subscribe-function identity as a resubscribe) so an unrelated
 * re-render of this thin wrapper doesn't churn the holder's listener set.
 */
export function SolidsWorkbenchPage(props: SolidsWorkbenchPageProps) {
  useText('sketch-and-model-workbench')
  const modelItemId = props.modelItemId ?? LEGACY_MODEL_ITEM_ID
  const subscribe = useCallback(
    (listener: () => void) => subscribeDocumentGeneration(listener, modelItemId),
    [modelItemId],
  )
  const getSnapshot = useCallback(() => getDocumentGeneration(modelItemId), [modelItemId])
  const documentGeneration = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  return <SolidsWorkbenchPageDocument key={`${modelItemId}:${documentGeneration}`} {...props} />
}

function SolidsWorkbenchPageDocument(props: SolidsWorkbenchPageProps) {
  const w = useWorkbenchRuntime(props)
  return <WorkbenchPageLayout w={w} />
}
