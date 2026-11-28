// WO-3295: the commands the Operation card declares. `operation.create` opens the card on a new
// operation (the Toolpath ribbon's type grid, WO-3296, passes the type; without one the card opens
// on the type the New Operation dialog opens on), and `operation.create.<type>` opens it on one
// type, for every type the schema list holds that the card can create. A command id is camel case
// (the W1-E registry's rule), so the type is written that way in it: `operation.create.contour2d`.
import type { Availability, CommandContext, CommandSpec } from '../../commands/types'
import { READY } from '../../commands/types'
import type { MessageKey } from '../../notices'
import { useCamStore } from '../../store'
import { allSchemas } from '../../lib/opschema/schemas'
import { CARD_2D_TYPES, isMachineActionKind, MACHINE_ACTION_KINDS } from '../../store/slices/toolpaths'
import { requestOperationCreate, requestSlotCreate } from './createTarget'
import { textFor } from '../../i18n'
import { iconOf } from './icons'
import { setupHasBody } from './target'
import { opTipKey } from '../../help/opTips'

const AREA = 'ui2-operation-card.wo3295'

/** What a caller may add when it runs `operation.create`. */
export interface OperationCreateContext extends CommandContext {
  readonly opType?: string
}

/** The type the New Operation dialog opens on. */
export const DEFAULT_CREATE_TYPE = 'contour_2d'

/** Every type the card creates: the 2D types, every other schema the list holds (Pattern on its
 *  schema's preset, depth, anchor and clip - review C-05; the 3D types, WO-3307), and the machine
 *  actions. */
export const CREATE_TYPES: readonly string[] = [
  ...CARD_2D_TYPES,
  ...[...allSchemas().keys()].filter(t => !(CARD_2D_TYPES as readonly string[]).includes(t) && !isMachineActionKind(t)),
  ...MACHINE_ACTION_KINDS,
]

/** The type's name: the 3D types' words are WO-3307's. */
const typeLabelKey = (opType: string) =>
  (/_3d$/.test(opType) ? `ui2-operation-card-3d.wo3307:type.${opType}` : `${AREA}:type.${opType}`) as MessageKey

function needsSetup(): Availability {
  const project = useCamStore.getState().project
  return project.setups.length > 0 ? READY : { ready: false, reason: `${AREA}:card.needsSetup` as MessageKey }
}

/** Review C-11: a 3D type is unavailable while the active setup has no part with a 3D body (DXF or
 *  SVG drawings only); the reason is its "needs a 3D part" line. */
function needsBody(opType: string): Availability {
  const setup = needsSetup()
  if (!setup.ready) return setup
  const project = useCamStore.getState().project
  const setupId = project.activeSetupId ?? project.setups[0]?.id
  return setupId && setupHasBody(project, setupId) ? READY : { ready: false, reason: `${AREA}:flat.needsBody.${opType}` as MessageKey }
}

/** The command that opens the card on this type: `operation.create.threadMill` for thread_mill. */
export const createCommandId = (opType: string): `operation.create.${string}` =>
  `operation.create.${opType.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase())}`

/** P11-11: an operation type's help line is its two-sentence tip (what it does, when to use it);
 *  a 3D type's "needs a 3D part" stays its reason while the setup has no 3D body. A machine action
 *  keeps no tip here. */
const helpKeyOf = (opType: string): MessageKey | undefined =>
  (isMachineActionKind(opType) ? undefined : opTipKey(opType))

const createCommand = (opType: string): CommandSpec => ({
  id: createCommandId(opType),
  labelKey: typeLabelKey(opType),
  ...(helpKeyOf(opType) ? { helpKey: helpKeyOf(opType) } : {}),
  icon: iconOf(opType),
  place: 'toolpath',
  group: 'create',
  kind: 'momentary',
  availability: /_3d$/.test(opType) ? () => needsBody(opType) : needsSetup,
  run: () => requestOperationCreate(opType),
})

export const OPERATION_CREATE: CommandSpec<OperationCreateContext> = {
  id: 'operation.create',
  labelKey: `${AREA}:card.newOperation` as MessageKey,
  icon: 'op-new',
  place: 'toolpath',
  group: 'create',
  kind: 'momentary',
  availability: needsSetup,
  run: ctx => requestOperationCreate(ctx.opType && CREATE_TYPES.includes(ctx.opType) ? ctx.opType : DEFAULT_CREATE_TYPE),
}

/** Review C-06: Slot (centerline), the New Operation window's shortcut (WO-3250), on the card: an
 *  Engrave set to Trace on the line. */
export const OPERATION_CREATE_SLOT: CommandSpec = {
  id: 'operation.create.slot',
  labelKey: 'slot-centerline.wo3250:card' as MessageKey,
  helpKey: 'slot-centerline.wo3250:cardTooltip' as MessageKey,
  icon: 'slot-op',
  place: 'toolpath',
  group: 'create',
  kind: 'momentary',
  availability: needsSetup,
  run: () => requestSlotCreate(textFor('slot-centerline.wo3250')('defaultName')),
}

export const OPERATION_CARD_COMMANDS: readonly CommandSpec[] = [
  OPERATION_CREATE as CommandSpec,
  ...CREATE_TYPES.map(createCommand),
  OPERATION_CREATE_SLOT,
]
