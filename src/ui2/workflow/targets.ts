// W4 (workflow plan, "MCP: build it on the same steps"): the explicit targets a workflow command
// takes. A press in the app passes none, and each command acts on what is selected or active, as
// before. A caller with no screen (a test, a future MCP) passes ids or a file instead, and the
// command acts on exactly those, through the same code the press runs. Selection is only the
// default.
//
// An id that names nothing in the project is a mistake by the caller, never something the
// operator sees: the command throws, as the registry does for an unknown command id (rule 11 is
// about what the software refuses the operator; nobody pressed anything here).
import type { CommandContext, CommandId, CommandRegistry, RunResult, Workspace } from '../../commands/types'
import { useCamStore } from '../../store'
import type { Operation, Setup } from '../../types'

export interface WorkflowTargets {
  /** The setup to act on (default: the active setup). */
  readonly setupId?: string
  /** Several setups (Generate all: default every setup). */
  readonly setupIds?: readonly string[]
  /** The part to act on (default: the selected part). */
  readonly partId?: string
  /** Parts a new setup starts with. */
  readonly partIds?: readonly string[]
  /** The operation to act on (default: the selected operation). */
  readonly operationId?: string
  /** A new operation's type (the Operation card's `operation.create` reads the same field). */
  readonly opType?: string
  /** A new operation's tool (default: the one tool in the library, as the card picks it). */
  readonly toolId?: string
  /** A new operation's picked loops (default: the type's own default). */
  readonly loopIds?: readonly string[]
  /** A new setup's name (default: the card's "Setup n"). */
  readonly name?: string
  /** The stock a new setup's origin is set on (default: the card's pick). */
  readonly stockId?: string
  /** The file to import (default: the file picker). */
  readonly file?: File
}

export type TargetContext = CommandContext & WorkflowTargets

/** What a command was handed, read through the base context type the registry passes. */
export const targetsOf = (ctx: CommandContext | undefined): WorkflowTargets => (ctx ?? {}) as TargetContext

/** The targets each workflow command reads, for a caller that has to say what it can pass. */
export const COMMAND_TARGETS: Readonly<Record<string, readonly (keyof WorkflowTargets)[]>> = Object.freeze({
  'setup.import': ['file', 'setupId'],
  'setup.importSolid': ['file', 'setupId'],
  'setup.importFlat': ['file', 'setupId'],
  'setup.newSetup': ['name', 'partIds', 'stockId'],
  'setup.linkPart': ['setupId', 'partId'],
  'setup.workOrigin': ['setupId'],
  'setup.stock': ['setupId'],
  'setup.flipSide': ['setupId'],
  'toolpath.newOperation': ['setupId', 'opType', 'toolId', 'partId', 'loopIds'],
  'toolpath.generate': ['setupId', 'operationId'],
  'toolpath.generateAll': ['setupIds'],
  'post.export': ['setupId'],
  'post.sendToControl': ['setupId'],
})

/** True when the caller named anything at all (the press passes nothing). */
export function hasTargets(ctx: CommandContext | undefined, keys: readonly (keyof WorkflowTargets)[]): boolean {
  const t = targetsOf(ctx)
  return keys.some(k => t[k] !== undefined)
}

const project = () => useCamStore.getState().project

/** The setup an explicit id names; throws when the project has none by that id. */
export function namedSetup(setupId: string): Setup {
  const setup = project().setups.find(s => s.id === setupId)
  if (!setup) throw new Error(`no setup with id ${setupId}`)
  return setup
}

/** The part an explicit id names; throws when the project has none by that id. */
export function namedPart(partId: string): { id: string; name: string } {
  const part = project().geometry.find(g => g.id === partId)
  if (!part) throw new Error(`no part with id ${partId}`)
  return part
}

/** The operation an explicit id names in that setup; throws when there is none. */
export function namedOperation(setupId: string, operationId: string): Operation {
  const op = namedSetup(setupId).operations.find(o => o.id === operationId)
  if (!op) throw new Error(`no operation with id ${operationId} in setup ${setupId}`)
  return op
}

/** Runs a command with explicit targets through the registry: the same availability check and the
 *  same run a press gets. */
export function runWithTargets(registry: Pick<CommandRegistry, 'run'>, id: CommandId, targets: WorkflowTargets,
  workspace: Workspace = 'setup'): Promise<RunResult> {
  return registry.run(id, { workspace, ...targets } as CommandContext)
}
