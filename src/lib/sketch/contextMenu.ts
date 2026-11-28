// Sketch right-click context menu model (interaction framework).
//
// PURE decision layer: given the machine state + selection it answers
// "which items does the right-click menu offer?" in three modes:
//
//   ARMED TOOL    tool-aware items: Confirm step (when the current step
//                 is confirmable), Cancel tool, construction-mode toggle
//   SELECTION     valid constraint shortcuts for the selected operand
//                 set (the SAME validity map as the Stage 4 toolbox
//                 buttons), Delete, Toggle construction, and
//                 launch-with-pre-selection for Mirror / Patterns /
//                 Fillet (arming consumes the selection where the tool
//                 supports it)
//   EMPTY         tool launchers (CREATE + MODIFY + Project), with
//                 their single-key shortcut hints
//
// The component renders the items verbatim and dispatches each item's
// action through the store; nothing in here touches the DOM.

import type { Sketch, SketchConstraintKind } from './types'
import {
  PRESELECTION_TOOLS, type SketchToolId, type ToolState,
} from './tools/toolMachine'
import { toolStepStatus } from './tools/toolSteps'
import {
  planConstraintForSelection, constraintKindLabel,
} from './constraintActions'
import { SKETCH_TOOL_LABELS } from './promptBar'
import { SHORTCUT_KEY_BY_TOOL } from './tools/shortcuts'
import { decodeCenterSelectionRef } from './centerReferences'
import { patternForSelection } from './patterns'

export type ContextMenuAction =
  | { kind: 'edit-pattern' }
  | { kind: 'break-pattern' }
  | { kind: 'confirm-step' }                                   // sketchToolEnd
  | { kind: 'cancel-tool' }                                    // disarm to select
  | { kind: 'toggle-construction' }                            // mode / selection flip
  | { kind: 'apply-constraint'; constraint: SketchConstraintKind }
  | { kind: 'copy-selection' }
  | { kind: 'paste-selection' }
  | { kind: 'delete-selection' }
  | { kind: 'group-block' }                                    // SKC-BLOCKS: group into block
  | { kind: 'explode-block' }                                  // SKC-BLOCKS: explode block
  | { kind: 'edit-block' }                                     // SKC-BLOCKS Stage 4: enter edit-in-place
  | { kind: 'insert-instance' }                                // SKC-BLOCKS Stage 5: place another instance
  | { kind: 'finish-block-edit' }                               // SKC-BLOCKS Stage 4: exit, re-freeze
  | { kind: 'cancel-block-edit' }                               // SKC-BLOCKS Stage 4: exit, revert
  | { kind: 'arm-tool'; tool: SketchToolId }                   // setSketchTool

export interface ContextMenuItem {
  id: string
  label: string
  action: ContextMenuAction
  /** Render a separator line above this item. */
  separatorBefore?: boolean
  disabled?: boolean
  /** Which sideways flyout the item lives in (groupSketchContextMenu); none = top level. */
  group?: SketchMenuGroup
}

/** The flyouts a long menu folds into (the owner, 11-02: the selection menu ran ~25 rows off the page). */
export type SketchMenuGroup = 'constrain' | 'create' | 'edit' | 'pattern' | 'modify' | 'transform'

export const SKETCH_MENU_GROUP_LABELS: Readonly<Record<SketchMenuGroup, string>> = {
  constrain: 'Constrain', create: 'Create', edit: 'Edit', pattern: 'Pattern', modify: 'Modify', transform: 'Transform',
}

/** A top-level row: one item, or a flyout holding a group's items. */
export type SketchMenuEntry =
  | { kind: 'item'; item: ContextMenuItem; separatorBefore?: boolean }
  | { kind: 'group'; id: SketchMenuGroup; label: string; items: ContextMenuItem[]; separatorBefore?: boolean }

/** Constraint rows stay at the top level up to this many; more fold into "Constrain ›". */
const INLINE_CONSTRAINTS = 3

