// The owner 11-14 (Post dialog audit): what posting will say about an operation's own toolpath - a
// spindle speed the machine cannot run, a toolpath with no moves, a cut larger than the machine's
// travel - is said on the operation's card, in the post's own words, where it can be fixed.
// The status reasons (out of date, error, degraded, ...) are already the card's reason line.
import { useMemo } from 'react'
import { useCamStore } from '../../store'
import { resolveSpindle } from '../../lib/post/resolve'
import { validateOpsReady, validateProgramFitsMachine } from '../../lib/post/validate'
import type { PostOperation } from '../../lib/post/types'
import type { MachineConfig, Operation, Tool } from '../../types'

/** The post's operation lines for this operation alone. */
export function operationPostNotes(op: Operation, tool: Tool | undefined, machine: MachineConfig | null | undefined): string[] {
  if (!tool || op.status !== 'ready') return []
  const moves = op.toolpathMoves ?? []
  const spindle = machine ? resolveSpindle(op, tool, machine) : { rpm: 0, dir: 'cw' as const }
  const posted = { op, tool, spindle, moves } as unknown as PostOperation
  const ready = validateOpsReady([posted]).filter(d => machine || d.code !== 'SPINDLE_RPM_CLAMPED')
  // the travel check reads the whole program; here it is this operation's toolpath
  const travel = validateProgramFitsMachine(machine, [posted]).map(d => ({ ...d, message: d.message.replace(/^Program /, `${op.name}: toolpath `) }))
  return [...ready, ...travel].map(d => d.message)
}

export function useOperationPostNotes(op: Operation): string[] {
  const machine = useCamStore(s => s.project.machine)
  const tool = useCamStore(s => s.toolLibrary.find(t => t.id === op.toolId))
  return useMemo(() => operationPostNotes(op, tool, machine), [op, tool, machine])
}
