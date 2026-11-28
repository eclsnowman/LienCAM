// M3 (A2): the right-click entries for gear on the table and hold-downs in a setup
// (plan-bed.png, plan-clamps.png). Each runs one of the workholding slice's actions
// (src/store/slices/workholding.ts), so each is one undo step. An entry that does not fit the
// object (Unlock on gear that is not mated, Pattern around stock on a clamp pinned to a part edge)
// is left out, never shown as refused. Close jaws on stock is B3's entry (context-menu/closeJaws.ts).
import { useCamStore } from '../../store'
import {
  clampOnEdge, clampOnStockEdge, mateGearToNearestHole, moveClampToNextEdge,
  patternClampAroundStock, setGearMateLocked, setGearOffInSetup, slideClampAlongEdge, turnClampOnEdge, turnGear,
} from '../../store/slices/workholding'
import { gearStateIn } from '../../lib/project/beds'
import { turnOf } from '../../lib/workholding/gearFacts'
import type { MessageKey } from '../../notices/types'
import type { MenuTarget, ObjectCommandContext, ObjectCommandSpec } from '../registry/types'

export const AREA = 'ui2-workholding.m3a2'
const key = (k: string): MessageKey => `${AREA}:${k}`

type Of<K extends MenuTarget['kind']> = Extract<MenuTarget, { kind: K }>
const as = <K extends MenuTarget['kind']>(ctx: ObjectCommandContext, kind: K): Of<K> | null =>
  (ctx.target.kind === kind ? ctx.target as Of<K> : null)
const project = () => useCamStore.getState().project
const instanceOf = (id: string) => project().workholding?.instances.find(i => i.id === id)

/** Table gear under the menu: the instance, the setup it is seen in (the row's, else the active
 *  one) and the bed it sits on. */
function tableItem(ctx: ObjectCommandContext) {
  const t = as(ctx, 'table-item')
  const instance = t ? instanceOf(t.instanceId) : undefined
  return t && instance ? { instance, setupId: t.setupId ?? project().activeSetupId, rowSetupId: t.setupId, bedId: t.bedId } : null
}

/** The setup a table-item row is listed under, and whether the gear is off there. */
function offInRow(ctx: ObjectCommandContext): boolean | null {
  const t = tableItem(ctx)
  const setup = t?.rowSetupId ? project().setups.find(s => s.id === t.rowSetupId) : undefined
  return t && setup ? gearStateIn(setup, t.instance).off : null
}

const holdDown = (ctx: ObjectCommandContext) => as(ctx, 'hold-down')?.instanceId ?? null
const pinned = (ctx: ObjectCommandContext) => { const id = holdDown(ctx); return id !== null && clampOnEdge(id) }

export const WORKHOLDING_COMMANDS: readonly ObjectCommandSpec[] = [
  // ---- gear on the table
  {
    id: 'tableGear.mateToTable', labelKey: key('mateToTable'), icon: 'vise', appliesTo: ['table-item'], section: 'act', order: 10,
    present: ctx => tableItem(ctx) !== null,
    run: ctx => { const t = tableItem(ctx); if (t) mateGearToNearestHole(t.instance.id, t.setupId, t.bedId) },
  },
  {
    id: 'tableGear.turn90', labelKey: key('turn90'), icon: 'rotate', appliesTo: ['table-item'], section: 'act', order: 11,
    present: ctx => tableItem(ctx) !== null,
    run: ctx => { const t = tableItem(ctx); if (t) turnGear(t.instance.id, (turnOf(t.instance) + 90) % 360, t.setupId, t.bedId) },
  },
  {
    id: 'tableGear.lock', labelKey: key('lock'), icon: 'c-fix', appliesTo: ['table-item'], section: 'act', order: 12,
    present: ctx => tableItem(ctx)?.instance.tableMate?.locked === false,
    run: ctx => { const t = tableItem(ctx); if (t) setGearMateLocked(t.instance.id, true) },
  },
  {
    id: 'tableGear.unlock', labelKey: key('unlock'), icon: 'c-fix', appliesTo: ['table-item'], section: 'act', order: 12,
    present: ctx => tableItem(ctx)?.instance.tableMate?.locked === true,
    run: ctx => { const t = tableItem(ctx); if (t) setGearMateLocked(t.instance.id, false) },
  },
  {
    id: 'tableGear.offInSetup', labelKey: key('offInSetup'), appliesTo: ['table-item'], section: 'show', order: 20,
    present: ctx => offInRow(ctx) === false,
    run: ctx => { const t = tableItem(ctx); if (t?.rowSetupId) setGearOffInSetup(t.rowSetupId, t.instance.id, true) },
  },
  {
    id: 'tableGear.onInSetup', labelKey: key('onInSetup'), appliesTo: ['table-item'], section: 'show', order: 20,
    present: ctx => offInRow(ctx) === true,
    run: ctx => { const t = tableItem(ctx); if (t?.rowSetupId) setGearOffInSetup(t.rowSetupId, t.instance.id, false) },
  },

  // ---- hold-downs pinned to an edge
  {
    id: 'holdDown.slideAlongEdge', labelKey: key('slideAlongEdge'), icon: 'move', appliesTo: ['hold-down'], section: 'act', order: 10,
    present: pinned, run: ctx => { const id = holdDown(ctx); if (id) slideClampAlongEdge(id) },
  },
  {
    id: 'holdDown.turn90', labelKey: key('turn'), icon: 'rotate', appliesTo: ['hold-down'], section: 'act', order: 11,
    present: pinned, run: ctx => { const id = holdDown(ctx); if (id) turnClampOnEdge(id, 90) },
  },
  {
    id: 'holdDown.moveToAnotherEdge', labelKey: key('moveToAnotherEdge'), icon: 'clamps', appliesTo: ['hold-down'], section: 'act', order: 12,
    present: pinned, run: ctx => { const id = holdDown(ctx); if (id) moveClampToNextEdge(id) },
  },
  {
    id: 'holdDown.patternAroundStock', labelKey: key('patternAroundStock'), icon: 'pattern', appliesTo: ['hold-down'], section: 'more', order: 20,
    present: ctx => { const id = holdDown(ctx); return id !== null && clampOnStockEdge(id) },
    run: ctx => { const id = holdDown(ctx); if (id) patternClampAroundStock(id) },
  },
]
