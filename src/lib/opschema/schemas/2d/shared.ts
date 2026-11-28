// WO-3295 (UI M2 W2-2a): what the 2D operation schemas share - the word keys, the tool and
// geometry slots, the shank clearance every trimmed operation shows, and the pass and lead fields
// several types declare with the same limits as their old editors.
import type { MessageKey } from '../../../../notices/types'
import type { ParamChoice, ParamDecl, ParamGroup, ParamRange, ParamRecord, ParamValue, VirtualParam } from '../..'

export const AREA = 'ui2-operation-card.wo3295'
export const label = (name: string): MessageKey => `${AREA}:field.${name}`
export const help = (name: string): MessageKey => `${AREA}:help.${name}`
/** Today's Engrave and V-carve field help (WO-3199), shown on the same fields here. */
export const todayHelp = (name: string): MessageKey => `engrave-vcarve-fields.wo3199:${name}` as MessageKey
export const choices = (set: string, values: readonly string[]): readonly ParamChoice[] =>
  values.map(value => ({ value, labelKey: `${AREA}:choice.${set}.${value}` as MessageKey }))

/** The shank clearance the old editors show when the operation has none stored (pinned against
 *  holderClearanceGate's default by the WO-3283 test). */
export const DEFAULT_CLEARANCE_ALLOWANCE_MM = 0.25

/** WO-3388: the New Operation window's "Minimize Z travel" (on unless turned off; off makes the
 *  non-cutting hops between cuts rise to Retract), on every operation that cuts. */
export const minimizeZTravel: ParamDecl = {
  key: 'heights.minimizeZTravel', type: 'boolean', default: true, labelKey: label('minimizeZTravel'), helpKey: help('minimizeZTravel'), group: 'heights',
}
/** WO-3388 slice 6: the window's Reference plane list (RefPlaneSelect) for a Chamfer, Engrave or
 *  V-carve datum, without Picked surface, which the card cannot pick yet. */
export const REFERENCE_PLANES = ['geometry_face', 'stock_top', 'stock_bottom', 'machine_floor', 'wcs_plane', 'picked_plane'] as const
/** WO-3388 slice 7: the picked surface (a flat face of an imported solid) a 'picked_plane' reference
 *  reads, as the window's datum pick stores it on params.referencePlaneGeo. The card writes it as
 *  one record ({ geoId, faceIndex, localZ }); writing it makes the reference the picked surface. */
export const DATUM_KEY = 'datum.referencePlane'
export const datumVirtual: Readonly<Record<string, VirtualParam>> = {
  [DATUM_KEY]: {
    read: op => {
      const params = op.params !== null && typeof op.params === 'object' ? op.params as Record<string, unknown> : {}
      const geo = params.referencePlaneGeo as ParamRecord | undefined
      return geo && typeof geo.geoId === 'string' ? [geo] : null
    },
    write: value => (Array.isArray(value) && value[0] ? { 'params.referencePlaneGeo': value[0], 'params.heightReference': 'picked_plane' } : {}),
  },
}
export const referencePlane = (fallback: string): ParamDecl =>
  choice('params.heightReference', 'refPlane', REFERENCE_PLANES, fallback, { group: 'heights', name: 'referencePlane' })
/** The window's "Z offset from plane" (-50 to 50 mm, as the window limits it). */
export const planeOffset: ParamDecl = length('params.planeOffset', 0, { group: 'heights', step: 0.1, range: { min: -50, max: 50 }, name: 'planeOffset' })
export const toolSlot: ParamDecl = { key: 'toolId', type: 'tool', default: null, labelKey: label('tool'), group: 'tool' }
export const clearanceAllowance: ParamDecl = {
  key: 'params.clearanceAllowanceMm', type: 'number', quantity: 'length', step: 0.05, range: { min: 0 },
  default: DEFAULT_CLEARANCE_ALLOWANCE_MM, labelKey: label('clearanceAllowanceMm'), helpKey: help('clearanceAllowanceMm'), group: 'tool',
}
export const geometrySlot = (visible?: ParamDecl['visible']): ParamDecl => ({
  key: 'params.geometryId', type: 'geometry', default: '', labelKey: label('geometry'), group: 'geometry', ...(visible ? { visible } : {}),
})

