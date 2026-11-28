// W1 (workflow plan, decision 1): either order. Parts first: right-click a part (or several picked
// with Ctrl/Shift-click) > New setup from these. Setup first: right-click a setup > Add part, which
// lists the parts it does not hold yet and a file import.
import { useCamStore } from '../../store'
import { partLinksOf } from '../../lib/project/beds'
import { partsOf } from '../../lib/project/parts'
import { textFor } from '../../i18n'
import type { MessageKey } from '../../notices/types'
import type { MenuTarget, ObjectCommandContext, ObjectCommandSpec, ObjectSubmenuEntry } from '../registry/types'
import { pickAndImport } from './importFile'
import { W1_AREA, addPartsToSetup, newSetupAroundParts, partPicks, partsForNewSetup } from './setupWorkflow'

const key = (k: string): MessageKey => `${W1_AREA}:${k}`

type Of<K extends MenuTarget['kind']> = Extract<MenuTarget, { kind: K }>
const as = <K extends MenuTarget['kind']>(ctx: ObjectCommandContext, kind: K): Of<K> | null =>
  (ctx.target.kind === kind ? ctx.target as Of<K> : null)

/** Whether the right-clicked part is one of two or more picked parts. */
function inPicks(ctx: ObjectCommandContext): boolean {
  const t = as(ctx, 'part')
  const picked = partPicks.get()
  return t !== null && picked.length > 1 && picked.includes(t.partId)
}

/** Add part's entries for a setup: a file import, then each part the setup does not hold yet. */
export function addPartEntries(setupId: string): ObjectSubmenuEntry[] {
  const project = useCamStore.getState().project
  const setup = project.setups.find(s => s.id === setupId)
  if (!setup) return []
  const linked = new Set(partLinksOf(project, setup).map(l => l.partId))
  const fromFile: ObjectSubmenuEntry = {
    id: 'file', label: textFor(W1_AREA)('addPartFromFile'),
    run: () => { useCamStore.getState().setActiveSetup(setupId); pickAndImport('part') },
  }
  const parts = partsOf(project).filter(p => p.source !== 'sketch-layer' && !linked.has(p.id)).map(p => ({
    id: p.id, label: p.name, run: () => { addPartsToSetup(setupId, [{ partId: p.id, partKind: p.linkKind }]) },
  }))
  return [fromFile, ...parts]
}

export const WORKFLOW_OBJECT_COMMANDS: readonly ObjectCommandSpec[] = [
  {
    id: 'part.newSetupFromThis', labelKey: key('newSetupFromPart'), icon: 'setup-new', appliesTo: ['part'], section: 'act', order: 34,
    present: ctx => !inPicks(ctx),
    run: ctx => { const t = as(ctx, 'part'); if (t) newSetupAroundParts([{ partId: t.partId, partKind: t.partKind }]) },
  },
  {
    id: 'part.newSetupFromThese', labelKey: key('newSetupFromPicked'), icon: 'setup-new', appliesTo: ['part'], section: 'act', order: 34,
    present: inPicks,
    run: ctx => { const t = as(ctx, 'part'); if (t) newSetupAroundParts(partsForNewSetup({ partId: t.partId, partKind: t.partKind })) },
  },
  {
    id: 'setupRow.addPart', labelKey: key('addPart'), icon: 'link-part', appliesTo: ['setup'], section: 'act', order: 15,
    submenu: ctx => { const t = as(ctx, 'setup'); return t ? addPartEntries(t.setupId) : [] },
    run: () => {},
  },
]
