// WO-3294: everything the Setup lane adds to the New UI, as the one registration the shell
// collects (WO-3306 seam): the Setup ribbon groups, the Browser frame and its Setup sections, the
// commands other lanes call (`setup.import`, `setup.enterNest`). Cards for Properties follow in
// ./cards. With the New UI switch off nothing here runs.
import { SetupRefit } from './SetupRefit'
import { StarterVisePicker } from '../workholding/StarterVisePicker'
import { FOLDER_OBJECT_COMMANDS } from './folderCommands'
import { LAYER_OBJECT_COMMANDS } from './layerCommands'
import { PLACE_OBJECT_COMMANDS } from './placeMenu'
import { followStockSelection } from './stockHighlight'
import type { CommandSpec } from '../../commands/types'
import { BrowserFrame, BrowserHeaderTools } from '../browser/BrowserFrame'
import { SETUP_COMMANDS, b8Key, setupKey, workholdingHint } from './commands'
import { propertiesCards } from './cards'
import { importWindows } from './imports'
import { setupWindows } from './SetupDialog'
import { SetupStrip } from './SetupStrip'
import { NestHost } from './NestHost'
import { MoveValueBox } from './MoveValueBox'
import { nestBus } from './nestBus'
import { SetupsSection } from './sections'
import type { MessageKey } from '../../notices/types'
import type { RibbonActionSpec, RibbonGroupRegistration, WorkspaceRegistration, Workspace } from '../registry'
// W1: New setup from these, Add part
import { WORKFLOW_OBJECT_COMMANDS } from './workflowCommands'

// the CAM tabs whose Browser and strip carry Setup's rows; Sketch draws only its own sketch tree (M1 Sketch picture)
// and Toolpath only its Operations tree (M1 Toolpath picture); Simulate (Toolpath's Play mode) shows the Operations
// tree with times (M1 Simulate picture), so the Setup tree is the Setup tab's alone (M3)
const CAM_TABS: readonly Workspace[] = ['setup']

const command = (id: string): CommandSpec => {
  const c = SETUP_COMMANDS.find(x => x.id === id)
  if (c === undefined) throw new Error(`Setup ribbon names unknown command ${id}`)
  return c
}

/** M3 B8: the Setup ribbon as plan-bed.png draws it. Each entry is a command id and its form: big
 *  (icon over the label), small (three stacked), or menu (an item of the caption's ▾ menu).
 *  11-02: placing parts is everyday work, so the Place tools have their own full-size group and
 *  Import part is a full-size button (STEP and DXF stay in Stock's ▾). */
const GROUPS: Readonly<Record<string, readonly (readonly [string, RibbonActionSpec['form']])[]>> = {
  bed: [['setup.newBed', 'big'], ['setup.machineKit', 'small'], ['setup.tableGrid', 'small'], ['setup.enterNest', 'small']],
  setup: [['setup.newSetup', 'big'], ['setup.workOrigin', 'big'], ['setup.flipSide', 'big']],
  place: [['setup.place.move', 'big'], ['setup.place.rotate', 'big'], ['setup.place.dropToFloor', 'big'], ['setup.place.layOnFace', 'big'], ['setup.place.settle', 'big']],
  stock: [['setup.stock', 'big'], ['setup.linkPart', 'big'], ['setup.import', 'big'],
    ['setup.stock.fromPart', 'menu'], ['setup.importSolid', 'menu'], ['setup.importFlat', 'menu']],
  workholding: [['setup.workholding.vise', 'big'], ['setup.workholding.clamp', 'big'], ['setup.workholding.fixture', 'big'],
    ['setup.workholding.seat', 'small'], ['setup.workholding.placeAnother', 'small'], ['setup.workholding.mark', 'small'], ['setup.workholding.starters', 'menu']],
}

/** Nest mode's own groups keep their WO-3294 look. */
const NEST_FORM: Readonly<Record<string, RibbonActionSpec['form']>> = {
  'setup.nest.pickParts': 'big', 'setup.nest.addPart': 'big', 'setup.nest.calculate': 'big', 'setup.nest.accept': 'big',
}

