// workZeroTool - P4-MACHINE-TLO-FIRST-TOOL (Architect safety order, 11-17).
//
// THE LENGTH CHANGE AT A TOOL CHANGE IS MEASURED AGAINST THE TOOL THE WORK Z
// WAS SET WITH, never against the tool table's starred reference alone.
//
// Board run 11-17 (src/tests/evidence/BOARD-RUN-2026-11-17, run.log S4): the
// file opened "T1 M6", which does not stop, and T1 had never been measured. At
// the T6 card the operator pulled the same cutter 5.0 mm further out; the app
// applied 2.845 mm - T6's difference to the record's reference tool. Had G54 Z
// been touched off with T1, T6 would have cut about 2.2 mm too deep.
//
// The work Z belongs to one tool: the tool in the spindle when this
// connection's Z work zero was confirmed, else the program's first tool, else
// the tool in the spindle at the change, else the starred reference tool.
// Its stored setter reading is the baseline. A tool that was never measured is measured first - before it
// comes out when it is the tool in the spindle, or as the incoming tool when
// the change fits that same tool (its own length change is then zero).
//
// Pure module: no store, no controller. machineSession owns the sequencing.

import { findTool, type MachineToolTable } from './toolTable'

export interface WorkZeroToolInput {
  /** The tool in the spindle when this connection's Z work zero was confirmed; null = not seen. */
  touchOffTool: number | null
  /** The loaded program's first T word; null = none (or a typed change). */
  programFirstTool: number | null
  /** The tool in the spindle at the hold (the outgoing tool); null or 0 = not known. */
  outgoingTool: number | null
  /** The tool the change fits. */
  incomingTool: number | null
}

export type WorkZeroToolPlan =
  /** The work Z tool has a setter reading: the baseline is that reading. */
  | { kind: 'stored'; tool: number; probedMachineZ: number }
  /** Never measured and still in the spindle: measure it before the swap. */
  | { kind: 'measure-first'; tool: number }
  /** Never measured and it is the tool going in: its own measure is the baseline. */
  | { kind: 'incoming'; tool: number | null }

/** A T number that names a tool. T0 is "not known" (WO-2016). */
function known(tool: number | null | undefined): tool is number {
  return typeof tool === 'number' && Number.isInteger(tool) && tool > 0
}

/** The tool the work Z was set with, by the order above. When nothing this
 *  connection saw names one, the table's starred reference stands - the
 *  operator's own word for "the tool that was active when work Z0 was set" -
 *  and then the incoming tool. Null when nothing names one at all. */
export function workZeroToolNumber(input: WorkZeroToolInput, reference: number | null = null): number | null {
  if (known(input.touchOffTool)) return input.touchOffTool
  if (known(input.programFirstTool)) return input.programFirstTool
  if (known(input.outgoingTool)) return input.outgoingTool
  if (known(reference)) return reference
  return known(input.incomingTool) ? input.incomingTool : null
}

/** How the first change of a connection finds the length of the work Z tool. */
export function planWorkZeroTool(table: MachineToolTable, input: WorkZeroToolInput): WorkZeroToolPlan {
  const tool = workZeroToolNumber(input, table.reference)
  if (tool === null) return { kind: 'incoming', tool: input.incomingTool }
  const reading = findTool(table, tool)?.probedMachineZ
  if (typeof reading === 'number' && Number.isFinite(reading)) {
    return { kind: 'stored', tool, probedMachineZ: reading }
  }
  if (tool === input.incomingTool) return { kind: 'incoming', tool }
  // Never measured and not the tool going in: the one that can be measured is
  // the one in the spindle now. When the work Z tool is not the one reported
  // there, the spindle's tool is still what the program cut with since Z was set.
  return { kind: 'measure-first', tool: known(input.outgoingTool) ? input.outgoingTool : tool }
}

/**
 * The work Z tool's length against the table's reference tool - the value a
 * length "in force" holds when the work Z belongs to that tool. A tool's
 * change at an M6 is then its own difference to the reference less this, which
 * is its setter reading less the work Z tool's: the reference cancels out.
 * Null when the table has no measured reference.
 */
export function workZeroToolLengthToReference(table: MachineToolTable, workZeroToolMachineZ: number): number | null {
  if (table.reference === null) return null
  const ref = findTool(table, table.reference)?.probedMachineZ
  if (typeof ref !== 'number' || !Number.isFinite(ref) || !Number.isFinite(workZeroToolMachineZ)) return null
  return workZeroToolMachineZ - ref
}
