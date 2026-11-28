// WO-3299 (UI M2 W2-6a): the one Sketch workspace, registered from this folder. The Sketch tab gets
// the ribbon (the M1 picture's Create, Modify, Constrain and Exit last), the Browser's sketch tree,
// the Sketch card in Properties, the Sketch strip and its "Editing Sketch 2" tab label. A sketch on a model
// plane or face is the `sketch.face` mode of Model with the same groups, and block edit is the
// `sketch.block` mode of Sketch with its own Exit (the group Component and the mode's exitActions are
// this lane's registry additions, R1 and R2).
import type { MessageKey } from '../../notices/types'
import { resolveMessage } from '../../notices'
import { useCamStore } from '../../store'
import { sketchSessionStore } from '../../components/model3d/workbench/sketchSessionStore'
import type { ModeRegistration, RibbonActionSpec, RibbonGroupRegistration, Workspace, WorkspaceRegistration } from '../registry'
import { SketchModeSync } from './modes'
import { ConstrainGroup, CreateGroup, InsertGroup, ModifyGroup } from './ribbon'
import { SketchBrowser, SketchBrowserTools } from './browser'
import { useOpenSketchName, useSketchBrowserTitle } from './heads'
import { SketchToolCard } from './toolCard'
import { SketchStrip } from './strip'
import { SketchOnArm } from './design'
import { NoSketchProperties } from './EmptyPrompt'
import { DesignHome } from '../model/DesignHome'
import { LayersRibbonGroup } from '../model/sketchLayers'
import { hostCommands } from './session'
import { CMD, SKETCH_COMMANDS, toolCommand } from './commands'
import {
  ARRANGE_TOOLS, BLOCK_MODE, CREATE_FAMILIES, DIMENSION_TOOL, FACE_MODE, MODIFY_TOOLS, PATTERN_FAMILY, PROJECT_TOOL, SKETCH_OWNER, type SketchTool,
} from './tools'
import './sketch.css'
import './promptIcons'


const own = (key: string) => `ui2-sketch.wo3299:${key}` as MessageKey
const wb = (key: string) => `sketch-and-model-workbench:${key}` as MessageKey

/** A tool as a ribbon action: what command search lists; it runs the tool's command. */
const armAction = (t: SketchTool): RibbonActionSpec => ({ id: toolCommand(t.id), labelKey: t.labelKey, commandId: toolCommand(t.id) })

/** The groups, in ribbon order; the same list serves the Sketch tab, block edit and a model face. */
const GROUPS = [
  {
    key: 'create', order: 200, captionKey: wb('SketchToolbox.create'), Component: CreateGroup,
    actions: [...CREATE_FAMILIES.flatMap(f => f.tools), PROJECT_TOOL].map(armAction),
  },
  {
    key: 'modify', order: 300, captionKey: wb('SketchToolbox.modify'), Component: ModifyGroup,
    actions: [...MODIFY_TOOLS, ...ARRANGE_TOOLS, ...PATTERN_FAMILY.tools].map(armAction),
  },
  {
    key: 'constrain', order: 500, captionKey: own('constrain'), Component: ConstrainGroup,
    actions: [armAction(DIMENSION_TOOL), { id: CMD.measure, labelKey: wb('SketchToolbox.measure'), commandId: CMD.measure }],
  },
  {
    key: 'insert', order: 600, captionKey: own('insert'), Component: InsertGroup,
    actions: [{ id: CMD.image, labelKey: own('image'), commandId: CMD.image }],
  },
] as const

function groups(prefix: string, workspace: Workspace, mode: string | undefined): RibbonGroupRegistration[] {
  return GROUPS.map(g => ({
    id: `${prefix}.${g.key}`,
    workspace,
    order: g.order,
    captionKey: g.captionKey,
    Component: g.Component,
    // only the Sketch tab's own groups go to command search (mode groups never do)
    actions: mode === undefined ? g.actions : [],
    mode,
  }))
}

/** Finish when a model sketch is still open (Exit also runs when the session already ended). */
function finishFace(): void {
  if (sketchSessionStore.getState().active) hostCommands('model')?.finish()
}