/** Fold the flat menu into top-level rows: ungrouped items stay, each group becomes one flyout at
 *  the place its first item had (a group of up to three constraints stays inline). Item order and
 *  ids are kept, so every item is still reachable exactly once. */
export function groupSketchContextMenu(items: readonly ContextMenuItem[]): SketchMenuEntry[] {
  const counts = new Map<SketchMenuGroup, number>()
  for (const it of items) if (it.group) counts.set(it.group, (counts.get(it.group) ?? 0) + 1)
  const inline = (g: SketchMenuGroup | undefined) => g === undefined || (g === 'constrain' && (counts.get(g) ?? 0) <= INLINE_CONSTRAINTS)
  const out: SketchMenuEntry[] = []
  const open = new Map<SketchMenuGroup, Extract<SketchMenuEntry, { kind: 'group' }>>()
  let prevGroup: SketchMenuGroup | undefined | null = null
  for (const it of items) {
    if (inline(it.group)) {
      // a rule between inline constraints and what follows, as the flat menu drew
      const sep = out.length > 0 && (it.separatorBefore === true || (prevGroup !== it.group && prevGroup !== null))
      out.push({ kind: 'item', item: { ...it, separatorBefore: false }, separatorBefore: sep })
      prevGroup = it.group
      continue
    }
    const g = it.group!
    let entry = open.get(g)
    if (!entry) {
      entry = { kind: 'group', id: g, label: SKETCH_MENU_GROUP_LABELS[g], items: [], separatorBefore: out.length > 0 && prevGroup !== null && (prevGroup === undefined || prevGroup === 'constrain') }
      open.set(g, entry)
      out.push(entry)
      prevGroup = g
    }
    entry.items.push({ ...it, separatorBefore: entry.items.length > 0 && it.separatorBefore === true })
  }
  return out
}

/** The flyout a tool launcher belongs in. */
function launcherGroup(tool: SketchToolId, empty: boolean): SketchMenuGroup | undefined {
  if (tool === 'mirror' || tool.startsWith('pattern-')) return 'pattern'
  if (tool === 'move' || tool === 'rotate' || tool === 'scale') return 'transform'
  if (tool === 'project') return undefined
  if (!empty) return 'modify'
  return EMPTY_LAUNCHERS.indexOf(tool) < EMPTY_LAUNCHERS.indexOf(FIRST_MODIFY) ? 'create' : 'modify'
}

export interface ContextMenuArgs {
  /** Machine state (store: sketchTool / sketchToolChain). */
  state: ToolState
  sketch: Sketch | null
  selectedIds: readonly string[]
  /** Draw-as-construction mode (armed-tool toggle item). */
  constructionMode: boolean
  /** SKC-BLOCKS Stage 4: a block edit-in-place session is currently open. When
   *  true, Finish/Cancel items lead the menu (whatever mode it would otherwise
   *  build) and the group/explode/edit-block items are suppressed -- there is
   *  nothing to group/explode/re-enter while already inside a session. */
  blockEditActive?: boolean
}

/** Constraint kinds offered as selection shortcuts, toolbox order. */
const CONSTRAINT_MENU_KINDS: readonly SketchConstraintKind[] = [
  'coincident', 'concentric', 'parallel', 'perpendicular', 'collinear',
  'horizontal', 'vertical', 'tangent', 'equal', 'midpoint',
  'symmetric', 'fix', 'point_on_object',
]

/** Tool launchers offered on empty right-click (curated, CREATE then
 *  MODIFY then Project — the full toolbox stays the complete list). */
const EMPTY_LAUNCHERS: readonly SketchToolId[] = [
  'line', 'rect-corner', 'circle-center', 'arc-3pt', 'polygon', 'gear', 'slot',
  'point', 'smart-dimension',
  'trim', 'split', 'extend', 'fillet', 'chamfer', 'offset', 'mirror',
  'pattern-linear', 'pattern-circular', 'pattern-path', 'move', 'rotate', 'scale',
  'project',
]

