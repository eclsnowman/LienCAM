// WO-3310: the Model workspace's part of the New UI, registered from this folder (WO-3306 collects
// every src/ui2/<lane>/registration.ts). The ribbon buttons run the model.* commands the runtime
// registers (WO-3300) and draw only for those; the Browser header and sections read the live model;
// the Properties card is a whole card, the running feature's while one runs, and its prompt is the one
// prompt bar at the top centre of the view.
import { READY, type CommandSpec } from '../../commands/types'
import { shownPartIdOf } from './openPart'
import { revertPart } from './partActions'
import { FeatureCard, PromptOverlay } from './FeatureCard'
import { HistoryStrip } from './HistoryStrip'
import { ModelHeaderActions, ModelSearch, PartPicker } from './ModelSwitcher'
import { canCopyToEdit, copyToEdit } from './copyPart'
import type { PartRef } from '../context-menu/editPart'
import { linkOf } from '../context-menu/targets'
import { useCamStore } from '../../store'
import { ModelShowCard, ModelViewCube, ModelViewToolbar } from './viewFurniture'
import { MODEL_SHOW_ROWS, MODEL_VIEW_AID_ROWS } from './viewShow'
import { BodiesSection } from './sections'
import { StepsSection } from './stepsTree'
import { OriginSection } from './originSection'
import { MODEL_GROUP_ORDER, MODEL_TOOLS, groupWordKey, modelCommandId, toolWordKey } from './modelTools'
import type { ObjectCommandContext, RibbonGroupRegistration, WorkspaceRegistration } from '../registry'
import { importPart } from './newPart'
import { PartOpeningBar } from './PartOpeningBar'
import { ConfigTableWindow } from './configurations/ConfigTable'
import { DESIGN_HOME_OBJECT_COMMANDS } from './designHomeMenu'
import './model.css'

const GROUP_ORDER_BASE = 300

const ribbonGroups: readonly RibbonGroupRegistration[] = MODEL_GROUP_ORDER.map((group, i) => ({
  id: `model-${group}`,
  workspace: 'model',
  order: GROUP_ORDER_BASE + i * 10,
  captionKey: groupWordKey(group),
  // the shell's single Model group (New model) gives way to these; New model is in the Browser header
  ...(group === 'sketch' ? { replaces: 'model' } : {}),
  actions: MODEL_TOOLS.filter(t => t.group === group).map(t => ({
    id: t.id,
    labelKey: toolWordKey(t.word),
    commandId: modelCommandId(t.id),
    ...(t.ribbon === 'menu' ? { form: 'menu' as const } : {}),
    ...(t.stack === undefined ? {} : { stack: t.stack }),
    ...(t.short === undefined ? {} : { shortLabelKey: toolWordKey(t.short) }),
  })),
}))

/** M3-D2: Insert, before Inspect: Import part takes any part file, as Setup's Import does (the
 *  sketch editor's Insert group keeps its own Import, Derive and Fit arcs). */
const INSERT_GROUP: RibbonGroupRegistration = {
  id: 'design-insert',
  workspace: 'model',
  order: GROUP_ORDER_BASE + (MODEL_GROUP_ORDER.indexOf('inspect') - 1) * 10 + 5,
  captionKey: 'ui2-model.wo3310:groupInsert',
  actions: [{ id: 'design.importPart', labelKey: 'ui2-model.wo3310:toolImportPart', icon: 'part-import', form: 'big', run: importPart }],
}

/** The part a part row or a setup's link row stands for. */
function partRefOf(ctx: ObjectCommandContext): PartRef | null {
  const t = ctx.target
  if (t.kind === 'part') return { partId: t.partId, partKind: t.partKind }
  if (t.kind !== 'part-link') return null
  const link = linkOf(useCamStore.getState().project, t.setupId, t.linkId)
  return link === undefined ? null : { partId: link.partId, partKind: link.partKind }
}

/** Option C (the owner 11-05): no part-level Done. Revert part puts the open part back as it opened;
 *  it is on the part's card, in the part view's right-click menu and in command search. */