interface NumberOptions {
  readonly group?: ParamGroup
  readonly range?: ParamRange
  readonly step?: number
  readonly advanced?: boolean
  readonly visible?: ParamDecl['visible']
  readonly name?: string
  /** true: this area's help word for the field; a key: that word (today's field help). */
  readonly help?: boolean | MessageKey
  /** For a choice: a dropdown however few the choices (ParamDecl.list). */
  readonly list?: boolean
}
export function length(key: string, fallback: ParamValue, o: NumberOptions = {}): ParamDecl {
  const name = o.name ?? key.slice(key.indexOf('.') + 1)
  return {
    key, type: 'number', quantity: 'length', step: o.step ?? 0.5, ...(o.range ? { range: o.range } : {}), default: fallback,
    labelKey: label(name), ...(o.help ? { helpKey: typeof o.help === 'string' ? o.help : help(name) } : {}), group: o.group ?? 'passes',
    ...(o.advanced ? { advanced: true } : {}), ...(o.visible ? { visible: o.visible } : {}),
  }
}
export function quantity(q: 'angle' | 'percent' | 'time' | 'count', key: string, fallback: ParamValue, o: NumberOptions = {}): ParamDecl {
  const name = o.name ?? key.slice(key.indexOf('.') + 1)
  return {
    key, type: q === 'count' ? 'integer' : 'number', quantity: q, step: o.step ?? 1, ...(o.range ? { range: o.range } : {}),
    default: fallback, labelKey: label(name), ...(o.help ? { helpKey: typeof o.help === 'string' ? o.help : help(name) } : {}), group: o.group ?? 'passes',
    ...(o.advanced ? { advanced: true } : {}), ...(o.visible ? { visible: o.visible } : {}),
  }
}
export function choice(key: string, set: string, values: readonly string[], fallback: string, o: Omit<NumberOptions, 'range' | 'step'> = {}): ParamDecl {
  const name = o.name ?? key.slice(key.indexOf('.') + 1)
  return {
    key, type: 'choice', choices: choices(set, values), default: fallback, labelKey: label(name),
    ...(o.help ? { helpKey: typeof o.help === 'string' ? o.help : help(name) } : {}), group: o.group ?? 'passes',
    ...(o.advanced ? { advanced: true } : {}), ...(o.visible ? { visible: o.visible } : {}), ...(o.list ? { list: true } : {}),
  }
}
export function toggle(key: string, fallback: boolean, o: Omit<NumberOptions, 'range' | 'step'> = {}): ParamDecl {
  const name = o.name ?? key.slice(key.indexOf('.') + 1)
  return {
    key, type: 'boolean', default: fallback, labelKey: label(name), ...(o.help ? { helpKey: typeof o.help === 'string' ? o.help : help(name) } : {}),
    group: o.group ?? 'passes', ...(o.advanced ? { advanced: true } : {}), ...(o.visible ? { visible: o.visible } : {}),
  }
}

/** A negative or non-number stored shank clearance reads as its default, as the toolpath reads it. */
export const clearanceStoredRead = (key: string, stored: unknown): boolean =>
  key !== 'params.clearanceAllowanceMm' || (typeof stored === 'number' && Number.isFinite(stored) && stored >= 0)

/** The plunge or straight-ramp entry most 2D types offer, with its ramp angle. */
export const plungeOrRamp = (visible?: ParamDecl['visible']): readonly ParamDecl[] => [
  choice('linking.entryType', 'entry', ['plunge', 'ramp_linear'], 'ramp_linear', { group: 'linking', name: 'entryType', ...(visible ? { visible } : {}) }),
  quantity('angle', 'linking.rampAngle', 3, {
    group: 'linking', step: 0.5, range: { min: 0.5, max: 30 }, name: 'rampAngle',
    visible: v => (visible?.(v) ?? true) && v['linking.entryType'] === 'ramp_linear',
  }),
]