/** First MODIFY launcher in EMPTY_LAUNCHERS (separator placement). */
const FIRST_MODIFY: SketchToolId = 'trim'

/** Launchers offered on a selection right-click: EVERY tool that
 *  consumes a pre-selection when armed. Derived from PRESELECTION_TOOLS
 *  (single source of truth — a tool gaining pre-selection seeding can
 *  never be missing here); arming consumes the selection as operands
 *  via armToolWithSelection (fillet seeds every shared corner among the
 *  selected lines, offset seeds the first selected curve's chain). */
const SELECTION_LAUNCHERS: ReadonlyArray<{ tool: SketchToolId; seeds: boolean }> =
  [...PRESELECTION_TOOLS].map((tool) => ({ tool, seeds: true }))

function launcherLabel(tool: SketchToolId): string {
  const key = SHORTCUT_KEY_BY_TOOL[tool]
  return key ? `${SKETCH_TOOL_LABELS[tool]} (${key})` : SKETCH_TOOL_LABELS[tool]
}

/** Build the menu items for the current state (header cases). */
export function buildSketchContextMenu(args: ContextMenuArgs): ContextMenuItem[] {
  const items = buildBaseSketchContextMenu(args)
  if (!args.blockEditActive) return items
  // SKC-BLOCKS Stage 4: Finish/Cancel LEAD the menu regardless of which base
  // case built the rest (armed-tool / selection / empty) -- a block-edit
  // session is orthogonal to the tool machine's own state, so whatever the
  // user would otherwise see stays available underneath.
  const blockEditItems: ContextMenuItem[] = [
    { id: 'finish-block-edit', label: 'Finish editing block', action: { kind: 'finish-block-edit' } },
    { id: 'cancel-block-edit', label: 'Cancel block edit', action: { kind: 'cancel-block-edit' } },
  ]
  const rest = items.length > 0
    ? [{ ...items[0], separatorBefore: true }, ...items.slice(1)]
    : items
  return [...blockEditItems, ...rest]
}