const partOpen = () => shownPartIdOf(useCamStore.getState()) === null ? { ready: false as const, reason: 'ui2-design.s2:noPartOpen' as const } : READY
const PART_COMMANDS: readonly CommandSpec[] = [
  { id: 'design.revert', labelKey: 'ui2-design.s2:revert', helpKey: 'ui2-design.s2:tipRevert', icon: 'undo', place: 'global', group: 'app', kind: 'momentary', availability: partOpen, run: async () => { await revertPart() } },
]

export const registration: WorkspaceRegistration = {
  owner: 'model',
  commands: PART_COMMANDS,
  ribbonGroups: [...ribbonGroups.filter(g => g.order < INSERT_GROUP.order), INSERT_GROUP, ...ribbonGroups.filter(g => g.order > INSERT_GROUP.order)],
  browserHeaders: [
    // M3-D2: one header in both of Design's views (the model view and the sketch editor). Option C
    // (the owner 11-05): the part bar is gone; the header's title is the open part's name, and it
    // opens the parts menu (every part, New part, Import), as the bar's switch did
    { id: 'model-header', workspace: 'design', titleKey: 'ui2-model.wo3310:modelBrowser', Title: PartPicker, Actions: ModelHeaderActions, Below: ModelSearch },
  ],
  browserSections: [
    // Option C (the owner 11-05, the study's T1): one list. Origin folded at the top, then the Steps in
    // model order with the roll-back bar (each sketch, plane and picture once, with its eye), then
    // Bodies. Document settings, Named views and Parameters are on the part's Properties card
    // (PartCard). A group with nothing in it is not drawn.
    { id: 'model-origin', workspace: 'model', order: 150, titleKey: 'ui2-design.m3b6:sectionOrigin', Component: OriginSection },
    { id: 'model-steps', workspace: 'model', order: 160, titleKey: 'ui2-design.s5:sectionSteps', Component: StepsSection },
    { id: 'model-bodies', workspace: 'model', order: 450, titleKey: 'ui2-model.wo3310:sectionBodies', Component: BodiesSection },
  ],
  propertiesCards: [
    {
      id: 'model-feature',
      workspace: 'model',
      kind: 'model-feature',
      // last of the Model cards: a selection card of another lane wins; the card follows the port itself
      order: 900,
      titleKey: 'ui2-model.wo3310:featureCard',
      matches: () => true,
      Component: FeatureCard,
      ownHeader: true,
    },
  ],
  viewOverlays: [
    { id: 'model-prompt', workspace: 'model', order: 100, placement: 'top', Component: PromptOverlay },
    // M3-B6: the view furniture of the other workspaces: the View cube lower left, the view toolbar
    // bottom centre, the Show card lower right
    { id: 'model-viewcube', workspace: 'model', order: 100, placement: 'left', Component: ModelViewCube },
    { id: 'model-viewtoolbar', workspace: 'model', order: 100, placement: 'right', Component: ModelViewToolbar },
    { id: 'model-showcard', workspace: 'model', order: 200, placement: 'right', Component: ModelShowCard },
  ],
  showRows: [...MODEL_SHOW_ROWS, ...MODEL_VIEW_AID_ROWS],
  stripItems: [{ id: 'model-history', workspace: 'model', order: 100, Component: HistoryStrip }],
  // step 1 (b): opening a part shows a bar at once, over the tab it was opened from
  windows: [{ id: 'part-opening', Component: PartOpeningBar }, { id: 'part-configurations', Component: ConfigTableWindow }],
  objectCommands: [
    ...DESIGN_HOME_OBJECT_COMMANDS,
    // W2 (decision 5): a part is a link, so an edit changes every setup that uses it; this edits a
    // copy instead, in every right-click menu of a part (Setup's tree, the 3D view, Design's Parts)
    {
      id: 'design.copyToEdit', labelKey: 'ui2-design.m3b6:copyToEdit', icon: 'copy-code', appliesTo: ['part', 'part-link'], section: 'act', order: 11,
      present: ctx => { const ref = partRefOf(ctx); return ref !== null && canCopyToEdit(ref) },
      run: async ctx => { const ref = partRefOf(ctx); if (ref) await copyToEdit(ref) },
    },
  ],
}
