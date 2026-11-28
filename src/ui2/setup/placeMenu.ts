// Round-4 walk: a part's right-click menu in Setup holds the same Place tools as the ribbon's Place
// group and the view toolbar (Move, Rotate, Drop to floor, Lay on face, Settle), for 2D and 3D parts
// alike (a part is a part). Each entry selects the part, then runs the ribbon command itself.
import { useCamStore } from '../../store'
import { partGeometry } from '../context-menu/targets'
import { SETUP_COMMANDS } from './commands'
import type { ObjectCommandContext, ObjectCommandSpec } from '../registry/types'
import type { CommandId } from '../../commands/types'

const store = () => useCamStore.getState()

/** The placeable part a row stands for (a workholding shape is placed by its own tools). */
function partOf(ctx: ObjectCommandContext) {
  const g = partGeometry(store().project, ctx.target)
  return g !== undefined && g.workholding !== true ? g : undefined
}

function placeEntry(commandId: CommandId, order: number): ObjectCommandSpec {
  const command = SETUP_COMMANDS.find(c => c.id === commandId)
  if (command === undefined) throw new Error(`placeMenu: no Setup command ${commandId}`)
  return {
    id: `part.${commandId}`, labelKey: command.labelKey, icon: command.icon, appliesTo: ['part', 'part-link'], workspace: 'setup', section: 'act', order,
    shortcutOf: commandId,
    present: ctx => partOf(ctx) !== undefined,
    run: ctx => {
      const g = partOf(ctx)
      if (g === undefined) return
      if (ctx.target.kind === 'part-link' && store().project.activeSetupId !== ctx.target.setupId) store().setActiveSetup(ctx.target.setupId)
      store().setSelectedGeometry(g.id)
      void command.run(ctx)
    },
  }
}

export const PLACE_OBJECT_COMMANDS: readonly ObjectCommandSpec[] = [
  placeEntry('setup.place.move', 25),
  placeEntry('setup.place.rotate', 26),
  placeEntry('setup.place.dropToFloor', 27),
  placeEntry('setup.place.layOnFace', 28),
  placeEntry('setup.place.settle', 29),
]
