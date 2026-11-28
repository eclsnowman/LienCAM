// M3 (A1): the right-click entries for beds, moving a setup between beds, and part links. Each
// entry runs one of the setup slice's bed and link actions (src/store/slices/setup.ts), so each
// is one undo step. An entry that does not fit the object (Remove bed on the only bed, Turn over
// about X on a link already turned about X) is left out, never shown as refused.
import { useCamStore } from '../../store'
import {
  addBed, duplicateBed, linkPartToSetup, moveSetupToBed, removeBed, setObjectHidden, turnPartLink, unlinkPart,
} from '../../store/slices/setup'
import { bedOfSetup, bedsOf, isObjectHidden, partLinksOf } from '../../lib/project/beds'
// M3 (C1): a new bed starts with its machine's kit on its table.
import { placeKitOnBed } from '../shop-library/kit'
import { bedMachineChoices, newBedOn } from './newBed'
import { enterTab } from '../shell/workspaces'
import { projectRow } from '../setup/projectRow'
import { newProject } from '../home/homeModel'
import { focusBed } from './bedMachineSync'
import { objectPick } from '../setup/objectPick'
import type { MessageKey } from '../../notices/types'
import type { PartTurn, ProjectObjectRef } from '../../types/beds'
import type { MachineConfig } from '../../types'
import type { MenuTarget, ObjectCommandContext, ObjectCommandSpec } from '../registry/types'

export const AREA = 'ui2-beds.m3a1'
const key = (k: string): MessageKey => `${AREA}:${k}`

type Of<K extends MenuTarget['kind']> = Extract<MenuTarget, { kind: K }>
const as = <K extends MenuTarget['kind']>(ctx: ObjectCommandContext, kind: K): Of<K> | null =>
  (ctx.target.kind === kind ? ctx.target as Of<K> : null)
const project = () => useCamStore.getState().project

/** The bed `step` places before (-1) or after (+1) the one a setup is on, if there is one. */
function neighbourBed(setupId: string, step: -1 | 1): string | null {
  const beds = bedsOf(project())
  const at = beds.findIndex(b => b.id === bedOfSetup(project(), setupId)?.id)
  return at < 0 ? null : beds[at + step]?.id ?? null
}

function linkTurn(ctx: ObjectCommandContext): PartTurn | null {
  const t = as(ctx, 'part-link')
  const setup = t ? project().setups.find(s => s.id === t.setupId) : undefined
  return setup && t ? partLinksOf(project(), setup).find(l => l.id === t.linkId)?.turn ?? null : null
}

const turnEntry = (turn: PartTurn, label: string, order: number): ObjectCommandSpec => ({
  id: `partLink.turn.${turn}`, labelKey: key(label), icon: turn === 'none' ? undefined : 'flip-side', appliesTo: ['part-link'], section: 'act', order,
  present: ctx => { const now = linkTurn(ctx); return now !== null && now !== turn },
  run: ctx => { const t = as(ctx, 'part-link'); if (t) turnPartLink(t.setupId, t.linkId, turn) },
})

/** Move a setup onto a new bed that runs on `machine`, with that machine's kit on its table. */
function moveSetupToNewBed(setupId: string, machine: MachineConfig): void {
  const bedId = addBed({ machine: { ...machine } })
  moveSetupToBed(setupId, bedId)
  void placeKitOnBed(bedId, machine)
}

const hidden = (ctx: ObjectCommandContext) => isObjectHidden(project(), ctx.target as ProjectObjectRef)

