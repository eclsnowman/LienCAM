// P7-9: machining recipes kept in the user library. A recipe is a setup's operation sequence
// (each operation's tool, heights, passes, linking, feeds and machining choices, never its picks
// of geometry), saved once and applied to another part's setup. The model and the apply code are
// recipeModel.ts and recipeApply.ts; this file adds what the library needs around them: the kept
// entry, saving from a setup, and finding each recipe tool in this computer's tool library.
// Pure: no store, no storage.
import type { Operation, Setup, Tool } from '../../types'
import { createMachiningRecipe, deserializeRecipe, serializeRecipe, type MachiningRecipe } from './recipeModel'
import { applyRecipeToSetup, type RecipeApplyResult } from './recipeApply'

/** A recipe kept in the library. */
export interface RecipeLibraryEntry {
  id: string
  name: string
  savedAt: string
  recipe: MachiningRecipe
}

export function isRecipeLibraryEntry(value: unknown): value is RecipeLibraryEntry {
  if (typeof value !== 'object' || value === null) return false
  const v = value as Record<string, unknown>
  if (typeof v.id !== 'string' || typeof v.name !== 'string' || typeof v.savedAt !== 'string') return false
  try { deserializeRecipe(JSON.stringify(v.recipe)); return true } catch { return false }
}

/** A library entry holding `setup`'s operations in list order (machine actions and folders are
 *  not part of a recipe). Read back through the model's allow-list, so the entry holds exactly
 *  what a saved recipe file would. */
export function recipeFromSetup(
  setup: Setup, tools: readonly Tool[], name: string, id: string, now: Date,
): RecipeLibraryEntry {
  const recipe = deserializeRecipe(serializeRecipe(createMachiningRecipe(name, setup.operations, tools)))
  return { id, name, savedAt: now.toISOString(), recipe }
}

/** What the library row shows: operation count and the distinct tools it uses. */
export function recipeCounts(entry: RecipeLibraryEntry): { operations: number; tools: number } {
  const ids = new Set(entry.recipe.operations.flatMap(op => op.tool ? [op.tool.id] : []))
  return { operations: entry.recipe.operations.length, tools: ids.size }
}

const same = (a: number | undefined, b: number | undefined) =>
  (a ?? 0) === (b ?? 0) || Math.abs((a ?? 0) - (b ?? 0)) < 1e-6

/** The same cutter: kind, diameter, flutes, corner radius, angle, tip, neck, cut hand and thread
 *  form (pitch or TPI, form angle, teeth). Names and numbers differ from shop to shop, so they do
 *  not decide it. */
function sameCutter(a: Tool, b: Tool): boolean {
  return a.type === b.type && same(a.diameter, b.diameter) && a.numberOfFlutes === b.numberOfFlutes &&
    same(a.cornerRadius, b.cornerRadius) && same(a.angleFromAxisDeg, b.angleFromAxisDeg) &&
    same(a.tipDiameter, b.tipDiameter) && same(a.neckDiameter, b.neckDiameter) &&
    (a.cutHand ?? 'right') === (b.cutHand ?? 'right') &&
    same(a.threadPitch, b.threadPitch) && same(a.threadTpi, b.threadTpi) &&
    same(a.threadFormAngleDeg, b.threadFormAngleDeg) && same(a.threadTeethCount, b.threadTeethCount)
}

/** What this computer's tool library knows: its library and holder ids. */
export interface LocalToolContext {
  libraryIds: readonly string[]
  holderIds: readonly string[]
}

/** A recipe tool as this computer adds it: a library or holder it does not have is dropped (the
 *  tool lands in the default library, with no holder) rather than pointing at nothing. */
function asLocalTool(tool: Tool, local: LocalToolContext | undefined): Tool {
  if (!local) return tool
  const { libraryId, holderId, ...rest } = tool
  return {
    ...rest,
    ...(libraryId !== undefined && local.libraryIds.includes(libraryId) ? { libraryId } : {}),
    ...(holderId !== undefined && local.holderIds.includes(holderId) ? { holderId } : {}),
  }
}

export interface RecipeToolPlan {
  /** The recipe with each operation's tool replaced by the library tool it will use. */
  recipe: MachiningRecipe
  /** Recipe tools this library has (same id, or the same cutter under another id). */
  found: { recipeTool: Tool; libraryTool: Tool }[]
  /** Recipe tools this library does not have; applying adds them as they were saved. */
  toAdd: Tool[]
}

/** Each recipe tool resolved against `library`: the same tool id first, then the same cutter,
 *  otherwise the recipe's own tool, to be added to the library. */
export function planRecipeTools(
  recipe: MachiningRecipe, library: readonly Tool[], local?: LocalToolContext,
): RecipeToolPlan {
  const resolved = new Map<string, Tool>()
  const found: RecipeToolPlan['found'] = []
  const toAdd: Tool[] = []
  for (const op of recipe.operations) {
    const tool = op.tool
    if (!tool || resolved.has(tool.id)) continue
    const match = library.find(t => t.id === tool.id) ?? library.find(t => sameCutter(t, tool))
    const used = match ?? asLocalTool(tool, local)
    if (match) found.push({ recipeTool: tool, libraryTool: match })
    else toAdd.push(used)
    resolved.set(tool.id, used)
  }
  return {
    recipe: { ...recipe, operations: recipe.operations.map(op => op.tool ? { ...op, tool: resolved.get(op.tool.id)! } : op) },
    found,
    toAdd,
  }
}

export interface RecipeApplication {
  /** The operations to add to the target setup, in recipe order, ready for the store. */
  operations: Operation[]
  /** Tools to add to the library first (recipe tools this library did not have). */
  toolsToAdd: Tool[]
  /** Operations left out: their saved heights cannot be read, so they cannot be added. */
  skipped: string[]
}

/** Everything applying `entry` to `setup` does, worked out before anything changes. */
export function planRecipeApplication(
  entry: RecipeLibraryEntry, setup: Setup, library: readonly Tool[], newId: () => string,
  local?: LocalToolContext,
): RecipeApplication {
  const tools = planRecipeTools(entry.recipe, library, local)
  const result: RecipeApplyResult = applyRecipeToSetup(tools.recipe, setup, [...library, ...tools.toAdd], newId)
  const skipped = new Set(result.repairRequired.map(r => r.operationName))
  return {
    operations: result.addedOperations.filter(op => op.smartHeight !== undefined),
    toolsToAdd: tools.toAdd,
    skipped: [...skipped],
  }
}