function buildBaseSketchContextMenu(args: ContextMenuArgs): ContextMenuItem[] {
  const { state, sketch, selectedIds, constructionMode, blockEditActive } = args

  // ---- ARMED: tool-aware items ------------------------------------------------
  if (state.tool !== 'select') {
    const status = toolStepStatus(state, {
      entities: sketch?.entities ?? [],
      selectedIds,
    })
    const items: ContextMenuItem[] = [
      {
        id: 'confirm-step',
        label: 'Confirm step (Enter)',
        action: { kind: 'confirm-step' },
        disabled: !(status?.confirmable ?? false),
      },
      {
        id: 'cancel-tool',
        label: `Cancel ${SKETCH_TOOL_LABELS[state.tool]} (Esc)`,
        action: { kind: 'cancel-tool' },
      },
      {
        id: 'toggle-construction',
        label: `Construction mode: ${constructionMode ? 'on' : 'off'} (Q)`,
        action: { kind: 'toggle-construction' },
        separatorBefore: true,
      },
    ]
    return items
  }

  // ---- SELECT + selection: constraints, edits, launchers ---------------------
  const hasRawEntities =
    sketch !== null &&
    selectedIds.some((id) => sketch.entities.some((e) => e.id === id))
  const hasCenterRefs =
    sketch !== null &&
    selectedIds.some((id) => {
      const ref = decodeCenterSelectionRef(id)
      return ref !== null && sketch.entities.some((e) => e.id === ref.entityId)
    })
  if (sketch && selectedIds.length > 0 && (hasRawEntities || hasCenterRefs)) {
    const items: ContextMenuItem[] = []
    // Valid constraint shortcuts only — the same plan the toolbox
    // buttons enable on (invalid kinds are dropped, not greyed: the
    // menu stays short and every item works).
    for (const kind of CONSTRAINT_MENU_KINDS) {
      const plan = planConstraintForSelection(sketch, [...selectedIds], kind)
      if (plan.ok) {
        items.push({
          id: `constraint-${kind}`,
          label: constraintKindLabel(kind),
          action: { kind: 'apply-constraint', constraint: kind },
          group: 'constrain',
        })
      }
    }
    if (hasRawEntities) {
      if (patternForSelection(sketch, selectedIds)) {
        items.push({ id: 'edit-pattern', label: 'Edit pattern', action: { kind: 'edit-pattern' }, group: 'pattern' },
          { id: 'break-pattern', label: 'Break pattern', action: { kind: 'break-pattern' }, group: 'pattern' })
      }
      items.push({
        id: 'copy-selection',
        label: 'Copy (Ctrl+C)',
        action: { kind: 'copy-selection' },
        group: 'edit',
        separatorBefore: items.length > 0,
      })
    }
    items.push({
      id: 'paste-selection',
      label: 'Paste (Ctrl+V)',
      action: { kind: 'paste-selection' },
      separatorBefore: !hasRawEntities && items.length > 0,
      group: 'edit',
    })
    items.push({
      id: 'delete-selection',
      label: hasCenterRefs && !hasRawEntities ? 'Delete owner (Del)' : 'Delete (Del)',
      action: { kind: 'delete-selection' },
      group: 'edit',
    })
    // Construction and modify tools consume whole entities. Do not silently
    // reinterpret a point-site selection as its parent curve.
    if (hasRawEntities) {
      items.push({
        id: 'toggle-construction',
        label: 'Toggle construction (Q)',
        action: { kind: 'toggle-construction' },
        group: 'edit',
      })
      // SKC-BLOCKS: group a selection of ordinary entities into a rigid block,
      // explode a single selected block, or open it for edit-in-place. Group/
      // explode/edit-block are mutually exclusive by selection shape; nested
      // blocks are refused downstream by name. Suppressed entirely while a
      // block-edit session is already open (nothing to group/explode/re-enter).
      if (!blockEditActive) {
        const selectedEntities = selectedIds
          .map((id) => sketch.entities.find((e) => e.id === id))
          .filter((e): e is NonNullable<typeof e> => e !== undefined)
        const selectedBlocks = selectedEntities.filter((e) => e.kind === 'block')
        if (selectedEntities.length === 1 && selectedBlocks.length === 1) {
          items.push({
            id: 'explode-block',
            group: 'edit',
            label: 'Explode block',
            action: { kind: 'explode-block' },
            separatorBefore: true,
          })
          items.push({
            id: 'edit-block',
            group: 'edit',
            label: 'Edit block',
            action: { kind: 'edit-block' },
          })
          items.push({
            id: 'insert-instance',
            group: 'edit',
            label: 'Place another instance',
            action: { kind: 'insert-instance' },
          })
        } else if (selectedEntities.length >= 1 && selectedBlocks.length === 0) {
          items.push({
            id: 'group-block',
            group: 'edit',
            label: 'Group into block',
            action: { kind: 'group-block' },
            separatorBefore: true,
          })
        }
      }
      SELECTION_LAUNCHERS.forEach(({ tool, seeds }, i) => {
        items.push({
          id: `launch-${tool}`,
          label: seeds ? `${launcherLabel(tool)} with selection` : launcherLabel(tool),
          action: { kind: 'arm-tool', tool },
          separatorBefore: i === 0,
          group: launcherGroup(tool, false),
        })
      })
    }
    return items
  }

  // ---- SELECT + empty: tool launchers ----------------------------------------
  const launchers = EMPTY_LAUNCHERS.map((tool): ContextMenuItem => ({
    id: `launch-${tool}`,
    label: launcherLabel(tool),
    action: { kind: 'arm-tool', tool },
    separatorBefore: tool === FIRST_MODIFY || tool === 'project',
    group: launcherGroup(tool, true),
  }))
  if (sketch === null) return launchers
  return [
    {
      id: 'paste-selection',
      label: 'Paste (Ctrl+V)',
      action: { kind: 'paste-selection' },
    },
    { ...launchers[0], separatorBefore: true },
    ...launchers.slice(1),
  ]
}
