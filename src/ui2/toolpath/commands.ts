// WO-3296: Toolpath's command declarations. Each command is declared once; the ribbon, command
// search and other lanes read it. A command is unavailable only where the software truly has
// nothing to act on (rule 11): the reason says what makes it available.
import { READY, type Availability, type CommandSpec } from '../../commands'
import { useCamStore } from '../../store'
import type { MessageKey } from '../../notices/types'
import { addMachineAction, generateAll, generateSelected, generateSetups, startOperation } from './actions'
import { enterPlayMode, exitPlayMode } from './play'
import type { CommandContext } from '../../commands'
import { hasTargets, namedOperation, namedSetup, targetsOf } from '../workflow/targets'
import { createOperation, generateOperation } from '../workflow/workflowActions'

const k = (name: string): MessageKey => `ui2-toolpath-post.wo3296:${name}`

const unavailable = (name: string): Availability => ({ ready: false, reason: k(name) })

// W4: each workflow command also takes explicit ids (src/ui2/workflow/targets.ts); the active setup
// and the selected operation are the default. An id that names nothing throws (the caller's mistake).
const needsOperation = (ctx?: CommandContext): Availability => {
  const { setupId, operationId } = targetsOf(ctx)
  if (setupId !== undefined && operationId !== undefined) { namedOperation(setupId, operationId); return READY }
  const { activeSetupId, activeOperationId } = useCamStore.getState().project
  return activeSetupId && activeOperationId ? READY : unavailable('reasonNoOperation')
}
const needsAnyOperation = (ctx?: CommandContext): Availability => {
  const { setupIds } = targetsOf(ctx)
  const setups = setupIds !== undefined ? setupIds.map(namedSetup) : useCamStore.getState().project.setups
  return setups.some(s => s.operations.length > 0) ? READY : unavailable('reasonNoOperations')
}
const needsSetup = (ctx?: CommandContext): Availability => {
  const { setupId } = targetsOf(ctx)
  if (setupId !== undefined) { namedSetup(setupId); return READY }
  return useCamStore.getState().project.activeSetupId ? READY : unavailable('reasonNoSetup')
}

/** G with a named operation regenerates that one and waits for it; else the selected one. */
function generateRun(ctx?: CommandContext): Promise<void> | void {
  const { setupId, operationId } = targetsOf(ctx)
  if (setupId !== undefined && operationId !== undefined) return generateOperation(setupId, operationId)
  generateSelected()
}

/** New operation with a type named makes it as the Operation card's Create does (in the named
 *  setup, else the active one); without one it opens the New Operation window, as before. */
function newOperationRun(ctx?: CommandContext): void {
  if (!hasTargets(ctx, ['opType', 'toolId', 'partId', 'loopIds'])) {
    const { setupId } = targetsOf(ctx)
    if (setupId !== undefined) useCamStore.getState().setActiveSetup(namedSetup(setupId).id)
    startOperation()
    return
  }
  const t = targetsOf(ctx)
  const setupId = t.setupId ?? useCamStore.getState().project.activeSetupId
  if (!setupId) throw new Error('name the setupId: no setup is active')
  if (t.opType === undefined) throw new Error('name the opType of the new operation')
  createOperation({
    setupId, opType: t.opType,
    ...(t.toolId !== undefined ? { toolId: t.toolId } : {}),
    ...(t.partId !== undefined ? { partId: t.partId } : {}),
    ...(t.loopIds !== undefined ? { loopIds: t.loopIds } : {}),
  })
}

export const TOOLPATH_COMMANDS: readonly CommandSpec[] = [
  { id: 'toolpath.generate', labelKey: k('actGenerate'), place: 'toolpath', group: 'generate', kind: 'momentary', availability: needsOperation, run: generateRun },
  { id: 'toolpath.generateAll', labelKey: k('actGenerateAll'), place: 'toolpath', group: 'generate', kind: 'momentary', availability: needsAnyOperation, run: ctx => { const { setupIds } = targetsOf(ctx); if (setupIds === undefined) { generateAll(); return } return generateSetups(setupIds) } },
  { id: 'toolpath.newOperation', labelKey: k('actNewOperation'), place: 'toolpath', group: 'types', kind: 'momentary', availability: needsSetup, run: newOperationRun },
  { id: 'toolpath.operatorStop', labelKey: k('actOperatorStop'), place: 'toolpath', group: 'actions', kind: 'momentary', availability: () => READY, run: () => addMachineAction('operator_stop') },
  // M3 B7: Play mode, the whole job (Simulate folded into Toolpath), and the way back
  { id: 'toolpath.playJob', labelKey: k('actPlayJob'), place: 'toolpath', group: 'play', kind: 'momentary', availability: needsAnyOperation, run: enterPlayMode, icon: 'play' },
  { id: 'toolpath.exitPlay', labelKey: k('actExitPlay'), place: 'simulate', group: 'exit', kind: 'momentary', icon: 'finish', availability: () => READY, run: exitPlayMode },
  { id: 'toolpath.runMacro', labelKey: k('actRunMacro'), place: 'toolpath', group: 'actions', kind: 'momentary', availability: () => READY, run: () => addMachineAction('run_macro') },
]
