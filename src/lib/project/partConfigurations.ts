// WO-3356: pure functions over part definitions, configurations and instances
// (types in src/types/partConfigurations.ts; design in
// docs/design/SKETCH-LAYERS-AND-PICKS-PLAN.md "Part configurations").
//
// No store, no kernel, no evaluation: an instance's configuration resolves to
// parameter EXPRESSIONS and suppressed step ids, which the existing parameter
// DAG and RegenScheduler evaluate (no second engine). Every edit returns new
// objects so the caller commits it as one project undo step.

import {
  CONFIGURATION_CHANGED_REASON,
  type ConfigurationOutdatedSetup,
  type PartConfiguration,
  type PartConfigurationRefusal,
  type PartDefinition,
  type PartHistoryView,
  type PartInstance,
  type PartInstancePick,
  type ResolvedPartConfiguration,
  type SuppressedStep,
} from '../../types/partConfigurations'

import type { DocumentConfiguration } from '../../doc/configuration'

export type PartConfigurationResult<T> = ({ ok: true } & T) | PartConfigurationRefusal

function refuse(text: string): PartConfigurationRefusal {
  return { ok: false, text }
}

export function findConfiguration(definition: PartDefinition, configurationId: string): PartConfiguration | undefined {
  return definition.configurations.find(c => c.id === configurationId)
}

function missingConfiguration(definition: PartDefinition, configurationId: string): PartConfigurationRefusal {
  return refuse(`Configuration ${configurationId} is not in part ${definition.name}.`)
}

/** `base`, or `base 2`, `base 3`... - the first name no configuration of the part uses. */
export function uniqueConfigurationName(definition: PartDefinition, base: string): string {
  const taken = new Set(definition.configurations.map(c => c.name))
  if (!taken.has(base)) return base
  for (let n = 2; ; n++) {
    const candidate = `${base} ${n}`
    if (!taken.has(candidate)) return candidate
  }
}

/** Suppressed steps of one configuration, each with its reason: steps the
 *  history suppresses, steps the configuration suppresses, and every step that
 *  depends on one of those (architect addition 1). History order. */
export function suppressedSteps(
  configuration: PartConfiguration,
  history: PartHistoryView,
): SuppressedStep[] {
  const byId = new Map(history.steps.map(s => [s.id, s]))
  const own = new Set(configuration.suppressedStepIds)
  const out: SuppressedStep[] = []
  const done = new Map<string, SuppressedStep | null>()
  const visit = (stepId: string, trail: Set<string>): SuppressedStep | null => {
    if (done.has(stepId)) return done.get(stepId) ?? null
    const step = byId.get(stepId)
    if (!step || trail.has(stepId)) return null
    let entry: SuppressedStep | null = null
    if (step.suppressed) {
      entry = { stepId, reason: { kind: 'history' }, text: `${step.name} is suppressed` }
    } else if (own.has(stepId)) {
      entry = {
        stepId,
        reason: { kind: 'configuration', configurationName: configuration.name },
        text: `${step.name} is suppressed in configuration ${configuration.name}`,
      }
    } else {
      trail.add(stepId)
      for (const upstreamId of step.consumes) {
        if (!visit(upstreamId, trail)) continue
        const upstream = byId.get(upstreamId)!
        entry = {
          stepId,
          reason: { kind: 'depends-on', stepId: upstreamId, stepName: upstream.name },
          text: `${step.name} is suppressed because it depends on ${upstream.name}`,
        }
        break
      }
      trail.delete(stepId)
    }
    done.set(stepId, entry)
    return entry
  }
  for (const step of history.steps) {
    const entry = visit(step.id, new Set())
    if (entry) out.push(entry)
  }
  return out
}

/** The expressions and suppressions one configuration puts into effect. */
export function resolveConfiguration(
  definition: PartDefinition,
  configurationId: string,
  history: PartHistoryView,
): PartConfigurationResult<{ resolved: ResolvedPartConfiguration }> {
  const configuration = findConfiguration(definition, configurationId)
  if (!configuration) return missingConfiguration(definition, configurationId)
  const expressions: Record<string, string> = {}
  for (const param of definition.params) {
    expressions[param.name] = configuration.valueOverrides[param.id] ?? param.expression
  }
  return {
    ok: true,
    resolved: {
      partId: definition.id,
      configurationId: configuration.id,
      configurationName: configuration.name,
      expressions,
      suppressed: suppressedSteps(configuration, history),
    },
  }
}

