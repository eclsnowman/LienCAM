// M3 (B10): the right-click entries the plan still owed: Move on table gear, and Hide, Show and Show
// only this (plan-bed.png, plan-clamps.png). Hide and Show run the setup slice's setObjectHidden,
// the same flag as the eye on the object's row; Show only this is one undo step
// (setObjectsHidden). Beds, part links and parts already have their own Hide and Show (A1, B3), so
// they are not listed twice. An entry that does not fit the object is left out, never shown as
// refused.
import { useCamStore } from '../../store'
import { setObjectHidden, setObjectsHidden } from '../../store/slices/setup'
import { isObjectHidden } from '../../lib/project/beds'
import type { MessageKey } from '../../notices/types'
import type { ProjectObjectRef } from '../../types/beds'
import type { ObjectCommandContext, ObjectCommandSpec } from '../registry/types'
import { menuKey } from '../context-menu/targets'
import { selectTarget } from '../context-menu/selectTarget'
import { placement } from '../setup/placement'
import { SHOW_ONLY_KINDS, showOnlyChanges, showOnlySetupId } from './showOnly'

export const AREA = 'ui2-beds.m3b10'
const key = (k: string): MessageKey => `${AREA}:${k}`
const project = () => useCamStore.getState().project

/** The object a menu is on, as the tree's eye names it (a ribbon tool, the 3D view and a Design home card are not one). */
const refOf = (ctx: ObjectCommandContext): ProjectObjectRef | null =>
  (ctx.target.kind === 'ribbon-action' || ctx.target.kind === 'view' || ctx.target.kind === 'part-folder' || ctx.target.kind === 'parts-section' || ctx.target.kind === 'part-layer' || ctx.target.kind === 'part-loop' || ctx.target.kind === 'design-part' ? null : ctx.target)
const hidden = (ctx: ObjectCommandContext) => { const r = refOf(ctx); return r !== null && isObjectHidden(project(), r) }

/** Hide and Show for the drawn objects that had no entry yet. The work origin's row has the same eye,
 *  so its menu has the same Hide and Show (one menu family, spec 15). */
const HIDE_KINDS = ['table-item', 'hold-down', 'stock', 'setup', 'work-origin'] as const

export const VISIBILITY_COMMANDS: readonly ObjectCommandSpec[] = [
  {
    // the gear is picked and the view's move handle put on it; the drop snaps to its mate
    id: 'tableGear.move', labelKey: key('move'), icon: 'move', appliesTo: ['table-item'], section: 'act', order: 10.5,
    run: ctx => { if (ctx.target.kind === 'table-item') { selectTarget(ctx.target); placement.setMode('translate') } },
  },
  {
    id: 'object.hide', labelKey: menuKey('hide'), icon: 'eye', appliesTo: [...HIDE_KINDS], section: 'show', order: 10,
    present: ctx => refOf(ctx) !== null && !hidden(ctx),
    run: ctx => { const r = refOf(ctx); if (r) setObjectHidden(r, true) },
  },
  {
    id: 'object.show', labelKey: menuKey('show'), icon: 'eye', appliesTo: [...HIDE_KINDS], section: 'show', order: 10,
    present: hidden,
    run: ctx => { const r = refOf(ctx); if (r) setObjectHidden(r, false) },
  },
  {
    id: 'object.showOnlyThis', labelKey: key('showOnlyThis'), icon: 'eye-solo', appliesTo: [...SHOW_ONLY_KINDS], section: 'show', order: 11,
    present: ctx => {
      const r = refOf(ctx)
      if (r === null) return false
      // a part hidden in the Parts list stays hidden in every setup (its own eye shows it)
      if (r.kind === 'part' && project().geometry.find(g => g.id === r.partId)?.hidden === true) return false
      return showOnlyChanges(project(), r) !== null
    },
    run: ctx => {
      const r = refOf(ctx)
      const changes = r === null ? null : showOnlyChanges(project(), r)
      if (r === null || changes === null) return
      // the view draws the active setup, so the object's setup becomes the active one
      const setupId = showOnlySetupId(project(), r)
      if (setupId !== null && setupId !== project().activeSetupId) useCamStore.getState().setActiveSetup(setupId)
      setObjectsHidden(changes)
    },
  },
]
