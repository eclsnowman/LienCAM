import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'

function closeHome(): void {
  const home = screen.queryByTestId('ui2-start-window')
  if (home) fireEvent.click(within(home).getByRole('button', { name: /^Close$/ }))
}

// Owner 2026-10-28 F6 / WO-3463: exercise New UI commands after each fixture installs its seams.
export async function newModelPart(): Promise<void> {
  closeHome()
  const { newPartIn } = await import('../../ui2/model/designHomeActions')
  await act(async () => { newPartIn(null) })
}
export async function leaveModelPart(): Promise<void> {
  const { enterWorkspace } = await import('../../ui2/shell/workspaces')
  await act(async () => { enterWorkspace('setup') })
}
export async function editModelPart(id: string): Promise<void> {
  closeHome()
  const { design } = await import('../../ui2/context-menu/editPart')
  await act(async () => { design.editPart({ partId: id, partKind: 'model-item' }) })
}
export async function editGeometryPart(id: string): Promise<void> {
  closeHome()
  const { design } = await import('../../ui2/context-menu/editPart')
  await act(async () => { design.editPart({ partId: id, partKind: 'geometry' }) })
}
export async function waitForModelReady(): Promise<void> {
  const { getModelRuntimeState } = await import('../../components/model3d/runtime/modelRuntimeTools')
  await waitFor(() => {
    // New part asks for a plane; these document fixtures cancel that first pick before editing.
    const cancel = screen.queryByTestId('workbench-cancel-plane-pick')
    if (cancel) fireEvent.click(cancel)
    if (!/ready/i.test(getModelRuntimeState().status)) throw new Error('Model is not ready: ' + getModelRuntimeState().status)
  }, { timeout: 10000 })
  screen.getByTestId('solids-workbench-canvas')
}
export async function runModelTool(id: string): Promise<void> {
  const cancelPick = screen.queryByTestId('workbench-cancel-plane-pick')
  if (cancelPick) fireEvent.click(cancelPick)
  const [{ workspaceRegistry }, { modelToolCommandId }] = await Promise.all([
    import('../../ui2/registry'), import('../../components/model3d/runtime/modelRuntimeCommands'),
  ])
  await act(async () => { await workspaceRegistry.commandRegistry.run(modelToolCommandId(id), { workspace: 'model' }) })
}
export function finishModelTool(): void {
  fireEvent.click(within(screen.getByTestId('model-feature-card')).getByRole('button', { name: /^Finish$/ }))
}