/** B-05 slice 1: what a replay of `configurationId` puts into the document (src/doc/configuration.ts):
 *  every parameter's formula in effect, and the steps this configuration itself switches off (the
 *  document cascades to the steps that use them). */
export function documentConfiguration(
  definition: PartDefinition,
  configurationId: string,
): PartConfigurationResult<{ configuration: DocumentConfiguration }> {
  const configuration = findConfiguration(definition, configurationId)
  if (!configuration) return missingConfiguration(definition, configurationId)
  const expressions: Record<string, string> = {}
  for (const param of definition.params) {
    expressions[param.name] = configuration.valueOverrides[param.id] ?? param.expression
  }
  return { ok: true, configuration: { name: configuration.name, expressions, suppressedStepIds: [...configuration.suppressedStepIds] } }
}

/** What one instance's configuration puts into effect. */
export function resolveInstance(
  definition: PartDefinition,
  instance: PartInstance,
  history: PartHistoryView,
): PartConfigurationResult<{ resolved: ResolvedPartConfiguration }> {
  if (instance.partId !== definition.id) {
    return refuse(`${instance.name} is an instance of another part, not ${definition.name}.`)
  }
  return resolveConfiguration(definition, instance.configurationId, history)
}

/** New configuration ("Make variant"): a copy of `fromConfigurationId` (the
 *  default when absent) under a new id and name. */
export function newConfiguration(
  definition: PartDefinition,
  options: { id: string; name: string; fromConfigurationId?: string },
): PartConfigurationResult<{ definition: PartDefinition; configuration: PartConfiguration }> {
  const fromId = options.fromConfigurationId ?? definition.defaultConfigurationId
  const source = findConfiguration(definition, fromId)
  if (!source) return missingConfiguration(definition, fromId)
  if (findConfiguration(definition, options.id)) {
    return refuse(`Part ${definition.name} already has a configuration with id ${options.id}.`)
  }
  const configuration: PartConfiguration = {
    id: options.id,
    name: uniqueConfigurationName(definition, options.name),
    valueOverrides: { ...source.valueOverrides },
    suppressedStepIds: [...source.suppressedStepIds],
  }
  return { ok: true, configuration, definition: { ...definition, configurations: [...definition.configurations, configuration] } }
}

/** A value edit in one configuration. Only parameter-table values can vary by
 *  configuration (architect addition 6); `expression` null removes the
 *  override so the base expression applies again. */
export function setConfigurationValue(
  definition: PartDefinition,
  configurationId: string,
  paramId: string,
  expression: string | null,
): PartConfigurationResult<{ definition: PartDefinition }> {
  const configuration = findConfiguration(definition, configurationId)
  if (!configuration) return missingConfiguration(definition, configurationId)
  if (!definition.params.some(p => p.id === paramId)) {
    return refuse(
      `${paramId} is not in the parameter table of ${definition.name}. Only parameter values can differ between configurations; promote it to a parameter first.`,
    )
  }
  const valueOverrides = { ...configuration.valueOverrides }
  if (expression === null) delete valueOverrides[paramId]
  else valueOverrides[paramId] = expression
  return {
    ok: true,
    definition: {
      ...definition,
      configurations: definition.configurations.map(c => (c.id === configurationId ? { ...c, valueOverrides } : c)),
    },
  }
}

/** "Make unique": a configuration used in one place - a copy of the
 *  instance's current configuration that only this instance uses. */
