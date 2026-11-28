// UI M3 lane C1: the right-click entries for a placed vise, clamp or fixture (lane B3's menus).
// "Save to Shop library" keeps the gear as a library entry, the same export a file gets; "Add to
// machine kit" also puts it in the kit of the bed's machine where it sits now, mated as it is, so
// the next new bed starts with it there. Clamps are not table gear and are not offered for the kit.
import { useCamStore } from '../../store'
import { textFor } from '../../i18n'
import { bedById, machineOfBed } from '../../lib/project/beds'
import type { MenuTarget, ObjectCommandContext, ObjectCommandSpec } from '../registry/types'
import { kitItemFromInstance, writeMachineKit } from './kit'
import { saveInstanceToShopLibrary } from './project'

const AREA = 'ui2-shop-library.m3c1'
const words = textFor(AREA)
const store = () => useCamStore.getState()
const say = (message: string) => store().addConsoleEvent({ severity: 'info', source: 'workholding', message })

type Gear = Extract<MenuTarget, { kind: 'table-item' | 'hold-down' }>
const gearOf = (ctx: ObjectCommandContext): Gear | null =>
  (ctx.target.kind === 'table-item' || ctx.target.kind === 'hold-down' ? ctx.target : null)
const instanceOf = (instanceId: string) => store().project.workholding?.instances.find(i => i.id === instanceId)
const kindOf = (instanceId: string) => {
  const instance = instanceOf(instanceId)
  return store().project.workholding?.definitions.find(d => d.id === instance?.definitionId)?.kind
}

/** Save the gear as a Shop library entry; the entry, or null when the gear is gone. */
async function saveGear(instanceId: string) {
  const out = await saveInstanceToShopLibrary(instanceId)
  if (!out) return null
  for (const notice of out.notices) say(notice)
  return out.item
}

export const SHOP_OBJECT_COMMANDS: readonly ObjectCommandSpec[] = [
  {
    id: 'gear.saveToShopLibrary', labelKey: `${AREA}:saveToShop`, icon: 'vise', appliesTo: ['table-item', 'hold-down'], section: 'more', order: 40,
    run: async ctx => {
      const gear = gearOf(ctx)
      const item = gear && await saveGear(gear.instanceId)
      if (item) say(words('saidSaved', { name: item.name }))
    },
  },
  {
    id: 'gear.addToMachineKit', labelKey: `${AREA}:addToKit`, icon: 'vise', appliesTo: ['table-item'], section: 'more', order: 41,
    present: ctx => { const gear = gearOf(ctx); return gear !== null && kindOf(gear.instanceId) !== 'clamp' },
    run: async ctx => {
      const gear = gearOf(ctx)
      if (gear?.kind !== 'table-item') return
      const item = await saveGear(gear.instanceId)
      const instance = instanceOf(gear.instanceId)
      if (!item || !instance) return
      const project = store().project
      const bed = bedById(project, gear.bedId)
      const machine = bed ? machineOfBed(project, bed) : project.machine
      writeMachineKit(machine, [...(machine.kit ?? []), kitItemFromInstance(item, instance)])
      say(words('saidKit', { name: item.name, machine: machine.name }))
    },
  },
]