const modes: readonly ModeRegistration[] = [
  {
    id: FACE_MODE,
    workspace: 'model',
    labelKey: own('sketch'),
    exitLabelKey: wb('SketchChrome.finish'),
    exitIcon: 'face-sketch-finish',
    onExit: finishFace,
    exitActions: [{ id: CMD.faceCancel, labelKey: wb('SketchChrome.cancel'), commandId: CMD.faceCancel }],
    // one Finish (the owner 11-05): Cancel and Finish sit in the sketch's Properties card header
    cardExit: true,
  },
  {
    id: BLOCK_MODE,
    workspace: 'sketch',
    labelKey: own('block'),
    exitLabelKey: own('finishBlock'),
    exitIcon: 'block-finish',
    onExit: () => { void SKETCH_COMMANDS.find(c => c.id === CMD.blockFinish)?.run({ workspace: 'sketch' }) },
    exitActions: [{ id: CMD.blockCancel, labelKey: own('cancelBlock'), commandId: CMD.blockCancel }],
    cardExit: true,
  },
]

/** The Sketch tab reads "Editing Sketch 2" while a sketch is open in it. In the part editor the
 *  tab stays "Design" (one part editor, 11-02): a part's sketch is a step of the part, and the
 *  old sketch editor's state left behind must not rename the tab. */
function useEditingLabel(): string | null {
  const name = useOpenSketchName()
  const open = useCamStore(s => s.viewer.mode === 'sketch' && s.workspace !== 'part')
  return open && name !== null ? resolveMessage(own('editing'), { name }) : null
}

export const registration: WorkspaceRegistration = {
  owner: SKETCH_OWNER,
  ribbonGroups: [
    // Create takes over the shell's own Sketch group (its one button, Edit sketch, is the Browser's
    // Sketches list now)
    { ...groups('sketch', 'sketch', undefined)[0], replaces: 'sketch' },
    ...groups('sketch', 'sketch', undefined).slice(1),
    ...groups('sketch.block', 'sketch', BLOCK_MODE),
    ...groups('sketch.face', 'model', FACE_MODE),
    // One sketch environment (11-02): the open sketch's layers, a drop-down first in the ribbon
    { id: 'sketch.face.layers', workspace: 'model', order: 150, captionKey: 'ui2-design.layers:sectionLayers' as MessageKey, Component: LayersRibbonGroup, actions: [], mode: FACE_MODE },
  ],
  modes,
  browserSections: [
    // the Browser card's header: the open sketch's name, search and New sketch
    { id: 'sketch.browser.head', workspace: 'sketch', order: 100, titleKey: own('sketches'), placement: 'header', Component: SketchBrowserTools, useTitle: useSketchBrowserTitle },
    { id: 'sketch.browser', workspace: 'sketch', order: 100, titleKey: own('sketches'), Component: SketchBrowser },
  ],
  propertiesCards: [
    {
      id: 'sketch.card',
      workspace: 'sketch',
      kind: 'sketch',
      // after every card a sketch command opens (an import card, say): this one is the default
      order: 900,
      titleKey: own('sketch'),
      matches: state => state.viewer.mode === 'sketch' && state.activeSketch !== null,
      Component: SketchToolCard,
      frame: 'own',
    },
    {
      // M3-B6: Design opens with no sketch made by itself; the card says what to do then
      id: 'sketch.none',
      workspace: 'sketch',
      kind: 'sketch-none',
      order: 950,
      titleKey: 'ui2-shell.wo3285:properties' as MessageKey,
      matches: state => state.viewer.mode === 'sketch' && state.activeSketch === null && state.sketchBlockEditId === null,
      Component: NoSketchProperties,
    },
  ],
  tabLabels: [{ id: 'sketch.editing', workspace: 'sketch', order: 100, useLabel: useEditingLabel }],
  // Design redo step 3: with no part open, Design shows the Design home (it replaces M3-B6's prompt)
  viewOverlays: [{ id: 'design-home', workspace: 'sketch', order: 50, placement: 'view', Component: DesignHome }],
  stripItems: [{ id: 'sketch.strip', workspace: 'sketch', order: 100, Component: SketchStrip }],
  windows: [{ id: 'sketch.modes', Component: SketchModeSync }, { id: 'design-sketch-on-arm', Component: SketchOnArm }],
  commands: SKETCH_COMMANDS,
}
