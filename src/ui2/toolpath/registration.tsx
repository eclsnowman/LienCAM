// WO-3296: the Toolpath workspace's part of the New UI: the operation type grid (2D with Stop and Macro, 3D) and the Generate
// group in the ribbon, the Operations section of the Browser, and the Show card rows
// with the move colour key, and the operation strip. The shell collects `registration`; with it unregistered the shell
// keeps today's hosted panels.
import type { MessageKey } from '../../notices/types'
import { generateAll, generateSelected, openFeeds } from './actions'
import { TOOLPATH_COMMANDS } from './commands'
import { CREATE_TYPES, createCommandId } from '../operation-card/commands'
import { GRID_2D, GRID_3D, type GridType } from './opTypes'
import { opTipKey } from '../../help/opTips'
import { OperationsHeader } from './OperationsHeader'
import { OperationsSection } from './OperationsSection'
import { OpStrip } from './OpStrip'
import { TOOLPATH_STRIP } from './stripChoice'
import { SetupCard } from '../setup/cards'
import { setupCardMatches } from './setupCardMatch'
import { propertiesCards as setupCards } from '../setup/cards'
import type { RibbonActionSpec, WorkspaceRegistration } from '../registry/types'
import { TOOLPATH_SHOW_ROWS } from './showRows'
import { CornerGapOverlay } from './cornerGap'
import { ToolpathDepthArrow } from './DepthArrow'
import './toolpath.css'

const k = (name: string): MessageKey => `ui2-toolpath-post.wo3296:${name}`

// M3 B7: Play mode (the simulate workspace, inside the Toolpath tab) keeps the Operations tree
const PLAY_TOO = ['toolpath', 'simulate'] as const

// Review C-05: every type button opens the Operation card on its own type; Pattern too (the old
// New Operation window has no Pattern, so its button opened that window on Contour).
const typeActions = (types: readonly GridType[]): RibbonActionSpec[] => types.filter(g => CREATE_TYPES.includes(g.type)).map(g => ({
  id: `new-${g.type}`,
  labelKey: g.labelKey,
  ...(g.shortLabelKey ? { shortLabelKey: g.shortLabelKey } : {}),
  icon: g.icon,
  form: g.form,
  // M3 B11: the press opens the Operation card on its own type (`operation.create.<type>`)
  commandId: createCommandId(g.type),
  // P11-11: the hover tip is two plain sentences, what the type does and when to use it (a 3D
  // type's "needs a 3D part" stays its reason while the setup has no 3D body)
  hint: (): MessageKey => opTipKey(g.type),
}))

