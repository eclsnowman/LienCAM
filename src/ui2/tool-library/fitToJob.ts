// Audit round 2 (A10): a tool made new (the Tool library's New tool, the Operation card's starter
// set and New tool) starts out fitting the job in front of it. It takes the next free tool number,
// so the post writes a T word, and its spindle speed stays inside the machine's range. Its flute
// length is a fact about the cutter and is never changed here: an end mill too short to cut through
// the active setup's stock (1 mm past its bottom) says so in one line.
import { textFor } from '../../i18n'
import { rpmInMachineRange } from '../../lib/machine/spindleRange'
import { units } from '../../lib/units'
import { useCamStore } from '../../store'
import type { MachineConfig, Tool } from '../../types'
import { activeStockBox } from '../context-menu/closeJaws'

/** How far past the stock bottom a new end mill reaches. */
const THROUGH_MM = 1

/** The next free tool number in `tools`. */
export function nextToolNumber(tools: readonly Pick<Tool, 'toolNumber'>[]): number {
  return tools.reduce((max, t) => Math.max(max, t.toolNumber ?? 0), 0) + 1
}

export interface ToolFit {
  readonly tool: Tool
  /** Set when the tool still cannot cut through the stock: its reach and the stock's depth, mm. */
  readonly short?: { readonly reachMm: number; readonly stockDepthMm: number }
}

/**
 * `tool` fitted to the job: a tool number when it has none and its speeds kept in the machine's
 * spindle range. A flat or ball end mill whose flute cannot cut through a stock `stockDepthMm`
 * deep is marked `short` (null = no stock yet, nothing to say).
 */
export function fitToolToJob(
  tool: Tool,
  job: {
    readonly tools: readonly Pick<Tool, 'toolNumber'>[]
    readonly machine: Pick<MachineConfig, 'minSpindleRpm' | 'maxSpindleRpm'> | undefined
    readonly stockDepthMm: number | null
  },
): ToolFit {
  const fs = tool.feedsAndSpeeds
  const fitted: Tool = {
    ...tool,
    toolNumber: tool.toolNumber ?? nextToolNumber(job.tools),
    ...(fs ? { feedsAndSpeeds: { ...fs, default: { ...fs.default, rpm: rpmInMachineRange(fs.default.rpm, job.machine) } } } : {}),
  }
  const depth = job.stockDepthMm
  if (depth === null || !(depth > 0) || (tool.type !== 'flat_end_mill' && tool.type !== 'ball_end_mill')) return { tool: fitted }
  return fitted.fluteLength >= depth + THROUGH_MM ? { tool: fitted } : { tool: fitted, short: { reachMm: fitted.fluteLength, stockDepthMm: depth } }
}

/** `tool` fitted to the open project: its tool library (`tools`, default the store's), machine and
 *  active stock. */
export function fitToolToProject(tool: Tool, tools?: readonly Pick<Tool, 'toolNumber'>[]): ToolFit {
  const state = useCamStore.getState()
  const box = state.project ? activeStockBox(state.project) : null
  return fitToolToJob(tool, {
    tools: tools ?? state.toolLibrary,
    machine: state.project?.machine,
    stockDepthMm: box ? box.max.z - box.min.z : null,
  })
}

/** The one line for a tool that still cannot cut through the stock (null when it can). */
export function reachShortLine(fit: ToolFit): string | null {
  if (!fit.short) return null
  const len = (mm: number) => units.formatLength(mm, { precision: 1, trim: true })
  return textFor('ui2-tool-library.wo3302')('reachShort', { tool: fit.tool.name, reach: len(fit.short.reachMm), depth: len(fit.short.stockDepthMm) })
}

/** Puts that line on the console. */
export function sayReachShort(fit: ToolFit): void {
  const line = reachShortLine(fit)
  if (line) useCamStore.getState().addConsoleEvent({ severity: 'info', source: 'tool', message: line })
}