/** A band button whose command label only reads right inside its ▾ menu ("Part" under Import). */
const BAND_LABEL: Readonly<Record<string, MessageKey>> = { 'setup.import': 'ui2-setup-tree.m3b1:importPart' as MessageKey }

const toAction = (c: CommandSpec, form: RibbonActionSpec['form']): RibbonActionSpec => {
  const hint = workholdingHint(c.id)
  const labelKey = form === 'menu' ? c.labelKey : BAND_LABEL[c.id] ?? c.labelKey
  return { id: c.id.replace('setup.', ''), labelKey, commandId: c.id, form, ...(hint ? { hint } : {}) }
}
const actions = (group: string): RibbonActionSpec[] => (GROUPS[group] ?? []).map(([id, form]) => toAction(command(id), form))
const nestActions = (group: string): RibbonActionSpec[] => SETUP_COMMANDS.filter(c => c.group === group).map(c => toAction(c, NEST_FORM[c.id]))

const RIBBON: readonly RibbonGroupRegistration[] = [
  { id: 'setup-bed', workspace: 'setup', order: 50, captionKey: b8Key('groupBed'), actions: actions('bed') },
  { id: 'setup-setup', workspace: 'setup', order: 100, captionKey: setupKey('groupSetup'), replaces: 'setup', actions: actions('setup') },
  { id: 'setup-place', workspace: 'setup', order: 150, captionKey: setupKey('groupPlace'), actions: actions('place') },
  { id: 'setup-stock', workspace: 'setup', order: 200, captionKey: setupKey('groupStock'), actions: actions('stock') },
  { id: 'setup-workholding', workspace: 'setup', order: 300, captionKey: setupKey('groupWorkholding'), actions: actions('workholding') },
  { id: 'setup-nest-parts', workspace: 'setup', order: 100, mode: 'nest', captionKey: setupKey('groupNestParts'), actions: nestActions('nest-parts') },
  { id: 'setup-nest-run', workspace: 'setup', order: 200, mode: 'nest', captionKey: setupKey('groupNestRun'), actions: nestActions('nest-run') },
]

// a selected stock lights its parts in the view
followStockSelection()

export const registration: WorkspaceRegistration = {
  owner: 'setup',
  commands: SETUP_COMMANDS,
  ribbonGroups: RIBBON,
  browserSections: [
    // the card header: "Project" on the Setup tab (plan page: it holds the beds), "Browser" on the other CAM tabs
    { id: 'browser-header-setup', workspace: 'setup', order: 0, titleKey: setupKey('cardProject'), Component: BrowserHeaderTools, placement: 'header' },
    { id: 'browser-header', workspace: CAM_TABS.filter(w => w !== 'setup'), order: 1, titleKey: setupKey('browserTitle'), Component: BrowserHeaderTools, placement: 'header' },
    { id: 'browser-frame', workspace: CAM_TABS, order: 0, titleKey: setupKey('browserSearchLabel'), Component: BrowserFrame },
    { id: 'setup-setups', workspace: CAM_TABS, order: 100, titleKey: setupKey('sectionSetups'), Component: SetupsSection },
  ],
  propertiesCards,
  objectCommands: [...FOLDER_OBJECT_COMMANDS, ...LAYER_OBJECT_COMMANDS, ...PLACE_OBJECT_COMMANDS, ...WORKFLOW_OBJECT_COMMANDS],
  stripItems: [{ id: 'setup-chips', workspace: CAM_TABS, order: 100, Component: SetupStrip }],
  modes: [{ id: 'nest', workspace: 'setup', labelKey: setupKey('modeNest'), exitLabelKey: setupKey('modeNestExit'), onExit: () => nestBus.get()?.handleDismiss() }],
  windows: [...setupWindows, ...importWindows, { id: 'setup-nest', Component: NestHost, replaces: 'nest' }, { id: 'setup-move-box', Component: MoveValueBox }, { id: 'setup-refit', Component: SetupRefit }, { id: 'starter-vises', Component: StarterVisePicker }],
}
