import type { Operation, Project, Setup, WCS } from '../types'
import { OPERATION_REGISTRY } from './registry'
import { editOperation } from './operationEdits'
import { operationAuthoringDecision, setupAuthoringDecision } from './authoring'
import type { AuthoringText, OperationAuthoringFacts, SetupAuthoringFacts } from './authoring'

// Speed S5 A1: a generated moves list the store has deep-frozen (every move and the list).
// It cannot be written - any write throws - so an update carries it by reference instead of
// copying millions of moves on the page. Only a frozen list may be registered.
const sealedMoveLists = new WeakSet<object>()
export function registerSealedMoveList(moves: readonly object[]): void {
  if (!Object.isFrozen(moves)) throw new Error('registerSealedMoveList: the list is not frozen')
  sealedMoveLists.add(moves)
}
function clonePatch(patch: Partial<Operation>): Partial<Operation> {
  const moves = patch.toolpathMoves
  if (!moves || !sealedMoveLists.has(moves)) return structuredClone(patch)
  // Same keys in the same order; only the sealed list is shared.
  const out: Record<string, unknown> = {}
  for (const key of Object.keys(patch)) {
    const value = (patch as Record<string, unknown>)[key]
    out[key] = key === 'toolpathMoves' ? value : structuredClone(value)
  }
  return out as Partial<Operation>
}

export type SetupPatch = Omit<Partial<Setup>, 'wcs' | 'id' | 'machineActions'> & { wcs?: Partial<WCS> }
export type CamCommand =
  | { kind: 'setup.add'; setup: Setup }
  | { kind: 'setup.update'; setupId: string; patch: SetupPatch }
  | { kind: 'operation.add'; setupId: string; operation: Operation }
  | { kind: 'operation.update'; setupId: string; operationId: string; patch: Partial<Operation> }
  | { kind: 'operation.remove'; setupId: string; operationId: string }
export type CamAuthoringCheck =
  | { kind: 'operation'; facts: OperationAuthoringFacts; text: AuthoringText }
  | { kind: 'setup'; facts: SetupAuthoringFacts }
export type CamCommandResult = { ok: true; project: Project; authored: boolean; addedOperation: boolean }
  | { ok: false; code: 'invalid-command' | 'missing-target' | 'duplicate-id' | 'invalid-draft'; message?: string }

/** Existing product invalidation/authority adapters. All work is prepared before
 * the store publishes anything; these adapters must not mutate their inputs. */
export interface CamCommandServices {
  normalizeOperation: (operation: Operation) => Operation
  updateSetup: (setup: Setup, patch: SetupPatch) => Setup
  orderOperations: (operations: Operation[]) => Operation[]
  removeOperation: (setup: Setup, operationId: string) => Setup
  reconcile: (project: Project, setupId: string, previous: Project) => Project
}

// WO-1434 / WO-1582: compute publication is not an authored edit. Preserve the
// model-reference fallback and ready dependsOnPredecessors publication routes.
// The reach trim's shortfall rides every family's ready publication (WO-1683); it is a
// generated result like the moves, so a generated toolpath is never an undo step and never
// empties Redo (Simulate regenerates after an undo; WO-3169 had exempted Bore alone).
const RESULT_FIELDS: ReadonlySet<string> = new Set<keyof Operation>([
  'status', 'toolpathMoves', 'computeTimeMs', 'estimatedCutTimeMs',
  'estimatedCutTimeMsError', 'errorMessage', 'progress', 'progressPhase',
  'resolvedHeights', 'resolvedHeightPlan', 'generationFingerprint',
  'diagnostics', 'contourTabPreview', 'modelReferences', 'modelReferenceNote', 'outdatedReason',
  'reachShortfall', 'linkingNotes', 'cornerLoad', 'chamferTipOffset', 'tipIntoStock',
])
export function isAuthoredOperationUpdate(patch: Partial<Operation>): boolean {
  return Object.keys(patch).some(key => !RESULT_FIELDS.has(key)
    && !(key === 'dependsOnPredecessors' && patch.status === 'ready'))
}

function operationPatch(operation: Operation, patch: Partial<Operation>): Operation {
  // computing/error clears the prior path in the same write. Outdated/degraded
  // deliberately retain the established last-known-path fallback semantics.
  const clearsPath = patch.status === 'computing' || patch.status === 'error'
  const safe = patch.status !== undefined && patch.status !== 'ready' ? {
    ...patch,
    ...(clearsPath ? { toolpathMoves: undefined, computeTimeMs: undefined,
      estimatedCutTimeMs: undefined, estimatedCutTimeMsError: undefined } : {}),
    resolvedHeights: undefined, resolvedHeightPlan: undefined, generationFingerprint: undefined,
  } : patch
  const authoredKeys = ['name', 'enabled', 'toolId', 'params', 'heights', 'passes', 'linking',
    'feedrateOverride', 'geometrySelections', 'modelReferences', 'smartHeight']
  const edits = Object.entries(patch).filter(([key]) => authoredKeys.includes(key))
    .map(([path, value]) => ({ path, value }))
  // A result's model-reference refresh must not mark a generated item user-edited.
  const tracked = isAuthoredOperationUpdate(patch) && operation.provenance && edits.length
    ? editOperation(operation, edits) : operation
  return { ...tracked, ...safe }
}

