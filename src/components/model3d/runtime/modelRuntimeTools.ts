// WO-3300 (UI M2 W2-7a): what the mounted Model scene runtime offers the New UI around it. The
// runtime publishes its tool sections (the same entries the old page's rail draws, with the same
// enabled state and the same click handlers), its status line and whether a feature is being
// applied; the Model ribbon and cards (WO-3310) read this and run tools through the model.*
// commands (./modelRuntimeCommands). Nothing here decides anything: it carries the runtime's own
// values out of the runtime.
import { useSyncExternalStore } from 'react'
import type { RailSection, RailTool } from '../workbench/WorkbenchToolRail'
import type { WorkbenchScope } from './scope'

export interface ModelRuntimeTool {
  /** The rail button's test id without its 'workbench-' prefix ('extrude', 'fillet', 'undo'). */
  readonly id: string
  readonly label: string
  readonly title?: string
  readonly disabled: boolean
  readonly active: boolean
  /** The rail button's own click handler. */
  run(): void
}

export interface ModelRuntimeSection {
  readonly id: string
  readonly title: string
  readonly tools: readonly ModelRuntimeTool[]
}

export interface ModelRuntimeState {
  /** A runtime is mounted and publishing. */
  readonly mounted: boolean
  /** The status line the old page shows in its status strip. */
  readonly status: string
  /** A feature is being applied: every tool waits (the old rail greys them all). */
  readonly busy: boolean
  /** The Model mode whose palette replaces the tools ('form', 'relief'), or null. */
  readonly mode: 'form' | 'relief' | null
  /** A pick or sketch is in progress (the old rail greys most tools for it). */
  readonly picking: boolean
  readonly sections: readonly ModelRuntimeSection[]
}

const EMPTY: ModelRuntimeState = Object.freeze({ mounted: false, status: '', busy: false, mode: null, picking: false, sections: [] })

let current: ModelRuntimeState = EMPTY
let owner: object | null = null
/** What subscribers last saw; a render that changes nothing they show is not announced. */
let shownKey = ''
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of [...listeners]) listener()
}

export function toolIdOf(testId: string): string {
  return testId.replace(/^workbench-/, '')
}

function toTool(tool: RailTool): ModelRuntimeTool {
  return {
    id: toolIdOf(tool.testId),
    label: tool.label,
    title: tool.title,
    disabled: tool.disabled === true,
    active: tool.active === true,
    run: () => tool.onClick(),
  }
}

/** Publish a mounted runtime's state. `by` identifies the runtime instance, so a runtime that
 *  unmounts after another mounted does not clear the newer one. */
export function publishModelRuntime(by: object, state: Omit<ModelRuntimeState, 'mounted' | 'sections'> & { sections: readonly RailSection[] }): void {
  owner = by
  current = {
    mounted: true,
    status: state.status,
    busy: state.busy,
    mode: state.mode,
    picking: state.picking,
    sections: state.sections.map((section) => ({ id: section.id, title: section.title, tools: section.tools.map(toTool) })),
  }
  // the run handlers are always the latest render's; subscribers hear only of a change they show
  const key = JSON.stringify(current)
  if (key === shownKey) return
  shownKey = key
  emit()
}

export function clearModelRuntime(by: object): void {
  if (owner !== by) return
  owner = null
  current = EMPTY
  shownKey = ''
  emit()
}

export function getModelRuntimeState(): ModelRuntimeState {
  return current
}

export function subscribeModelRuntime(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function useModelRuntimeState(): ModelRuntimeState {
  return useSyncExternalStore(subscribeModelRuntime, getModelRuntimeState, getModelRuntimeState)
}

export function findModelRuntimeTool(id: string, state: ModelRuntimeState = current): ModelRuntimeTool | undefined {
  for (const section of state.sections) {
    const tool = section.tools.find((candidate) => candidate.id === id)
    if (tool) return tool
  }
  return undefined
}

/** Run a tool exactly as its rail button does. Returns false, and does nothing, when the tool is
 *  not offered now or is greyed (the rail's button would not click either). */
export function runModelRuntimeTool(id: string): boolean {
  const tool = findModelRuntimeTool(id)
  if (!tool || tool.disabled || current.busy) return false
  tool.run()
  return true
}

/** The tool sections the old rail draws for this scope (the rail's own expression): a mode's
 *  palette while Form or Relief is open, every tool greyed while a feature is being applied. */
export function railSectionsOf(w: Pick<WorkbenchScope, 'featureAdoptionPending' | 'form' | 'relief' | 'modelingSections'>): readonly RailSection[] {
  const { featureAdoptionPending, form, relief, modelingSections } = w
  return form.active ? form.railSections : relief.active ? relief.railSections : featureAdoptionPending
    ? modelingSections.map((section) => ({
        ...section,
        tools: section.tools.map((tool) => ({ ...tool, disabled: true })),
      }))
    : modelingSections
}
