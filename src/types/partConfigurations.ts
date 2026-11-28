// WO-3356: part configurations - the data shape. ONE part definition used in
// several places; configurations control geometry, instances control placement
// (docs/design/SKETCH-LAYERS-AND-PICKS-PLAN.md "Part configurations").
//
// Additive and unwired: nothing in the store reads these yet. The pure
// functions over them live in src/lib/project/partConfigurations.ts.

import type { Vec3 } from './index'

/** One row of the part's parameter table. Only these values may vary by
 *  configuration (architect addition 6): a sketch dimension is promoted to a
 *  parameter before a configuration can change it. */
export interface PartParameter {
  /** Stable id; the parameter DAG node is `param:<name>` (src/doc/params/node-id.ts). */
  id: string
  name: string
  /** The base expression every configuration starts from. */
  expression: string
}

/** A named set of values and suppressions over ONE shared history. */
export interface PartConfiguration {
  id: string
  name: string
  /** Parameter id -> expression, replacing the base expression in this
   *  configuration only. Keys must be ids from PartDefinition.params. */
  valueOverrides: Record<string, string>
  /** History steps this configuration suppresses. Steps that depend on one of
   *  these are suppressed with it (resolved, never stored). */
  suppressedStepIds: string[]
}

/** Where the part's history lives: the model item whose archive holds its
 *  feature DAG. Structural edits there hit every configuration. */
export interface PartHistoryRef {
  modelItemId: string
}

export interface PartDefinition {
  id: string
  name: string
  history: PartHistoryRef
  params: PartParameter[]
  configurations: PartConfiguration[]
  defaultConfigurationId: string
  /** History + parameter-table version: bumped by every structural edit to
   *  the history or the table. Part of the geometry cache key. */
  revision: number
}

/** Quarter turns about the setup's Z, as the operator turns the part on the bed. */
export type PartInstanceTurn = 0 | 90 | 180 | 270

/** Which way the part is turned over before it is placed. */
export type PartInstanceFlip = 'none' | 'x' | 'y'

/** Which face of the part's bounding box sits at the instance's pose Z. */
export type PartInstanceZAnchor = 'bottom' | 'top'

/** One placement of a part. Ops reference the instance (architect addition 3),
 *  so two instances of one part in different configurations get their own
 *  toolpaths. */
export interface PartInstance {
  id: string
  /** Shown wherever the instance is listed (refusals, the tree). */
  name: string
  partId: string
  configurationId: string
  /** The setup this instance is placed in; switching its configuration
   *  outdates that setup's operations and program. */
  setupId: string
  pose: { position: Vec3; rotation: Vec3 }
  turn: PartInstanceTurn
  flip: PartInstanceFlip
  zAnchor: PartInstanceZAnchor
}

/** The minimal view of a part's feature history the pure functions need: each
 *  step's upstream edges and the elements (stable face/edge ids, sketch layer,
 *  group and block ids) it produces. Built from the FeatureDag by the caller. */
export interface PartHistoryStep {
  id: string
  name: string
  /** Upstream step ids this step depends on (FeatureDag `consumes`). */
  consumes: string[]
  /** Element ids this step creates, so a pick can be traced to its step. */
  produces?: string[]
  /** Suppressed in the history itself, i.e. in every configuration. */
  suppressed?: boolean
}

export interface PartHistoryView {
  steps: PartHistoryStep[]
}

/** Why a step is suppressed in a configuration; the tree shows it (addition 1). */
export type StepSuppressionReason =
  | { kind: 'history' }
  | { kind: 'configuration'; configurationName: string }
  | { kind: 'depends-on'; stepId: string; stepName: string }

export interface SuppressedStep {
  stepId: string
  reason: StepSuppressionReason
  /** Plain words for the tree. */
  text: string
}

/** An instance's effective configuration, ready to feed the parameter DAG. */
export interface ResolvedPartConfiguration {
  partId: string
  configurationId: string
  configurationName: string
  /** Parameter name -> expression in effect (base or override). */
  expressions: Record<string, string>
  /** Every suppressed step, own and dependent, in history order. */
  suppressed: SuppressedStep[]
}

export type PartPickKind = 'face' | 'edge' | 'body' | 'sketch-layer' | 'sketch-group' | 'sketch-block' | 'profile'

/** One element an operation picked on one instance. */
export interface PartInstancePick {
  instanceId: string
  kind: PartPickKind
  elementId: string
  /** Display name for the element ("F12"); the element id when absent. */
  label?: string
}

/** The reason text the store records on ops a configuration switch outdates. */
export const CONFIGURATION_CHANGED_REASON = 'configuration changed'

/** The ops one configuration switch makes outdated, per setup (addition 5). */
export interface ConfigurationOutdatedSetup {
  setupId: string
  operationIds: string[]
  /** A posted program for this setup no longer matches the part. */
  programOutdated: true
  reason: typeof CONFIGURATION_CHANGED_REASON
}

/** A plain refusal; `text` is what the operator reads. */
export interface PartConfigurationRefusal {
  ok: false
  text: string
}