export function makeInstanceUnique(
  definition: PartDefinition,
  instances: readonly PartInstance[],
  instanceId: string,
  newConfigurationId: string,
): PartConfigurationResult<{ definition: PartDefinition; instances: PartInstance[]; configuration: PartConfiguration }> {
  const instance = instances.find(i => i.id === instanceId)
  if (!instance) return refuse(`Instance ${instanceId} is not in this project.`)
  if (instance.partId !== definition.id) return refuse(`${instance.name} is an instance of another part, not ${definition.name}.`)
  const source = findConfiguration(definition, instance.configurationId)
  if (!source) return missingConfiguration(definition, instance.configurationId)
  const made = newConfiguration(definition, {
    id: newConfigurationId,
    name: `${source.name} - ${instance.name}`,
    fromConfigurationId: source.id,
  })
  if (!made.ok) return made
  return {
    ok: true,
    definition: made.definition,
    configuration: made.configuration,
    instances: instances.map(i => (i.id === instanceId ? { ...i, configurationId: made.configuration.id } : i)),
  }
}

/** "Save as new part": a plain copy of the definition (no link back, no merge).
 *  The caller has already copied the history archive into `modelItemId`; the
 *  chosen instances move to the copy in the matching configuration. */
export function saveAsNewPart(
  definition: PartDefinition,
  instances: readonly PartInstance[],
  options: { partId: string; name: string; modelItemId: string; instanceIds: readonly string[] },
): PartConfigurationResult<{ definition: PartDefinition; instances: PartInstance[] }> {
  for (const id of options.instanceIds) {
    const instance = instances.find(i => i.id === id)
    if (!instance) return refuse(`Instance ${id} is not in this project.`)
    if (instance.partId !== definition.id) return refuse(`${instance.name} is an instance of another part, not ${definition.name}.`)
  }
  const copy: PartDefinition = {
    id: options.partId,
    name: options.name,
    history: { modelItemId: options.modelItemId },
    params: definition.params.map(p => ({ ...p })),
    configurations: definition.configurations.map(c => ({
      ...c,
      valueOverrides: { ...c.valueOverrides },
      suppressedStepIds: [...c.suppressedStepIds],
    })),
    defaultConfigurationId: definition.defaultConfigurationId,
    revision: 0,
  }
  const moving = new Set(options.instanceIds)
  return {
    ok: true,
    definition: copy,
    instances: instances.map(i => (moving.has(i.id) ? { ...i, partId: copy.id } : i)),
  }
}

/** Delete a configuration. Refused while instances use it, listing them, unless
 *  `moveInstancesTo` names another configuration to move them to (addition 4).
 *  Deleting the default makes the first remaining configuration the default. */
export function deleteConfiguration(
  definition: PartDefinition,
  instances: readonly PartInstance[],
  configurationId: string,
  options: { moveInstancesTo?: string } = {},
): PartConfigurationResult<{ definition: PartDefinition; instances: PartInstance[]; notes: string[] }> {
  const configuration = findConfiguration(definition, configurationId)
  if (!configuration) return missingConfiguration(definition, configurationId)
  if (definition.configurations.length === 1) {
    return refuse(`${configuration.name} is the only configuration of ${definition.name}; a part needs one.`)
  }
  const remaining = definition.configurations.filter(c => c.id !== configurationId)
  const users = instances.filter(i => i.partId === definition.id && i.configurationId === configurationId)
  const notes: string[] = []
  let nextInstances = [...instances]
  if (users.length > 0) {
    const target = options.moveInstancesTo === undefined ? undefined : remaining.find(c => c.id === options.moveInstancesTo)
    if (!target) {
      const fallback = remaining.find(c => c.id === definition.defaultConfigurationId) ?? remaining[0]
      return refuse(
        `Configuration ${configuration.name} is used by ${users.map(i => i.name).join(', ')}. Move them to ${fallback.name} first.`,
      )
    }
    const moving = new Set(users.map(i => i.id))
    nextInstances = instances.map(i => (moving.has(i.id) ? { ...i, configurationId: target.id } : i))
    notes.push(`Moved ${users.map(i => i.name).join(', ')} to ${target.name}.`)
  }
  let defaultConfigurationId = definition.defaultConfigurationId
  if (defaultConfigurationId === configurationId) {
    defaultConfigurationId = remaining[0].id
    notes.push(`${remaining[0].name} is now the default configuration.`)
  }
  return {
    ok: true,
    definition: { ...definition, configurations: remaining, defaultConfigurationId },
    instances: nextInstances,
    notes,
  }
}

