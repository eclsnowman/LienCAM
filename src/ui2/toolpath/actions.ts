// WO-3296: what the Toolpath ribbon presses do. Each is the store action the shipped UI already
// calls for the same press (useGlobalShortcuts, DesignTree), so nothing here changes a result.
// M3 B7 (audit P5): Generate all generates only the operations that are not up to date.
import { useCamStore } from '../../store'
import type { MachineActionKind } from '../../types'
import { noteGenerateAllPressed } from './generationRun'
import { isMachineActionKind, openNewOperationDialog } from '../../store/slices/toolpaths'
import { requestOperationCreate } from '../operation-card/createTarget'

/** G: regenerate the selected operation. */
export function generateSelected(): void {
  const s = useCamStore.getState()
  const { activeSetupId, activeOperationId } = s.project
  if (activeSetupId && activeOperationId) void s.computeOperationToolpath(activeSetupId, activeOperationId)
}

/** Shift+G: generate every toolpath that is not up to date. */
export function generateAll(): void {
  void generateSetups()
}

/** W4: Generate all with the setups named (every setup when none are), waiting for the run. A
 *  ready operation whose result is still current is skipped. */
export function generateSetups(setupIds?: readonly string[]): Promise<void> {
  noteGenerateAllPressed()
  return useCamStore.getState().computeAllToolpaths(setupIds, { staleOnly: true })
}

/** The Operations header's New operation: today's New Operation window on the active setup, as
 *  the N key opens it. Review C-05: it opens on the type of the selected operation (the window's
 *  own default when none is selected); a selected Pattern, which only the Operation card creates,
 *  opens the card on Pattern instead. */
export function startOperation(): void {
  const s = useCamStore.getState()
  const setupId = s.project.activeSetupId
  if (!setupId) return
  s.setActiveSetup(setupId)
  const selected = s.project.setups.find(x => x.id === setupId)?.operations.find(op => op.id === s.project.activeOperationId)
  const type = selected && !isMachineActionKind(selected.type) ? selected.type : undefined
  if (type === 'pattern') requestOperationCreate('pattern')
  else if (type !== undefined) openNewOperationDialog(type)
  else s.openModal('new-operation')
}

/** Feeds & speeds: the tool library, where each tool's feeds, speeds and programmed-cut check live
 *  (the Tool library lane's `tools.open` takes this press once it is registered). */
export function openFeeds(): void {
  useCamStore.getState().openModal('tool-library')
}

export function selectOperation(setupId: string, opId: string): void {
  useCamStore.getState().selectSetupOperation(setupId, opId)
}

/** Adds an Operator stop or a Run macro row to the active setup's list and selects it, as the
 *  design tree does, so its properties open. */
export function addMachineAction(kind: MachineActionKind): void {
  const s = useCamStore.getState()
  const setupId = s.project.activeSetupId
  if (!setupId) return
  selectOperation(setupId, s.addMachineAction(setupId, kind))
}