/** Typed internal CAM transaction, shared by screen authoring and scripted/test
 * callers. It has no machine command, transport, active-target inference or AI
 * allow-list expansion. A failed batch returns no project to publish. */
export function prepareCamCommands(project: Project, commands: readonly CamCommand[],
  services: CamCommandServices, check?: CamAuthoringCheck): CamCommandResult {
  if (check?.kind === 'operation') {
    const decision = operationAuthoringDecision(check.facts, check.text)
    if (!decision.canCreate) return { ok: false, code: 'invalid-draft', message: decision.message }
  } else if (check?.kind === 'setup' && !setupAuthoringDecision(check.facts)) {
    return { ok: false, code: 'invalid-draft' }
  }
  let next = project
  let authored = false
  let addedOperation = false
  for (const command of commands) {
    // Runtime allow-list as well as the TS union: arbitrary external/JS input
    // cannot smuggle machine actions or project/machine patches into this API.
    if (!command || !['setup.add', 'setup.update', 'operation.add', 'operation.update', 'operation.remove'].includes(command.kind)) {
      return { ok: false, code: 'invalid-command' }
    }
    if (command.kind === 'setup.add') {
      if (!command.setup || command.setup.machineActions?.length || !Array.isArray(command.setup.operations)
        || command.setup.operations.some(op => !Object.hasOwn(OPERATION_REGISTRY, op.type))) return { ok: false, code: 'invalid-command' }
      if (next.setups.some(setup => setup.id === command.setup.id)) return { ok: false, code: 'duplicate-id' }
      next = { ...next, setups: [...next.setups, structuredClone(command.setup)], activeSetupId: command.setup.id }
      authored = true
      continue
    }
    const setup = next.setups.find(candidate => candidate.id === command.setupId)
    if (!setup) return { ok: false, code: 'missing-target' }
    let updated: Setup
    if (command.kind === 'setup.update') {
      if (!command.patch || 'machineActions' in command.patch || 'id' in command.patch
        || command.patch.operations?.some(op => !Object.hasOwn(OPERATION_REGISTRY, op.type))) return { ok: false, code: 'invalid-command' }
      updated = services.updateSetup(setup, structuredClone(command.patch))
      authored = true
    } else if (command.kind === 'operation.add') {
      if (!command.operation || !Object.hasOwn(OPERATION_REGISTRY, command.operation.type)) return { ok: false, code: 'invalid-command' }
      if (next.setups.some(candidate => candidate.operations.some(op => op.id === command.operation.id)
        || candidate.machineActions?.some(action => action.id === command.operation.id))) return { ok: false, code: 'duplicate-id' }
      let operation: Operation
      try { operation = services.normalizeOperation(structuredClone(command.operation)) }
      catch (error) { return { ok: false, code: 'invalid-draft', message: error instanceof Error ? error.message : String(error) } }
      updated = { ...setup, operations: services.orderOperations([...setup.operations, operation]) }
      next = { ...next, activeOperationId: operation.id }
      authored = true
      addedOperation = true
    } else {
      const operation = setup.operations.find(candidate => candidate.id === command.operationId)
      if (!operation) return { ok: false, code: 'missing-target' }
      if (command.kind === 'operation.remove') {
        updated = services.removeOperation(setup, command.operationId)
        authored = true
      } else {
        if (!command.patch || 'id' in command.patch || 'provenance' in command.patch || 'itemKey' in command.patch || 'userEdited' in command.patch
          || (command.patch.type !== undefined && !Object.hasOwn(OPERATION_REGISTRY, command.patch.type))) return { ok: false, code: 'invalid-command' }
        updated = { ...setup, operations: setup.operations.map(op => op === operation
          ? operationPatch(op, clonePatch(command.patch)) : op) }
        authored ||= isAuthoredOperationUpdate(command.patch)
      }
    }
    const previous = next
    next = { ...next, setups: next.setups.map(candidate => candidate === setup ? updated : candidate) }
    if (command.kind === 'operation.update' || command.kind === 'operation.remove') {
      next = services.reconcile(next, setup.id, previous)
    }
  }
  return { ok: true, project: next, authored, addedOperation }
}