export const registration: WorkspaceRegistration = {
  owner: 'toolpath',
  // M3 B7: a selected setup gets a kit card, as the operation does (after the operation cards)
  propertiesCards: [
    // Owner 2026-11-10: folders describe their contents, even with an operation left active.
    ...setupCards.filter(c => c.id === 'setup-summary').map(c => ({ ...c, id: 'toolpath-folder-summary', kind: 'folder-summary', workspace: 'toolpath' as const, order: 1.5,
      matches: (s: Parameters<typeof c.matches>[0]) => s.viewer.selectedFolderId !== null && c.matches(s) })),
    // Fill empty selections with the existing Setup sections; established Toolpath cards win.
    ...setupCards.filter(c => ['setup-selection', 'setup-part', 'setup-model-part', 'setup-part-link', 'setup-layer', 'setup-nest-summary', 'setup-table-gear', 'setup-hold-down', 'setup-summary'].includes(c.id))
      .map(c => ({ ...c, id: `toolpath-${c.id}`, workspace: 'toolpath' as const, order: 90 + c.order })),
    // M3 B8 (new-user audit 4): the same Setup card as the Setup tab, one card in both
    { id: 'toolpath-setup', workspace: 'toolpath', kind: 'setup', order: 30, frame: 'own', matches: setupCardMatches, Component: SetupCard },
    // M3 B7 round 4: a stock picked in Toolpath (Auto Stock, Fixed Stock) shows the Setup
    // workspace's kit stock card, not the old Properties form
    ...setupCards.filter(c => c.id === 'setup-stock').map(c => ({ ...c, id: 'toolpath-stock', workspace: 'toolpath' as const, order: 20 })),
  ],
  // the M1 Toolpath ribbon: the 2D types (Operator stop and Run macro with them), the 3D types,
  // then Generate; big buttons for the common types, three stacked rows for the rest
  ribbonGroups: [
    {
      // takes over the shell's own New operation group
      id: 'toolpath-2d', replaces: 'toolpath', workspace: 'toolpath', order: 20, captionKey: k('groupGrid2d'),
      actions: [
        ...typeActions(GRID_2D),
        // review C-06: Slot (centerline), the old window's Engrave shortcut, in the 2D group's menu
        { id: 'new-slot', labelKey: 'slot-centerline.wo3250:card' as MessageKey, icon: 'slot-op', form: 'menu', commandId: 'operation.create.slot' },
        // W2d (WO-3386): Operator stop and Run macro are the 2D group's less used entries, in its
        // caption menu only (and the command search), not buttons on the band
        { id: 'operator-stop', labelKey: k('ribbonStop'), icon: 'op-stop', form: 'menu', commandId: 'toolpath.operatorStop' },
        { id: 'run-macro', labelKey: k('ribbonMacro'), icon: 'macro', form: 'menu', commandId: 'toolpath.runMacro' },
      ],
    },
    { id: 'toolpath-3d', workspace: 'toolpath', order: 30, captionKey: k('groupGrid3d'), actions: typeActions(GRID_3D) },
    {
      id: 'toolpath-generate', workspace: 'toolpath', order: 50, captionKey: k('groupGenerate'),
      actions: [
        { id: 'generate', labelKey: k('actGenerate'), icon: 'generate', form: 'big', commandId: 'toolpath.generate', run: generateSelected },
        { id: 'generate-all', labelKey: k('actGenerateAll'), icon: 'generate-all', form: 'big', commandId: 'toolpath.generateAll', run: generateAll },
        { id: 'feeds', labelKey: k('actFeeds'), shortLabelKey: k('actFeedsShort'), icon: 'feeds', form: 'big', commandId: 'tools.open', run: openFeeds },
      ],
    },
    // M3 B7: Simulate is Toolpath's Play mode, entered from the strip's Play (OpStrip). M3 B12: the
    // way back is the Toolpaths | Simulate switch first in both ribbons (src/ui2/simulate), so the
    // Play ribbon's own Back to Toolpath group is gone
  ],
  browserSections: [
    // the card header (lowest order wins over the shared "Browser" header): "Operations", Search, New operation
    { id: 'toolpath-browser-header', workspace: PLAY_TOO, order: 0, titleKey: k('operations'), Component: OperationsHeader, placement: 'header' },
    { id: 'toolpath-operations', workspace: PLAY_TOO, order: 10, titleKey: k('operations'), Component: OperationsSection },
  ],
  showRows: TOOLPATH_SHOW_ROWS,
  // WO-3378: the smallest inside corner and narrowest gap of what is picked, and the tools that fit
  viewOverlays: [
    { id: 'toolpath-corner-gap', workspace: 'toolpath', order: 120, placement: 'view', Component: CornerGapOverlay },
    // G1: the shown operation's Target end as an arrow on the part, dragged or typed (DepthArrow.tsx)
    { id: 'toolpath-depth-arrow', workspace: 'toolpath', order: 130, placement: 'view', Component: ToolpathDepthArrow },
  ],
  // M3 B7: option A (the job timeline) or option B (no strip in Toolpath), one switch (./stripChoice)
  stripItems: TOOLPATH_STRIP === 'timeline' ? [{ id: 'toolpath-opstrip', workspace: 'toolpath', order: 10, Component: OpStrip }] : [],
  commands: TOOLPATH_COMMANDS,
}
