// WO-3285 (UI M2 W1-H): the one place the New UI shell imports today's panels. They are hosted
// exactly as they are (same components, same store actions, same results); the shell frames them
// in cards and never edits them. Screens in later waves replace these hosts one at a time, so a
// test of the shell swaps this module for plain stand-ins.
import { lazy, Suspense, useLayoutEffect } from 'react'
import { Viewport } from '../../components/viewport/Viewport'
import { ViewportErrorBoundary } from '../../components/viewport/ViewportErrorBoundary'
import { MachineStatusChip } from '../../components/toolbar/MachineStatusChip'
import { MachineLibraryModal } from '../../components/modals/MachineLibraryModal'
import { NewOperationModal } from '../../components/modals/NewOperationModal'
import { useCamStore } from '../../store'
import { fullEditorClosed, isFullEditor, routeWindowAskToCard } from '../operation-card/route'
import { SketchEntryModal } from '../../components/modals/SketchEntryModal'
import { ModelEntryModal } from '../../components/modals/ModelEntryModal'
import { ConfirmModal } from '../confirm/ConfirmModal'
import { ExportModal } from '../../components/modals/ExportModal'
import { BooleanMeshDialog } from '../../components/modals/BooleanMeshDialog'
import { MeshViewerModal } from '../../components/machine/MeshViewerModal'
import { GuidedSetupHost } from '../../components/modals/GuidedSetupHost'
import { useGlobalShortcuts } from '../../hooks/useGlobalShortcuts'
import { registerSketchDevSeed } from '../../lib/sketch/demoSeed'
import { installAgentBridge } from '../../lib/agent/rendererBridge'
import { useEffect } from 'react'
import type { HostedWindowId } from '../registry/types'

// The Model and Control workspaces load on first entry, as in the shipped shell, and stay mounted
// afterwards (the shell hides them) so a serial session and the model state survive tab changes.
// WO-3300: Model is the scene runtime alone (no old chrome); its tree and status line draw in the
// slots the shell's grid hands it.
const ModelSceneRuntime = lazy(() =>
  import('../../components/model3d/runtime/ModelSceneRuntime').then(m => ({ default: m.ModelSceneRuntime })),
)
const ControlPage = lazy(() =>
  import('../../components/machine/ControlPage').then(m => ({ default: m.ControlPage })),
)

export function MachineStatusHost() { return <MachineStatusChip /> }

export function ViewportHost({ suspended, resetKey }: { suspended: boolean; resetKey: string }) {
  return (
    <ViewportErrorBoundary resetKey={resetKey}>
      <Viewport suspended={suspended} />
    </ViewportErrorBoundary>
  )
}

export function ModelWorkspaceHost({ modelItemId, loading, browserSlot, statusSlot }: {
  modelItemId: string | undefined
  loading: string
  browserSlot: Element | null
  statusSlot: Element | null
}) {
  return (
    <Suspense fallback={<div data-testid="part-workspace-loading">{loading}</div>}>
      <ModelSceneRuntime embedded modelItemId={modelItemId} browserSlot={browserSlot} statusSlot={statusSlot} />
    </Suspense>
  )
}

export function ControlWorkspaceHost({ loading }: { loading: string }) {
  return (
    <Suspense fallback={<div data-testid="control-workspace-loading">{loading}</div>}>
      <ControlPage />
    </Suspense>
  )
}

// a hook beside the components: the shell's test stands in for this whole module
/** The shipped shell's app-level wiring that is not a panel: global shortcuts and the agent bridge. */
// eslint-disable-next-line react-refresh/only-export-components
export function useAppWiring(): void {
  useEffect(() => { if (import.meta.env.DEV) registerSketchDevSeed() }, [])
  useGlobalShortcuts()
  useEffect(() => installAgentBridge(), [])
}

/** Every store-driven window of the shipped shell, mounted once at the root of the New UI. A window
 *  a lane registered in its place (`replaced`) is left out. */
export function WindowHosts({ replaced }: { replaced?: ReadonlySet<HostedWindowId> }) {
  const hosted = (id: HostedWindowId) => !replaced?.has(id)
  return (
    <>
      {hosted('machine-library') && <MachineLibraryModal />}
      {hosted('new-operation') && <NewOperationHost />}
      {hosted('sketch-entry') && <SketchEntryModal />}
      {hosted('model-entry') && <ModelEntryModal />}
      {hosted('export') && <ExportModal />}
      {hosted('guided-setup') && <GuidedSetupHost />}
      {hosted('boolean-mesh') && <BooleanMeshDialog />}
      {hosted('mesh-viewer') && <MeshViewerModal />}
      {hosted('confirm') && <ConfirmModal />}
    </>
  )
}

/** WO-3388 step 4: a New UI ask for the New Operation window opens the Operation card instead;
 *  only the card's Full editor opens the window (operation-card/route.ts). */
export function NewOperationHost() {
  const modal = useCamStore(s => s.activeModal)
  const asked = modal === 'new-operation' || modal === 'edit-operation'
  const routed = asked && !isFullEditor()
  useLayoutEffect(() => {
    if (routed) routeWindowAskToCard()
    else if (!asked) fullEditorClosed()
  }, [routed, asked])
  return routed ? null : <NewOperationModal />
}