/** Minimal view of setups and their operations; `partInstanceIds` are the
 *  instances an operation cuts or picks on. */
export interface SetupOperationsView {
  id: string
  operations: ReadonlyArray<{ id: string; partInstanceIds?: readonly string[] }>
}

/** Switch one instance to another configuration of its part (addition 5). The
 *  caller commits the result as ONE project undo step and marks the returned
 *  operations outdated with the reason "configuration changed": every
 *  operation in the instance's setup (the part on the bed changed shape) plus
 *  any operation elsewhere that references the instance. */
export function switchInstanceConfiguration(
  definition: PartDefinition,
  instances: readonly PartInstance[],
  instanceId: string,
  configurationId: string,
  setups: readonly SetupOperationsView[],
): PartConfigurationResult<{ instances: PartInstance[]; outdated: ConfigurationOutdatedSetup[] }> {
  const instance = instances.find(i => i.id === instanceId)
  if (!instance) return refuse(`Instance ${instanceId} is not in this project.`)
  if (instance.partId !== definition.id) return refuse(`${instance.name} is an instance of another part, not ${definition.name}.`)
  if (!findConfiguration(definition, configurationId)) return missingConfiguration(definition, configurationId)
  if (instance.configurationId === configurationId) return { ok: true, instances: [...instances], outdated: [] }
  const outdated: ConfigurationOutdatedSetup[] = []
  for (const setup of setups) {
    const operationIds = setup.operations
      .filter(op => setup.id === instance.setupId || (op.partInstanceIds ?? []).includes(instanceId))
      .map(op => op.id)
    if (operationIds.length > 0 || setup.id === instance.setupId) {
      outdated.push({ setupId: setup.id, operationIds, programOutdated: true, reason: CONFIGURATION_CHANGED_REASON })
    }
  }
  return {
    ok: true,
    instances: instances.map(i => (i.id === instanceId ? { ...i, configurationId } : i)),
    outdated,
  }
}

/** Resolve one operation pick against an instance (additions 2 and 3). A pick
 *  on an element whose step the instance's configuration suppresses refuses
 *  with a plain reason - never cuts something else, never drops the pick. */
export function resolvePick(
  definition: PartDefinition,
  instance: PartInstance,
  history: PartHistoryView,
  operationName: string,
  pick: PartInstancePick,
): PartConfigurationResult<{ stepId: string }> {
  const label = `${pick.kind} ${pick.label ?? pick.elementId}`
  if (pick.instanceId !== instance.id) {
    return refuse(`${operationName}: ${label} was picked on another instance, not ${instance.name}.`)
  }
  const resolved = resolveInstance(definition, instance, history)
  if (!resolved.ok) return refuse(`${operationName}: ${resolved.text}`)
  const step = history.steps.find(s => (s.produces ?? []).includes(pick.elementId))
  if (!step) return refuse(`${operationName}: ${label} is not in ${definition.name}.`)
  if (resolved.resolved.suppressed.some(s => s.stepId === step.id)) {
    return refuse(`${operationName}: ${label} is suppressed in configuration ${resolved.resolved.configurationName}`)
  }
  return { ok: true, stepId: step.id }
}

/** FNV-1a over a string, as 8 hex digits. */
function hash32(text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16).padStart(8, '0')
}

/** Geometry cache key: (part, configuration, history + params version). The
 *  history version is the definition's revision; the params version is a hash
 *  of the values and suppressions this configuration puts into effect, so
 *  editing one configuration never invalidates another's cached geometry. */
export function geometryCacheKey(
  definition: PartDefinition,
  configurationId: string,
): PartConfigurationResult<{ key: string }> {
  const configuration = findConfiguration(definition, configurationId)
  if (!configuration) return missingConfiguration(definition, configurationId)
  const values = [...definition.params]
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map(p => [p.id, p.name, configuration.valueOverrides[p.id] ?? p.expression])
  const suppressed = [...configuration.suppressedStepIds].sort()
  const paramsVersion = hash32(JSON.stringify({ values, suppressed }))
  return { ok: true, key: `${definition.id}|${configuration.id}|r${definition.revision}|p${paramsVersion}` }
}
