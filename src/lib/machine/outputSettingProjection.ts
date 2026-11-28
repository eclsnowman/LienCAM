// UCCNC's relay table is a view of the output list, never another stored value.
import type { ControllerDefinition, ControllerSetting, ControllerSettingValue, MachineOutputDefinition } from '../../types'

const relayWords = ['M3', 'M4', 'M7', 'M8'] as const
const isRelay = (output: MachineOutputDefinition, word: string) => output.onCode === word
  && ((word === 'M7' || word === 'M8') ? output.sharedSwitch === 'coolant relays' : output.besideWord === true)

export function outputSettingValues(definition: ControllerDefinition): ControllerSetting[] {
  const outputs = definition.outputs ?? []
  const values: ControllerSetting[] = []
  const add = (key: string, value: ControllerSettingValue) => values.push({ controller: 'uccnc', key, value })
  const relays = outputs.filter(o => isRelay(o, 'M7') || isRelay(o, 'M8'))
  if (relays.length) {
    const key = 'Spindlesetupsettings.Floodmistrelaysenabled'
    const stated = definition.settings?.some(s => s.controller === 'uccnc' && s.key.toLowerCase() === key.toLowerCase())
      || definition.stated?.some(s => s.controller === 'uccnc' && s.key.toLowerCase() === key.toLowerCase())
    const enabled = relays.some(o => o.disabled !== true)
    if (stated || !enabled) add(key, { kind: 'boolean', value: enabled })
  }
  for (const word of relayWords) {
    const output = outputs.find(o => isRelay(o, word))
      ?? (outputs.some(o => o.sharedSwitch !== undefined || o.besideWord !== undefined) ? undefined : outputs.find(o => o.onCode === word))
    if (!output) continue
    const stem = `Spindlesetupsettings.${word}relay`
    add(`${stem}port`, { kind: 'number', value: output.pin.port })
    add(`${stem}pin`, { kind: 'number', value: output.pin.pin })
    if (output.pin.negate !== null) add(`${stem}pinnegate`, { kind: 'boolean', value: output.pin.negate })
    add(`Spindlesetupsettings.${word}ondelay`, { kind: 'number', value: output.onDelayMs ?? 0 })
  }
  return values
}

/** The native coolant group has one editable controller stop delay. */
function coolantOffDelay(definition: ControllerDefinition): number | null {
  const value = definition.settings?.find(s => s.controller === 'uccnc'
    && s.key.toLowerCase() === 'spindlesetupsettings.m9delay')?.value
  return value?.kind === 'number' && Number.isFinite(value.value) ? value.value : null
}

type ProjectionCache = {
  fields: [string, unknown][]
  outputs: string | undefined
  settingsLength: number
  statedLength: number
  rows: { row: ControllerSetting; kind: ControllerSettingValue['kind']; value: unknown }[]
  result: ControllerDefinition
}
const projections = new WeakMap<ControllerDefinition, ProjectionCache>()

/** Computed controller/export view. The stored definition remains untouched.
 * Writers replace definitions/setting arrays. Output fingerprints also observe
 * in-place pin edits; watched rows observe changes to the native stop delay. */
export function withOutputSettingProjection(definition: ControllerDefinition): ControllerDefinition {
  const fields = Object.entries(definition)
  const outputsKey = JSON.stringify(definition.outputs)
  const settingsLength = definition.settings?.length ?? 0
  const statedLength = definition.stated?.length ?? 0
  const cached = projections.get(definition)
  if (cached && cached.outputs === outputsKey && cached.settingsLength === settingsLength
    && cached.statedLength === statedLength && cached.fields.length === fields.length
    && fields.every(([key, value], i) => cached.fields[i][0] === key && cached.fields[i][1] === value)
    && cached.rows.every(({ row, kind, value }) => row.value.kind === kind && Object.is(row.value.value, value))) return cached.result
  const delay = coolantOffDelay(definition)
  const outputs = delay === null ? definition.outputs : definition.outputs?.map(output =>
    (isRelay(output, 'M7') || isRelay(output, 'M8')) && output.offDelayMs !== delay
      ? { ...output, offDelayMs: delay } : output)
  let settings = definition.settings
  const values = outputSettingValues(definition)
  for (const value of values) {
    const index = settings?.findIndex(s => s.controller === value.controller && s.key.toLowerCase() === value.key.toLowerCase()) ?? -1
    const current = index < 0 ? undefined : settings?.[index]
    if (current?.value.kind === value.value.kind && current.value.value === value.value.value) continue
    settings = [...(settings ?? [])]
    if (index < 0) settings.push(value)
    else settings[index] = value
  }
  const result = settings === definition.settings && (outputs === definition.outputs
    || outputs?.every((output, i) => output === definition.outputs?.[i]))
    ? definition : { ...definition, settings, outputs }
  const watched = new Set([...values.map(s => s.key.toLowerCase()), 'spindlesetupsettings.m9delay'])
  const rows = (definition.settings ?? []).filter(row => row.controller === 'uccnc' && watched.has(row.key.toLowerCase()))
    .map(row => ({ row, kind: row.value.kind, value: row.value.value }))
  projections.set(definition, { fields, outputs: outputsKey, settingsLength, statedLength, rows, result })
  return result
}

/** Drop the masked relay cells while retaining statement provenance. */
export function withoutOutputSettingCopies(definition: ControllerDefinition): ControllerDefinition {
  const keys = new Set(outputSettingValues(definition).map(s => s.key.toLowerCase()))
  const removed = definition.settings?.filter(s => s.controller === 'uccnc' && keys.has(s.key.toLowerCase())) ?? []
  const delay = coolantOffDelay(definition)
  const outputs = delay === null ? definition.outputs : definition.outputs?.map(output => {
    if ((!isRelay(output, 'M7') && !isRelay(output, 'M8')) || output.offDelayMs === undefined) return output
    const { offDelayMs: _copy, ...rest } = output
    void _copy
    return rest
  })
  const changedOutputs = outputs?.some((output, i) => output !== definition.outputs?.[i])
  if (!removed.length && !changedOutputs) return definition
  const settings = definition.settings?.filter(s => !removed.includes(s))
  const stated = [...(definition.stated ?? [])]
  for (const { controller, key } of removed) {
    if (!stated.some(s => s.controller === controller && s.key.toLowerCase() === key.toLowerCase())) stated.push({ controller, key })
  }
  return { ...definition, settings, stated, ...(changedOutputs ? { outputs } : {}) }
}