export const BED_COMMANDS: readonly ObjectCommandSpec[] = [
  // ---- the project and its beds
  // the project is the document tab: its right-click shows Project info and Close beside Rename and New bed
  {
    id: 'project.info', labelKey: key('projectInfo'), icon: 'setup-sheet', appliesTo: ['project'], section: 'act', order: 30,
    run: () => { enterTab('setup'); projectRow.select() },
  },
  {
    id: 'project.close', labelKey: 'ui2-settings-home.wo3304:closeProject' as MessageKey, icon: 'close', appliesTo: ['project'], section: 'remove', order: 10,
    run: () => { void newProject() },
  },
  // W1: a bed always has a machine, so New bed opens the machines to make it on
  {
    id: 'bed.add', labelKey: key('newBed'), icon: 'bed', appliesTo: ['project', 'bed'], section: 'more', order: 20,
    submenu: () => bedMachineChoices().map(m => ({ id: m.id, label: m.name, run: () => { void newBedOn(m) } })),
    run: () => { void newBedOn(project().machine) },
  },
  {
    id: 'bed.hide', labelKey: key('hideBed'), appliesTo: ['bed'], section: 'show', order: 10,
    present: ctx => !hidden(ctx), run: ctx => setObjectHidden(ctx.target as Of<'bed'>, true),
  },
  {
    id: 'bed.show', labelKey: key('showBed'), appliesTo: ['bed'], section: 'show', order: 10,
    present: hidden, run: ctx => setObjectHidden(ctx.target as Of<'bed'>, false),
  },
  {
    id: 'bed.remove', labelKey: key('removeBed'), appliesTo: ['bed'], section: 'remove', order: 10, danger: true,
    present: () => bedsOf(project()).length > 1, run: ctx => { const t = as(ctx, 'bed'); if (t) removeBed(t.bedId) },
  },

  // ---- a setup moves between beds
  {
    id: 'bed.rename', labelKey: 'ui2-context-menu.m3b3:rename' as MessageKey, appliesTo: ['bed'], section: 'act', order: 25,
    run: ctx => { const t = as(ctx, 'bed'); if (t) { focusBed(t.bedId); objectPick.pickBed(t.bedId) } },
  },
  {
    id: 'bed.duplicate', labelKey: key('duplicateBed'), appliesTo: ['bed'], section: 'more', order: 30,
    run: async ctx => { const t = as(ctx, 'bed'); if (t) { const id = await duplicateBed(t.bedId); if (id) focusBed(id) } },
  },
  {
    id: 'setupRow.moveToPreviousBed', labelKey: key('moveToPreviousBed'), appliesTo: ['setup'], section: 'more', order: 20,
    present: ctx => { const t = as(ctx, 'setup'); return t !== null && neighbourBed(t.setupId, -1) !== null },
    run: ctx => { const t = as(ctx, 'setup'); const to = t && neighbourBed(t.setupId, -1); if (t && to) moveSetupToBed(t.setupId, to) },
  },
  {
    id: 'setupRow.moveToNextBed', labelKey: key('moveToNextBed'), appliesTo: ['setup'], section: 'more', order: 21,
    present: ctx => { const t = as(ctx, 'setup'); return t !== null && neighbourBed(t.setupId, 1) !== null },
    run: ctx => { const t = as(ctx, 'setup'); const to = t && neighbourBed(t.setupId, 1); if (t && to) moveSetupToBed(t.setupId, to) },
  },
  {
    id: 'setupRow.moveToNewBed', labelKey: key('moveToNewBed'), appliesTo: ['setup'], section: 'more', order: 22,
    // W1: the new bed asks for its machine too
    submenu: ctx => bedMachineChoices().map(m => ({ id: m.id, label: m.name, run: () => { const t = as(ctx, 'setup'); if (t) moveSetupToNewBed(t.setupId, m) } })),
    run: ctx => { const t = as(ctx, 'setup'); if (t) moveSetupToNewBed(t.setupId, project().machine) },
  },

  // ---- a part linked into a setup
  turnEntry('x', 'turnOverX', 30),
  turnEntry('y', 'turnOverY', 31),
  turnEntry('none', 'asDesigned', 32),
  {
    id: 'partLink.hide', labelKey: key('hideLink'), appliesTo: ['part-link'], section: 'show', order: 10,
    present: ctx => !hidden(ctx), run: ctx => setObjectHidden(ctx.target as Of<'part-link'>, true),
  },
  {
    id: 'partLink.show', labelKey: key('showLink'), appliesTo: ['part-link'], section: 'show', order: 10,
    present: hidden, run: ctx => setObjectHidden(ctx.target as Of<'part-link'>, false),
  },
  {
    id: 'partLink.unlink', labelKey: key('removeFromSetup'), appliesTo: ['part-link'], section: 'remove', order: 20, danger: true,
    run: ctx => { const t = as(ctx, 'part-link'); if (t) unlinkPart(t.setupId, t.linkId) },
  },

  // ---- a part: link it into the active setup
  {
    id: 'part.addToActiveSetup', labelKey: key('addToActiveSetup'), appliesTo: ['part'], section: 'act', order: 30,
    present: ctx => {
      const t = as(ctx, 'part')
      const setup = project().setups.find(s => s.id === project().activeSetupId)
      return t !== null && setup !== undefined && !partLinksOf(project(), setup).some(l => l.partId === t.partId)
    },
    run: ctx => {
      const t = as(ctx, 'part')
      const id = project().activeSetupId
      if (t && id) linkPartToSetup(id, { partId: t.partId, partKind: t.partKind })
    },
  },
]
