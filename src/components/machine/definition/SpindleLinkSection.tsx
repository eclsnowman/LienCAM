import { liveCatalog } from './catalogText'
import { PropRow, Select, Toggle } from '../../kit'
import { vfdFieldChoices, VfdFieldLayout, VfdHeading, VfdTable, VfdTableCell } from './VfdFieldLayout'
import { textFor, useText } from '../../../i18n'
const controlText = textFor('control-screens-not-probing')

import { useContext, useEffect, useRef, useState } from 'react'
import { type VfdDefinition } from '../../../lib/machine/vfd'
import { type VfdLink } from '../../../lib/machine/vfd'
import { type VfdCommandTable } from '../../../lib/machine/vfd'
import {
  type MachineSpindleDriveDefinition,
  type MachineSpindleLinkDefinition,
} from '../../../types'
import { type VfdPortLinkState } from '../../../lib/machine/bridgeTransport'
import { vfdMaximumIsCalibration, VFD_REGISTER_ROLES } from '../../../lib/machine/vfd'
import { type VfdRegisterRole, type VfdOptionalRegisterRole } from '../../../lib/machine/vfd'
import { VFD_OPTIONAL_REGISTER_ROLES } from '../../../lib/machine/vfd'
import { type VfdFaultCodeRegister, type VfdFaultRule } from '../../../lib/machine/vfd'
import { type VfdSetpointRegister } from '../../../lib/machine/vfd'
import { VFD_MODEL_TEMPLATES } from '../../../lib/machine/vfd'
import {
  VFD_RUN_STATE_MEANINGS,
  vfdFollowedFields,
  type VfdRequiredParameterRow,
  type VfdRunStateMeaning,
  type VfdRunStateValue,
} from '../../../lib/machine/vfd'
import {
  changeMachineVfdLinkTransport, declareMachineVfdLink, removeMachineVfdLink,
  setMachineVfdFaultCodeRegister,
  setMachineVfdRequiredParameters, setMachineVfdRunStateValues,
} from '../../../lib/machine/machineSession'
import {
  newBoardSpindleDrive, SPINDLE_DRIVE_KIND_LABEL, storedSpindleDriveKind,
  type SpindleDriveKind,
} from './SpindleFields'

// ---------------------------------------------------------------------------
// WO-967 - THE SPINDLE LINK, which lives in a file and not in this record.
//
// Operator at the machine, 2026-08-24: "we still don't have any way to edit the
// modbus vfd settings from our UI currently do we? ... I want it to live under
// the machine definitions under a section specific for the spindle."
//
// WHAT WAS TRUE BEFORE THIS SECTION EXISTED. His inverter is described by
// `pendant/uccnc-bridge/vfd/huanyang-gt.definition.json`, handed to the bridge
// as `--vfd <path>` at process start: transport, COM port, baud, parity, slave
// address, poll interval, retries, timeout, function codes, word order, and
// every register with its own scale and encode rule. The browser saw THREE
// fields of it - present, verified, name. So changing one Modbus register
// meant editing JSON by hand on the bridge machine, with nothing on any screen
// to check the result against. On a machine where the definition is otherwise
// the boot authority (WO-924), the spindle was the one part still living in a
// file nobody could see.
//
// AND WHY THIS SECTION SHOWS AND DOES NOT STORE. Operator's ruling of
// 2026-08-26T21:03Z is that the spindle section carries its own Modbus fields
// because his `.pro` does not describe this link at all ("not all spindles are
// modbus but mine is"). That settles WHOSE fields these are. It does not
// settle which document is the AUTHORITY once two of them describe one
// inverter - the bridge's file and a machine record - and that question is
// his, not this order's. So this is the first of the three the WO names:
//
//   (a) SHOW      <- here. Carry the definition up, render it, mark it.
//   (b) STORE     needs an answer to "file or record?" - Operator's to give.
//   (c) SEND      needs a bridge-side apply; the bridge reads `--vfd` ONCE, at
//                 process start, so today an edit could not reach the inverter
//                 without a restart even if a control existed to make one.
//
// EVERY VALUE HERE IS `data-not-sent`, and that marker means precisely what it
// says on this page: shown, and this software cannot send it to the controller
// at all. Not `data-not-driven` - that one promises the value is stored with
// the machine definition and Apply carries it, and none of that is true of a
// file on the bridge machine. There are no controls in this section, so
// `unmarkedControlsIn` finds nothing in it by construction; the marker is on
// the readouts anyway, so the day somebody puts a control here it is already
// making the honest claim rather than the flattering one.
//
// THE SOURCE IS THE BRIDGE, ONCE PER CONNECTION. `VfdPortLinkState.declared`
// is `hello.vfd.definition` after this build checked it whole
// (`readDeclaredVfdDefinition`): every field's SHAPE, and then the safety
// validator over the values. It clears on disconnect with the rest of that
// record, so a definition can never be read as a fact about a machine nothing
// is talking to. Nothing here is stored, and nothing here is a default this
// software chose: a field the document does not state renders EMPTY.
//
// SO THIS SECTION MAY READ THE DOCUMENT AS ITS DECLARED TYPE, and that is the
// only reason it may. The attempt-1 audit found the boundary checking values
// but not shape, so a `requiredParameters: "bad"` off the socket reached the
// `.map` below and threw mid-render, taking this whole page down. The check is
// complete now and it is the single place a definition enters - there is one
// writer of `declared`, and it is that function. A field added to this section
// tomorrow is a field to add to that check, not a `?.` to add here: a page
// half-guarding a document it has been promised is whole reads as a page that
// does not trust its own boundary, and then neither does.

/** One value off the inverter's document. No box: there is nothing on the
 *  other end of an edit. `null` renders as nothing at all - the document did
 *  not state it, and an empty string beside a label is the honest picture of
 *  that (rule 3 of this file: never invent a machine fact). */
export type VfdPath = readonly (string | number)[]

export function vfdPathKey(path: VfdPath): string {
  return path.map(String).join('.')
}

export interface VfdEditContext {
  /** New UI stages a whole document until Save; Classic keeps its existing boundary. */
  replace?: (definition: MachineSpindleLinkDefinition) => Promise<{ stored: boolean }>
  pending: Record<string, string>
  disabled: boolean
  onType: (path: VfdPath, value: string) => void
  onCommit: (path: VfdPath, value: string) => void
  onDirectionChange: (inverted: boolean) => void
}

export function VfdReadout({ label, value, testId, path, edit, ariaLabel, width = 118 }: {
  label: string
  value: string | null
  testId: string
  path?: VfdPath
  edit?: VfdEditContext
  /** The box's accessible name when `label` is empty or shared. */
  ariaLabel?: string
  width?: number
}) {
  const rows = useContext(VfdFieldLayout)
  const cell = useContext(VfdTableCell)
  const key = path ? vfdPathKey(path) : ''
  const choices = rows ? vfdFieldChoices(key) : undefined
  const typed = path && edit && Object.prototype.hasOwnProperty.call(edit.pending, key)
    ? edit.pending[key]
    : (value ?? '')
  const field = (
    <span
      {...(path && edit ? { 'data-wired': '' } : { 'data-not-sent': '' })}
      data-testid={testId}
      style={{
        display: 'inline-flex', alignItems: 'baseline', gap: 5,
        fontSize: 'var(--font-size-sm)', color: 'var(--text-muted)',
      }}
    >
      {(!rows || cell) && label !== '' && <span style={{ flex: 'none' }}>{label}</span>}
      {path && edit && choices ? (
        <span data-value-home={`spindleLinkDefinition.${key}`}>
          <Select ariaLabel={ariaLabel ?? (label || testId)} value={typed}
            options={choices.map(value => ({ value: String(value), label: String(value) }))}
            availability={edit.disabled ? { ready: false, reason: 'ui2-machine-areas.wo3390:applyingVfd' } : undefined}
            onChange={value => edit.onCommit(path, value)} />
        </span>
      ) : path && edit ? (
        <input
          className="mform-input mform-input-mono"
          data-value-home={`spindleLinkDefinition.${key}`}
          data-vfd-compact={rows && cell && width < 118 ? '' : undefined}
          aria-label={ariaLabel ?? (label || testId)}
          value={typed}
          disabled={edit.disabled}
          aria-disabled={edit.disabled}
          onChange={(event) => edit.onType(path, event.target.value)}
          onBlur={(event) => edit.onCommit(path, event.target.value)}
          // WO-3088: Enter saves too - leaving the box is the one commit, so
          // a value is never stored twice.
          onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur() }}
          style={{ width, fontVariantNumeric: 'tabular-nums' }}
        />
      ) : (
        <span className="mform-input-mono" style={{ fontVariantNumeric: 'tabular-nums' }}>
          {value ?? ''}
        </span>
      )}
    </span>
  )
  const rowLabel = label || ariaLabel || testId
  return rows && !cell ? <PropRow label={rowLabel.charAt(0).toUpperCase() + rowLabel.slice(1)}>{field}</PropRow> : field
}

/** A number the document states, as text - and NOTHING when it does not state
 *  one. `String(undefined)` would put the word "undefined" on the page and
 *  `?? 0` would put a number nobody chose there; both are the defect rule 3
 *  names. Non-finite values are absence too: the validator has already refused
 *  the document if a required number is not a number, so anything left here
 *  that is not finite is a field the document simply has not got. */
export function vfdText(value: unknown): string | null {
  if (typeof value === 'string') return value === '' ? null : value
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : null
  if (typeof value === 'boolean') return value ? 'yes' : 'no'
  return null
}

export function vfdValueAt(definition: VfdDefinition, path: VfdPath): unknown {
  let value: unknown = definition
  for (const part of path) {
    if (typeof value !== 'object' || value === null) return undefined
    value = (value as Record<string | number, unknown>)[part]
  }
  return value
}

export function withVfdValue(
  definition: VfdDefinition,
  path: VfdPath,
  nextValue: unknown,
): VfdDefinition {
  const copy = structuredClone(definition) as unknown as Record<string | number, unknown>
  let parent = copy
  for (const part of path.slice(0, -1)) {
    parent = parent[part] as Record<string | number, unknown>
  }
  parent[path[path.length - 1]] = nextValue
  return copy as unknown as VfdDefinition
}

export function parseVfdEdit(current: unknown, typed: string): { ok: true; value: unknown } | { ok: false } {
  if (typeof current === 'number') {
    const value = Number(typed)
    return typed.trim() !== '' && Number.isFinite(value) ? { ok: true, value } : { ok: false }
  }
  if (typeof current === 'boolean') {
    const value = typed.trim().toLowerCase()
    if (value === 'true' || value === 'yes') return { ok: true, value: true }
    if (value === 'false' || value === 'no') return { ok: true, value: false }
    return { ok: false }
  }
  return { ok: true, value: typed }
}

/** The link block, WHICHEVER TRANSPORT it is. A serial link and a TCP link are
 *  different documents - `port`/`baud`/`parity`/`stopBits`/`rs485` against
 *  `host`/`tcpPort` - and the rows this returns are the ones the document
 *  actually has, in the document's own words. A TCP inverter is not given
 *  empty COM-port rows to say it has no COM port, and a serial one is not
 *  given an empty host. */
export type VfdRow = [string, string | null, VfdPath?]

export function vfdLinkRows(link: VfdLink): VfdRow[] {
  const timing: VfdRow[] = [
    [controlText('SpindleLinkSection.text001'), vfdText(link.slaveAddress), ['link', 'slaveAddress']],
    [controlText('SpindleLinkSection.text002'), vfdText(link.pollIntervalMs), ['link', 'pollIntervalMs']],
    [controlText('SpindleLinkSection.text003'), vfdText(link.retryCount), ['link', 'retryCount']],
    [controlText('SpindleLinkSection.text004'), vfdText(link.timeoutMs), ['link', 'timeoutMs']],
  ]
  if (link.transport === 'tcp') {
    return [
      ['transport', vfdText(link.transport), ['link', 'transport']],
      ['host', vfdText(link.host), ['link', 'host']],
      [controlText('SpindleLinkSection.text005'), vfdText(link.tcpPort), ['link', 'tcpPort']],
      ...timing,
    ]
  }
  return [
    ['transport', vfdText(link.transport), ['link', 'transport']],
    [controlText('SpindleLinkSection.text006'), vfdText(link.port), ['link', 'port']],
    [controlText('SpindleLinkSection.text007'), vfdText(link.baud), ['link', 'baud']],
    [controlText('SpindleLinkSection.text008'), vfdText(link.dataBits), ['link', 'dataBits']],
    ['parity', vfdText(link.parity), ['link', 'parity']],
    [controlText('SpindleLinkSection.text009'), vfdText(link.stopBits), ['link', 'stopBits']],
    ['RS485 wiring', vfdText(link.rs485), ['link', 'rs485']],
    ...timing,
  ]
}

/** The command table, whichever STYLE it is - one word per command (Operator's
 *  Huanyang GT: 1 CW, 2 CCW, 5 stop) or a mask-and-value applied over the last
 *  word written (the older HY packs). Rows are the commands the table names,
 *  never all five: a command the inverter has no code for is absent from the
 *  document, and an empty row for it would claim the document mentioned it. */
/**
 * WO-1736 - the Modbus protocol block. Extracted from the panel's JSX so the
 * paths can be read in a test: `protocol.wordOrder` stopped being decoration
 * the day a setpoint could be two registers wide, and an operator who cannot
 * set it on this page can only set it by hand-authoring JSON (ADR-0044).
 */
export function vfdProtocolRows(definition: Pick<VfdDefinition, 'protocol'>): VfdRow[] {
  return [
    [controlText('SpindleLinkSection.text010'), vfdText(definition.protocol?.readFunction), ['protocol', 'readFunction']],
    [controlText('SpindleLinkSection.text011'), vfdText(definition.protocol?.writeFunction), ['protocol', 'writeFunction']],
    [controlText('SpindleLinkSection.text012'), vfdText(definition.protocol?.wordOrder), ['protocol', 'wordOrder']],
  ]
}

/**
 * One row of the register table: where the role lives, HOW MANY REGISTERS IT
 * SPANS, and - for the setpoint, the only role that carries arithmetic - its
 * scale, rounding and clamp. `words` on the setpoint row is the setpoint's
 * WIDTH (WO-1736): 1 is a 16-bit speed reference, 2 is a 32-bit pair ordered
 * by `protocol.wordOrder`.
 */
export function vfdRegisterRows(
  definition: Pick<VfdDefinition, 'registers'>,
  role: VfdRegisterRole | VfdOptionalRegisterRole,
): VfdRow[] {
  const register = definition.registers?.[role]
  const setpoint = role === 'setpoint' ? (register as VfdSetpointRegister | undefined) : undefined
  return [
    ['address', vfdText(register?.address), ['registers', role, 'address']],
    ['words', vfdText(register?.count), ['registers', role, 'count']],
    ['scale', vfdText(setpoint?.scale), ['registers', role, 'scale']],
    ['rounding', vfdText(setpoint?.encode?.round), ['registers', role, 'encode', 'round']],
    ['minimum', vfdText(setpoint?.encode?.min), ['registers', role, 'encode', 'min']],
    ['maximum', vfdText(setpoint?.encode?.max), ['registers', role, 'encode', 'max']],
  ]
}

export function vfdCommandRows(table: VfdCommandTable): VfdRow[] {
  // WO-1734: THE STYLE IS THE FIRST ROW, and it has no box. It says which of
  // the two kinds of table the rows under it are, which is the difference
  // between "5 stops this spindle" and "these bits stop it"; without it the
  // numbers below are ambiguous on the page in a way they are not in the
  // document. It is a readout rather than an edit because the style is not one
  // field: typing `bitfield` over `value` leaves a document with no mask and no
  // idle word - not a definition, and one the bridge would refuse whole,
  // spindle stop included. Changing the style is picking a different inverter,
  // and that is the model picker's job.
  const style: VfdRow = ['style', vfdText(table.style)]
  if (table.style === 'bitfield') {
    return [
      style,
      // The word a command starts from before this link has written one. It is
      // as much this drive's fact as any mask is, so it is edited here and not
      // only in hand-authored JSON.
      [controlText('SpindleLinkSection.text013'), vfdText(table.idle), ['commands', 'idle']],
      ...Object.entries(table.commands)
        .filter(([, spec]) => spec !== undefined)
        .flatMap(([command, spec]): VfdRow[] => [
          [controlText('SpindleLinkSection.text014', { value1: String(command) }), vfdText(spec?.mask), ['commands', 'commands', command, 'mask']],
          [controlText('SpindleLinkSection.text015', { value1: String(command) }), vfdText(spec?.value), ['commands', 'commands', command, 'value']],
        ]),
    ]
  }
  return [
    style,
    ...Object.entries(table.values)
      .filter(([, value]) => value !== undefined)
      .map(([command, value]): VfdRow => [
        command, vfdText(value), ['commands', 'values', command],
      ]),
  ]
}

/** WO-1718 review: THE TRANSPORT IS NOT A ONE-FIELD EDIT. A serial link and a
 *  network link are different documents, so typing `tcp` over `rtu` and
 *  storing it alone can never be a valid definition - it has no host yet, and
 *  the host box only exists once the transport says tcp. So a transport change
 *  is held HERE, in this block, with the new transport's rows open for typing:
 *  timing and slave address carry over, a serial link's settings come from the
 *  model template this link was declared from (the template's own facts, as
 *  declaring it did), and a host and TCP port are the operator's to give. The
 *  moment the held link is a whole one it is stored and pushed like any other
 *  edit; typing the stored transport back abandons it. */
type VfdTransport = VfdLink['transport']

interface VfdTransportDraft {
  transport: VfdTransport
  values: Record<string, string>
}

const TRANSPORT_KEY = vfdPathKey(['link', 'transport'])

const TRANSPORT_FIELDS: Record<VfdTransport, readonly string[]> = {
  rtu: ['port', 'baud', 'dataBits', 'parity', 'stopBits', 'rs485'],
  tcp: ['host', 'tcpPort'],
}
const TIMING_FIELDS = ['slaveAddress', 'pollIntervalMs', 'retryCount', 'timeoutMs'] as const
const NUMBER_FIELDS = new Set([
  'baud', 'dataBits', 'stopBits', 'tcpPort', 'slaveAddress', 'pollIntervalMs', 'retryCount', 'timeoutMs',
])

function vfdTransportOf(typed: string): VfdTransport | null {
  const value = typed.trim().toLowerCase()
  return value === 'rtu' || value === 'tcp' ? value : null
}

function vfdTransportDraft(
  definition: VfdDefinition | MachineSpindleLinkDefinition,
  transport: VfdTransport,
): VfdTransportDraft {
  const current = definition.link as unknown as Record<string, unknown>
  const template = VFD_MODEL_TEMPLATES
    .find((candidate) => candidate.id === definition.id && candidate.definition.link.transport === transport)
  const seed = (template?.definition.link ?? {}) as unknown as Record<string, unknown>
  const values: Record<string, string> = {}
  for (const field of TIMING_FIELDS) values[field] = vfdText(current[field]) ?? ''
  for (const field of TRANSPORT_FIELDS[transport]) values[field] = vfdText(seed[field]) ?? ''
  return { transport, values }
}

/** The held link as the document it would become - or null while any of its
 *  fields is still empty (the operator is still filling it in). */
function vfdDraftLink(draft: VfdTransportDraft): VfdLink | null {
  const link: Record<string, unknown> = { transport: draft.transport }
  for (const field of [...TRANSPORT_FIELDS[draft.transport], ...TIMING_FIELDS]) {
    const typed = (draft.values[field] ?? '').trim()
    if (typed === '') return null
    link[field] = NUMBER_FIELDS.has(field) ? Number(typed) : typed
  }
  return link as unknown as VfdLink
}

function VfdLinkBlock({ machineId, definition, edit }: {
  machineId: string | null
  definition: VfdDefinition | MachineSpindleLinkDefinition
  edit: VfdEditContext
}) {
  useText('control-screens-not-probing')
  const fieldRows = useContext(VfdFieldLayout)
  const [draft, setDraft] = useState<VfdTransportDraft | null>(null)
  const [transportTyped, setTransportTyped] = useState<string | null>(null)
  const stored = definition.link.transport
  const held = draft !== null && draft.transport !== stored ? draft : null

  const shownLink = (held === null
    ? definition.link
    : { transport: held.transport, ...held.values }) as unknown as VfdLink
  const pending: Record<string, string> = { ...edit.pending }
  if (held !== null) {
    for (const [field, value] of Object.entries(held.values)) pending[vfdPathKey(['link', field])] = value
    pending[TRANSPORT_KEY] = held.transport
  }
  if (transportTyped !== null) pending[TRANSPORT_KEY] = transportTyped

  const storeWhenWhole = (next: VfdTransportDraft): void => {
    const link = vfdDraftLink(next)
    if (link === null) return
    void (edit.replace ? edit.replace({ ...definition, link } as MachineSpindleLinkDefinition)
      : changeMachineVfdLinkTransport(machineId, definition as MachineSpindleLinkDefinition, link))
      .then((outcome) => {
        if (outcome.stored) setDraft((current) => (current === next ? null : current))
      })
  }

  const linkEdit: VfdEditContext = {
    ...edit,
    pending,
    onType: (path, value) => {
      const key = vfdPathKey(path)
      if (key === TRANSPORT_KEY) {
        setTransportTyped(value)
        return
      }
      if (held !== null && path[0] === 'link') {
        setDraft({ ...held, values: { ...held.values, [String(path[1])]: value } })
        return
      }
      edit.onType(path, value)
    },
    onCommit: (path, value) => {
      const key = vfdPathKey(path)
      if (key === TRANSPORT_KEY) {
        setTransportTyped(null)
        const transport = vfdTransportOf(value)
        if (transport === stored) {
          setDraft(null)
          return
        }
        if (transport !== null) {
          if (held?.transport === transport) return
          const next = vfdTransportDraft(definition, transport)
          setDraft(next)
          storeWhenWhole(next)
          return
        }
        // Not a transport this link knows: the panel's own refusal says so.
        edit.onCommit(path, value)
        return
      }
      if (held !== null && path[0] === 'link') {
        const next = { ...held, values: { ...held.values, [String(path[1])]: value } }
        setDraft(next)
        storeWhenWhole(next)
        return
      }
      edit.onCommit(path, value)
    },
  }

  return (
    <VfdRows
      title={controlText('SpindleLinkSection.text016')}
      summary="How the bridge reaches the inverter, and how long it waits"
      testId="machine-def-panel-vfd-serial"
      slug="serial"
      rows={vfdLinkRows(shownLink).filter(([, , path]) => !fieldRows || path?.[1] !== 'transport')}
      edit={linkEdit}
    />
  )
}

/** WO-1718 review 2: THE KEYPAD PARAMETERS ARE PART OF THE DEFINITION, and
 *  every one of their fields is edited here - add a row, edit its parameter,
 *  value and reason, remove it. A row that restates a link field (`follows`:
 *  Huanyang PC.00 slave address, PC.01 baud, PC.02 framing) has no value of
 *  its own: its value cell edits the link field itself, so changing the baud
 *  here or in the link block is one edit to one fact, and the stored keypad
 *  text is restated from the link on every store. Over TCP a serial-only row
 *  has no link field to follow and stands as its own text. */
const FOLLOWED_FIELD_LABEL: Record<string, string> = liveCatalog(() => ({
  slaveAddress: controlText('SpindleLinkSection.text017'), baud: controlText('SpindleLinkSection.text018'), dataBits: controlText('SpindleLinkSection.text019'), parity: 'parity', stopBits: controlText('SpindleLinkSection.text020'),
}))

function VfdRequiredParameters({ machineId, definition, edit }: {
  machineId: string | null
  definition: VfdDefinition | MachineSpindleLinkDefinition
  edit: VfdEditContext
}) {
  useText('control-screens-not-probing')
  const useFieldRows = useContext(VfdFieldLayout)
  const rows = (definition.requiredParameters ?? []) as VfdRequiredParameterRow[]
  const link = definition.link as unknown as Record<string, unknown>
  const store = (next: VfdRequiredParameterRow[], what: string): void => {
    if (edit.replace) { void edit.replace({ ...definition, requiredParameters: next } as MachineSpindleLinkDefinition); return }
    void setMachineVfdRequiredParameters(
      machineId, definition as MachineSpindleLinkDefinition, next, what,
    )
  }
  return (
    <div data-testid="machine-def-panel-vfd-required" style={{ marginTop: 10 }}>
      <VfdHeading
        title={controlText('SpindleLinkSection.text021')}
        summary="This link cannot set them and cannot check them - they are yours to enter on the keypad"
        testId="machine-def-panel-vfd-required-head"
      />
      <div style={{ overflowX: 'auto', paddingBottom: 2 }}>
        <VfdTable label={controlText('SpindleLinkSection.text021')}
          className="mform-axis-table"
          data-testid="machine-def-panel-vfd-required-table"
          style={{ width: 'max-content', minWidth: '100%' }}
        >
          <thead><tr><th>{controlText('SpindleLinkSection.text022')}</th><th>{controlText('SpindleLinkSection.text023')}</th><th>{controlText('SpindleLinkSection.text024')}</th><th /></tr></thead>
          <tbody>
            {rows.map((required, index) => {
              const slug = required.parameter === '' ? `new-${index}` : required.parameter
              const name = required.parameter === '' ? controlText('SpindleLinkSection.text025', { value1: String(index + 1) }) : required.parameter
              const followed = required.follows === undefined
                ? []
                : vfdFollowedFields(definition.link, required.follows)
              return (
                <tr key={index} data-testid={`machine-def-panel-vfd-required-row-${slug}`}>
                  <td>
                    <VfdReadout
                      label="" value={vfdText(required.parameter)}
                      testId={`machine-def-vfd-required-${slug}-parameter`}
                      path={['requiredParameters', index, 'parameter']}
                      ariaLabel={controlText('SpindleLinkSection.text026', { value1: String(name) })}
                      edit={edit}
                    />
                  </td>
                  <td
                    data-testid={`machine-def-vfd-required-${slug}-value`}
                    {...(followed.length > 0 ? { 'data-follows': required.follows } : {})}
                    data-tooltip={followed.length > 0
                      ? controlText('SpindleLinkSection.text027', { value1: String(followed.map((field) => FOLLOWED_FIELD_LABEL[field]).join(', ')) })
                      : undefined}
                  >
                    {followed.length > 0 ? (
                      <span style={{ display: 'inline-flex', gap: 6 }}>
                        {followed.map((field) => (
                          <VfdReadout
                            key={field}
                            label={FOLLOWED_FIELD_LABEL[field]}
                            value={vfdText(link[field])}
                            testId={`machine-def-vfd-required-${slug}-value-${field}`}
                            path={useFieldRows ? undefined : ['link', field]}
                            ariaLabel={`${name} ${FOLLOWED_FIELD_LABEL[field]}`}
                            width={followed.length > 1 ? 56 : 90}
                            edit={edit}
                          />
                        ))}
                      </span>
                    ) : (
                      <VfdReadout
                        label="" value={vfdText(required.value)}
                        testId={`machine-def-vfd-required-${slug}-value-text`}
                        path={['requiredParameters', index, 'value']}
                        ariaLabel={controlText('SpindleLinkSection.text028', { value1: String(name) })}
                        edit={edit}
                      />
                    )}
                  </td>
                  <td style={{ whiteSpace: 'normal' }}>
                    <VfdReadout
                      label="" value={vfdText(required.why)}
                      testId={`machine-def-vfd-required-${slug}-why`}
                      path={['requiredParameters', index, 'why']}
                      ariaLabel={controlText('SpindleLinkSection.text029', { value1: String(name) })}
                      width={420}
                      edit={edit}
                    />
                  </td>
                  <td>
                    <button
                      type="button"
                      className="control-chip-btn"
                      data-testid={`machine-def-vfd-required-${slug}-remove`}
                      aria-label={controlText('SpindleLinkSection.text030', { value1: String(name) })}
                      data-tooltip={controlText('SpindleLinkSection.text031', { value1: String(name) })}
                      disabled={edit.disabled}
                      aria-disabled={edit.disabled}
                      onClick={() => store(
                        rows.filter((_, at) => at !== index),
                        controlText('SpindleLinkSection.text032', { value1: String(name) }),
                      )}
                    >{controlText('SpindleLinkSection.text033')}</button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </VfdTable>
      </div>
      <button
        type="button"
        className="control-chip-btn"
        data-testid="machine-def-vfd-required-add"
        data-tooltip={controlText('SpindleLinkSection.text034')}
        disabled={edit.disabled}
        aria-disabled={edit.disabled}
        style={{ marginTop: 6 }}
        onClick={() => store(
          [...rows, { parameter: '', value: '', why: '' }],
          controlText('SpindleLinkSection.text035'),
        )}
      >{controlText('SpindleLinkSection.text036')}</button>
    </div>
  )
}

/** WO-1735: the rule this register reads by. The empty choice is a real
 *  answer, not a blank - it means "the definition's own fault rule, applied to
 *  this register's word", which is what most drives with a fault-code register
 *  want and what a newly stated register starts as. */
const FAULT_RULE_CHOICES: { value: '' | VfdFaultRule['kind']; label: string }[] = liveCatalog(() => ([
  { value: '', label: controlText('SpindleLinkSection.text037') },
  { value: 'nonZero', label: controlText('SpindleLinkSection.text038') },
  { value: 'equals', label: controlText('SpindleLinkSection.text039') },
  { value: 'mask', label: controlText('SpindleLinkSection.text040') },
]))

/**
 * WO-1735 - THE DRIVE'S OWN FAULT REGISTER, stated, edited and removed here.
 *
 * Operator's Huanyang GT reports its fault in the operating-state word, so his
 * definition states no register here and this row is empty - which is what
 * "this drive has no fault register" looks like, and it is also how one is
 * added: type the address the drive's manual gives and the definition states
 * it; clear the address and the definition states it no longer. No button, no
 * modal, and no address this software chose - a Modbus address nobody chose is
 * a machine fact nobody chose.
 *
 * `equals` and `a bit is set` are not rules until a number goes with them, so
 * those two wait for one; the two that need no number take effect when chosen.
 */
function VfdFaultCodeRegisterSection({ machineId, definition, edit }: {
  machineId: string | null
  definition: VfdDefinition | MachineSpindleLinkDefinition
  edit: VfdEditContext
}) {
  useText('control-screens-not-probing')
  const register = definition.registers?.faultCode
  // Null means "show what the document states"; a string is what is being
  // typed, held here until the completed-edit boundary the readouts use.
  const [addressText, setAddressText] = useState<string | null>(null)
  const [wordsText, setWordsText] = useState<string | null>(null)
  const [ruleDraft, setRuleDraft] = useState<{ kind: 'equals' | 'mask'; text: string } | null>(null)

  // WO-1065: this editor reads no machine identity of its own. A section that
  // was handed no machine passes that null on, exactly as the required-keypad
  // and run-state tables do, and `machineSession` resolves the Control machine
  // in the one place that owns that fallback.
  const store = (next: VfdFaultCodeRegister | undefined, what: string) =>
    edit.replace ? edit.replace({ ...definition, registers: { ...definition.registers, faultCode: next } } as MachineSpindleLinkDefinition)
      : setMachineVfdFaultCodeRegister(machineId, definition as MachineSpindleLinkDefinition, next, what)

  const whole = (text: string, low: number, high: number): number | null => {
    const value = Number(text)
    return text.trim() !== '' && Number.isInteger(value) && value >= low && value <= high
      ? value
      : null
  }

  const commitAddress = (text: string): void => {
    if (text.trim() === '') {
      // An empty address is not half a register: it is a definition that
      // states none, and the fault goes back to the operating-state word.
      if (register === undefined) { setAddressText(null); return }
      void store(undefined, controlText('SpindleLinkSection.text041')).then((outcome) => {
        if (outcome.stored) { setAddressText(null); setWordsText(null); setRuleDraft(null) }
      })
      return
    }
    const address = whole(text, 0, 65535)
    if (address === null || address === register?.address) return
    const count = register?.count ?? whole(wordsText ?? '', 1, 125) ?? 1
    const next: VfdFaultCodeRegister = register === undefined
      ? { address, count }
      : { ...register, address }
    void store(next, register === undefined ? controlText('SpindleLinkSection.text042') : controlText('SpindleLinkSection.text043'))
      .then((outcome) => { if (outcome.stored) setAddressText(null) })
  }

  const commitWords = (text: string): void => {
    if (register === undefined) return
    const count = whole(text, 1, 125)
    if (count === null || count === register.count) return
    void store({ ...register, count }, controlText('SpindleLinkSection.text044'))
      .then((outcome) => { if (outcome.stored) setWordsText(null) })
  }

  const commitRuleDraft = (next: { kind: 'equals' | 'mask'; text: string }): void => {
    if (register === undefined) return
    const value = whole(next.text, next.kind === 'mask' ? 1 : 0, 65535)
    if (value === null) return
    const rule: VfdFaultRule = next.kind === 'equals'
      ? { kind: 'equals', value }
      : { kind: 'mask', mask: value }
    void store({ ...register, rule }, controlText('SpindleLinkSection.text045')).then((outcome) => {
      if (outcome.stored) setRuleDraft((current) => (current === next ? null : current))
    })
  }

  const chosenKind: '' | VfdFaultRule['kind'] = ruleDraft?.kind ?? register?.rule?.kind ?? ''

  return (
    <div data-testid="machine-def-panel-vfd-fault-register" style={{ marginTop: 10 }}>
      <VfdHeading
        title={controlText('SpindleLinkSection.text046')}
        summary="The register this drive reports faults in. Empty: it has none, and the fault is read from the operating-state word"
        testId="machine-def-panel-vfd-fault-register-head"
      />
      <div style={{ overflowX: 'auto', paddingBottom: 2 }}>
        <VfdTable label={controlText('SpindleLinkSection.text046')} className="mform-axis-table" style={{ width: '100%' }}>
          <thead><tr><th>{controlText('SpindleLinkSection.text047')}</th><th>{controlText('SpindleLinkSection.text048')}</th><th>{controlText('SpindleLinkSection.text049')}</th><th>{controlText('SpindleLinkSection.text050')}</th></tr></thead>
          <tbody>
            <tr data-testid="machine-def-vfd-fault-register-row">
              <td>
                <input
                  data-wired=""
                  className="mform-input mform-input-mono"
                  aria-label={controlText('SpindleLinkSection.text051')}
                  data-testid="machine-def-vfd-fault-register-address"
                  value={addressText ?? (register === undefined ? '' : String(register.address))}
                  disabled={edit.disabled}
                  aria-disabled={edit.disabled}
                  onChange={(event) => setAddressText(event.target.value)}
                  onBlur={(event) => commitAddress(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key !== 'Enter') return
                    event.preventDefault()
                    commitAddress(event.currentTarget.value)
                  }}
                  style={{ width: 118, fontVariantNumeric: 'tabular-nums' }}
                />
              </td>
              <td>
                <input
                  data-wired=""
                  className="mform-input mform-input-mono"
                  aria-label={controlText('SpindleLinkSection.text052')}
                  data-testid="machine-def-vfd-fault-register-words"
                  value={wordsText ?? (register === undefined ? '' : String(register.count))}
                  disabled={edit.disabled || register === undefined}
                  aria-disabled={edit.disabled || register === undefined}
                  onChange={(event) => setWordsText(event.target.value)}
                  onBlur={(event) => commitWords(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key !== 'Enter') return
                    event.preventDefault()
                    commitWords(event.currentTarget.value)
                  }}
                  style={{ width: 118, fontVariantNumeric: 'tabular-nums' }}
                />
              </td>
              <td>
                <select
                  data-wired=""
                  className="mform-select"
                  aria-label={controlText('SpindleLinkSection.text053')}
                  data-testid="machine-def-vfd-fault-register-rule"
                  value={chosenKind}
                  disabled={edit.disabled || register === undefined}
                  aria-disabled={edit.disabled || register === undefined}
                  onChange={(event) => {
                    if (register === undefined) return
                    const kind = event.target.value as '' | VfdFaultRule['kind']
                    if (kind === 'equals' || kind === 'mask') {
                      // Not a rule until a number goes with it: hold the choice
                      // here until the operator has stated one.
                      setRuleDraft({ kind, text: '' })
                      return
                    }
                    setRuleDraft(null)
                    const next = { ...register }
                    if (kind === '') delete next.rule
                    else next.rule = { kind: 'nonZero' }
                    void store(next, controlText('SpindleLinkSection.text054'))
                  }}
                >
                  {FAULT_RULE_CHOICES.map((choice) => (
                    <option key={choice.value} value={choice.value}>{choice.label}</option>
                  ))}
                </select>
              </td>
              <td>
                {ruleDraft !== null ? (
                  <input
                    data-wired=""
                    className="mform-input mform-input-mono"
                    aria-label={controlText('SpindleLinkSection.text055')}
                    data-testid="machine-def-vfd-fault-register-rule-value"
                    value={ruleDraft.text}
                    disabled={edit.disabled}
                    aria-disabled={edit.disabled}
                    onChange={(event) => setRuleDraft({ ...ruleDraft, text: event.target.value })}
                    onBlur={() => commitRuleDraft(ruleDraft)}
                    onKeyDown={(event) => {
                      if (event.key !== 'Enter') return
                      event.preventDefault()
                      commitRuleDraft(ruleDraft)
                    }}
                    style={{ width: 118, fontVariantNumeric: 'tabular-nums' }}
                  />
                ) : register?.rule?.kind === 'equals' ? (
                  <VfdReadout
                    label=""
                    value={vfdText(register.rule.value)}
                    path={['registers', 'faultCode', 'rule', 'value']}
                    edit={edit}
                    ariaLabel={controlText('SpindleLinkSection.text056')}
                    testId="machine-def-vfd-fault-register-rule-value"
                  />
                ) : register?.rule?.kind === 'mask' ? (
                  <VfdReadout
                    label=""
                    value={vfdText(register.rule.mask)}
                    path={['registers', 'faultCode', 'rule', 'mask']}
                    edit={edit}
                    ariaLabel={controlText('SpindleLinkSection.text057')}
                    testId="machine-def-vfd-fault-register-rule-value"
                  />
                ) : null}
              </td>
            </tr>
          </tbody>
        </VfdTable>
      </div>
    </div>
  )
}

const RUN_STATE_MEANING_LABEL: Record<VfdRunStateMeaning, string> = liveCatalog(() => ({
  running: controlText('SpindleLinkSection.text058'),
  runningForward: controlText('SpindleLinkSection.text059'),
  runningReverse: controlText('SpindleLinkSection.text060'),
  stopped: controlText('SpindleLinkSection.text061'),
  faulted: controlText('SpindleLinkSection.text062'),
  poweredOff: controlText('SpindleLinkSection.text063'),
}))

interface VfdRunStateDraft {
  value: string
  meaning: '' | VfdRunStateMeaning
}

/** WO-1721: A run-state table may be absent or empty, so it cannot rely on
 * scalar-path editing alone. Add holds a blank row locally until the operator
 * has stated both facts; the typed text stays component-local while typing
 * (an earlier eager commit stored the first valid digit of a meaning-first
 * entry, so "15" became a row for 1) and commits only at the completed-edit
 * boundaries the scalar readouts already use: blur, Enter, or the discrete
 * meaning choice. Only then does the whole candidate pass through the
 * canonical validator and existing controller receipt boundary. A refusal
 * leaves the accepted definition untouched and the draft available to fix. */
function VfdRunStateValues({ machineId, definition, edit }: {
  machineId: string | null
  definition: VfdDefinition | MachineSpindleLinkDefinition
  edit: VfdEditContext
}) {
  useText('control-screens-not-probing')
  const rows = definition.registers.runState.values ?? []
  const [draft, setDraft] = useState<VfdRunStateDraft | null>(null)
  const store = (next: VfdRunStateValue[], what: string) => edit.replace
    ? edit.replace({ ...definition, registers: { ...definition.registers, runState: { ...definition.registers.runState, values: next } } } as MachineSpindleLinkDefinition)
    : setMachineVfdRunStateValues(machineId, definition as MachineSpindleLinkDefinition, next, what)
  const commitDraft = (next: VfdRunStateDraft): void => {
    const value = Number(next.value)
    if (
      next.value.trim() === ''
      || !Number.isInteger(value)
      || value < 0
      || value > 65535
      || next.meaning === ''
    ) return
    void store([...rows, { value, meaning: next.meaning }], controlText('SpindleLinkSection.text064'))
      .then((outcome) => {
        if (outcome.stored) setDraft((current) => (current === next ? null : current))
      })
  }

  return (
    <div data-testid="machine-def-panel-vfd-run-state-values" style={{ marginTop: 10 }}>
      <VfdHeading
        title={controlText('SpindleLinkSection.text065')}
        summary="What each value read from the operating-state register means"
        testId="machine-def-panel-vfd-run-state-values-head"
      />
      <div style={{ overflowX: 'auto', paddingBottom: 2 }}>
        <VfdTable label={controlText('SpindleLinkSection.text065')} className="mform-axis-table" style={{ width: '100%' }}>
          <thead><tr><th>{controlText('SpindleLinkSection.text066')}</th><th>{controlText('SpindleLinkSection.text067')}</th><th /></tr></thead>
          <tbody>
            {rows.map((entry, index) => (
              <tr key={`${entry.value}:${index}`} data-testid={`machine-def-vfd-run-state-${index + 1}-row`}>
                <td>
                  <VfdReadout
                    label=""
                    value={vfdText(entry.value)}
                    path={['registers', 'runState', 'values', index, 'value']}
                    edit={edit}
                    ariaLabel={controlText('SpindleLinkSection.text068', { value1: String(index + 1) })}
                    testId={`machine-def-vfd-run-state-${index + 1}-value`}
                  />
                </td>
                <td>
                  <select
                    data-wired=""
                    className="mform-select"
                    aria-label={controlText('SpindleLinkSection.text069', { value1: String(index + 1) })}
                    data-testid={`machine-def-vfd-run-state-${index + 1}-meaning`}
                    value={entry.meaning}
                    disabled={edit.disabled}
                    aria-disabled={edit.disabled}
                    onChange={(event) => {
                      const meaning = event.target.value as VfdRunStateMeaning
                      void store(
                        rows.map((row, at) => (at === index ? { ...row, meaning } : row)),
                        controlText('SpindleLinkSection.text070', { value1: String(index + 1) }),
                      )
                    }}
                  >
                    {VFD_RUN_STATE_MEANINGS.map((meaning) => (
                      <option key={meaning} value={meaning}>{RUN_STATE_MEANING_LABEL[meaning]}</option>
                    ))}
                  </select>
                </td>
                <td>
                  <button
                    type="button"
                    className="control-chip-btn"
                    data-testid={`machine-def-vfd-run-state-${index + 1}-remove`}
                    aria-label={controlText('SpindleLinkSection.text071', { value1: String(index + 1) })}
                    disabled={edit.disabled}
                    aria-disabled={edit.disabled}
                    onClick={() => {
                      void store(
                        rows.filter((_, at) => at !== index),
                        controlText('SpindleLinkSection.text072', { value1: String(index + 1) }),
                      )
                    }}
                  >{controlText('SpindleLinkSection.text073')}</button>
                </td>
              </tr>
            ))}
            {draft !== null && (
              <tr data-testid="machine-def-vfd-run-state-draft-row">
                <td>
                  <input
                    data-wired=""
                    className="mform-input mform-input-mono"
                    aria-label={controlText('SpindleLinkSection.text074')}
                    data-testid="machine-def-vfd-run-state-draft-value"
                    value={draft.value}
                    disabled={edit.disabled}
                    aria-disabled={edit.disabled}
                    onChange={(event) => setDraft({ ...draft, value: event.target.value })}
                    onBlur={() => commitDraft(draft)}
                    onKeyDown={(event) => {
                      if (event.key !== 'Enter') return
                      event.preventDefault()
                      commitDraft(draft)
                    }}
                    style={{ width: 118, fontVariantNumeric: 'tabular-nums' }}
                  />
                </td>
                <td>
                  <select
                    data-wired=""
                    className="mform-select"
                    aria-label={controlText('SpindleLinkSection.text075')}
                    data-testid="machine-def-vfd-run-state-draft-meaning"
                    value={draft.meaning}
                    disabled={edit.disabled}
                    aria-disabled={edit.disabled}
                    onChange={(event) => {
                      const next = {
                        ...draft,
                        meaning: event.target.value as '' | VfdRunStateMeaning,
                      }
                      setDraft(next)
                      // A select change is a completed edit: the whole choice
                      // arrives in one event, so value-first entry can commit
                      // here while meaning-first typing still waits for the
                      // value box's blur/Enter boundary.
                      commitDraft(next)
                    }}
                  >
                    <option value="">{controlText('SpindleLinkSection.text076')}</option>
                    {VFD_RUN_STATE_MEANINGS.map((meaning) => (
                      <option key={meaning} value={meaning}>{RUN_STATE_MEANING_LABEL[meaning]}</option>
                    ))}
                  </select>
                </td>
                <td>
                  <button
                    type="button"
                    className="control-chip-btn"
                    data-testid="machine-def-vfd-run-state-draft-cancel"
                    disabled={edit.disabled}
                    aria-disabled={edit.disabled}
                    // Keep focus off the value box: without this a real
                    // browser blurs the input on mousedown, the blur boundary
                    // commits the completed draft, and Cancel arrives too late.
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => setDraft(null)}
                  >{controlText('SpindleLinkSection.text077')}</button>
                </td>
              </tr>
            )}
          </tbody>
        </VfdTable>
      </div>
      <button
        type="button"
        className="control-chip-btn"
        data-testid="machine-def-vfd-run-state-add"
        data-tooltip={controlText('SpindleLinkSection.text078')}
        disabled={edit.disabled || draft !== null}
        aria-disabled={edit.disabled || draft !== null}
        style={{ marginTop: 6 }}
        onClick={() => setDraft({ value: '', meaning: '' })}
      >{controlText('SpindleLinkSection.text079')}</button>
    </div>
  )
}

/** A labelled block of readouts, so the parts of the document below read the
 *  same way and none of them grows its own layout. */
export function VfdRows({ title, summary, testId, slug, rows, edit }: {
  title: string
  summary: string
  testId: string
  slug: string
  rows: VfdRow[]
  edit?: VfdEditContext
}) {
  const fieldRows = useContext(VfdFieldLayout)
  return (
    <div data-testid={testId} className={fieldRows ? 'ui2-machine-rows' : undefined} style={fieldRows ? undefined : { marginTop: 10 }}>
      <VfdHeading title={title} summary={summary} testId={`${testId}-head`} />
      <div className={fieldRows ? 'ui2-machine-rows' : undefined} style={fieldRows ? undefined : {
        display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
        gap: '5px 16px',
      }}>
        {rows.map(([label, value, path]) => (
          <VfdReadout
            key={label}
            label={label}
            value={value}
            path={path}
            edit={edit}
            testId={`machine-def-vfd-${slug}-${label}`}
          />
        ))}
      </div>
    </div>
  )
}

/**
 * THE SPINDLE'S OWN DOCUMENT, on the page Operator went looking for it on.
 *
 * Three states and no fourth, because each is a different fact and flattening
 * any two of them would be this page guessing:
 *
 *   nothing declared   no bridge is connected, or the bridge that is was
 *                      started without `--vfd`, or it is an older bridge that
 *                      does not state its definition. Says so, and says what
 *                      to do about it. It does NOT say "your machine has no
 *                      spindle settings" - that is a claim about his machine
 *                      and it would be false.
 *   declared, refused  the bridge sent a document this build cannot read.
 *                      The validator's own sentences are shown verbatim: a
 *                      half-rendered definition is worse than none, because
 *                      register addresses somebody can act on would be on
 *                      screen from a document this software had already
 *                      decided it could not read.
 *   declared, read     the whole document, in its own words.
 *
 * WO-967 round 2 folds a fourth INPUT into the first state rather than adding
 * a fourth state: a bridge connected for a DIFFERENT machine has declared a
 * document, but not one about the machine on this page, so this page has not
 * been told anything about this machine's spindle - which is the first state
 * exactly. It says which machine the bridge is for, because "no bridge has
 * stated one" would be a false explanation while a bridge is plainly
 * connected. `foreign` is decided by the panel, which is what knows the
 * machine on screen; this component never guesses it from a global.
 */
export function vfdOperationalSignature(
  definition: VfdDefinition | MachineSpindleLinkDefinition,
): string {
  return JSON.stringify(Object.fromEntries(
    Object.entries(definition)
      .filter(([key]) => key !== 'provenance'
        && key !== 'directionInverted'
        && key !== 'libraryProfileId'
        && key !== 'libraryProfileName'
        && key !== 'libraryProfileSignature'
        && key !== 'directionInvertedProvenance'),
  ))
}

/** The link this record actually shows. WO-1718: the machine definition is
 *  the ONLY source - a record that states no link has none, whatever a
 *  connected bridge was started with. `link` and `foreign` stay in the
 *  signature for `SpindleArea`'s collapsed summary (WO-1691), which asks the
 *  same question through this one function. */
export function resolvedSpindleLink({ stored, storedIsStated }: {
  link: VfdPortLinkState
  foreign: boolean
  stored: MachineSpindleLinkDefinition | null | undefined
  storedIsStated: boolean
}): VfdDefinition | MachineSpindleLinkDefinition | null | undefined {
  return storedIsStated ? stored : null
}

/** The Drive picker's selected identity. Legacy is a display-only value until
 * the operator chooses a stored drive; VFDs use their template id, or
 * `current` when the declared link names no shipped template. */
const DRIVE_LEGACY = 'legacy'
const DRIVE_CURRENT = 'vfd:current'
const DRIVE_MANUAL = 'manual'
const DRIVE_RELAY = 'relay'
const DRIVE_BOARD_PWM = 'board:pwm'
const DRIVE_BOARD_ANALOG = 'board:analog-0-10v'

function driveValue(
  definition: VfdDefinition | MachineSpindleLinkDefinition | null | undefined,
  storedDrive?: MachineSpindleDriveDefinition,
): string {
  if (storedDrive === undefined) return DRIVE_LEGACY
  if (storedDrive.kind === 'manual') return DRIVE_MANUAL
  if (storedDrive?.kind === 'relay') return DRIVE_RELAY
  if (storedDrive?.kind === 'board-speed') {
    return storedDrive.signal === 'pwm' ? DRIVE_BOARD_PWM : DRIVE_BOARD_ANALOG
  }
  if (definition === null || definition === undefined) return DRIVE_CURRENT
  return VFD_MODEL_TEMPLATES.some((template) => template.id === definition.id)
    ? `vfd:${definition.id}`
    : DRIVE_CURRENT
}

/** WO-1760 - one Drive control, backed by the one stored field. Legacy records
 * keep their derived word until the operator makes a choice. A VFD choice
 * still declares its separate inverter document through WO-1718's path.
 * WO-1723 preserves WO-1760's immediate draft edit, but only accepts it as
 * control authority after the existing link operation says it stored. */
export function SpindleDrivePicker({
  machineId, definition, disabled, storedDrive, legacyKind = 'none',
  newBoardDrive = newBoardSpindleDrive, onDriveChange, onDriveRefused, linkOnly = false,
}: {
  machineId: string | null
  definition: VfdDefinition | MachineSpindleLinkDefinition | null | undefined
  disabled: boolean
  storedDrive?: MachineSpindleDriveDefinition
  legacyKind?: SpindleDriveKind
  newBoardDrive?: (signal: 'pwm' | 'analog-0-10v') => MachineSpindleDriveDefinition
  onDriveChange?: (drive: MachineSpindleDriveDefinition | undefined) => void
  onDriveRefused?: (drive: MachineSpindleDriveDefinition | undefined) => void
  /** The New UI VFD link row: same operations, only None and supported inverter templates. */
  linkOnly?: boolean
}) {
  useText('control-screens-not-probing')
  const t = useText('ui2-machine-areas.wo3390')
  const committedValue = linkOnly
    ? definition ? driveValue(definition, { kind: 'modbus-vfd' }) : DRIVE_MANUAL
    : driveValue(definition, storedDrive)
  const [pendingValue, setPendingValue] = useState<string | null>(null)
  const changeSequence = useRef(0)
  const changeQueue = useRef<Promise<void>>(Promise.resolve())
  const acceptedDrive = useRef<MachineSpindleDriveDefinition | undefined>(storedDrive)
  // Drive and VFD link are two views of the same selection. A successful change in the
  // other picker must also become this picker's rollback value before its next request.
  useEffect(() => {
    if (pendingValue === null) acceptedDrive.current = storedDrive
  }, [pendingValue, storedDrive])
  const value = pendingValue ?? committedValue
  const shownKind = storedDrive === undefined ? legacyKind : storedSpindleDriveKind(storedDrive)
  const legacyLabel = SPINDLE_DRIVE_KIND_LABEL[shownKind]
  const boardPwmLabel = committedValue === DRIVE_LEGACY && shownKind === 'pwm-board'
    ? controlText('SpindleLinkSection.text080', { value1: String(SPINDLE_DRIVE_KIND_LABEL['board-pwm']) })
    : SPINDLE_DRIVE_KIND_LABEL['board-pwm']

  const requestDriveChange = (next: string): void => {
    let drive: MachineSpindleDriveDefinition
    let apply: () => Promise<{ stored: boolean }>
    if (next === DRIVE_MANUAL) {
      drive = { kind: 'manual' }
      apply = () => removeMachineVfdLink(machineId)
    } else if (next === DRIVE_RELAY) {
      drive = { kind: 'relay' }
      apply = () => removeMachineVfdLink(machineId)
    } else if (next === DRIVE_BOARD_PWM || next === DRIVE_BOARD_ANALOG) {
      drive = newBoardDrive(next === DRIVE_BOARD_PWM ? 'pwm' : 'analog-0-10v')
      apply = () => removeMachineVfdLink(machineId)
    } else if (next.startsWith('vfd:') && next !== DRIVE_CURRENT) {
      drive = { kind: 'modbus-vfd' }
      apply = () => declareMachineVfdLink(machineId, next.slice('vfd:'.length))
    } else {
      return
    }

    const sequence = ++changeSequence.current
    setPendingValue(next)
    onDriveChange?.(drive)
    const attempt = changeQueue.current.then(apply).then(
      (outcome) => {
        if (outcome.stored) {
          acceptedDrive.current = drive
        } else if (changeSequence.current === sequence) {
          onDriveChange?.(acceptedDrive.current)
          onDriveRefused?.(acceptedDrive.current)
        }
      },
      () => {
        if (changeSequence.current === sequence) {
          onDriveChange?.(acceptedDrive.current)
          onDriveRefused?.(acceptedDrive.current)
        }
      },
    )
    changeQueue.current = attempt
    void attempt.then(() => {
      if (changeSequence.current === sequence) setPendingValue(null)
    })
  }

  return (
    <label
      data-testid={linkOnly ? undefined : 'machine-def-vfd-drive'}
      style={{
        display: 'contents',
        fontSize: 'var(--font-size-sm)', color: 'var(--text-muted)',
      }}
    >
      <select
        data-wired=""
        className="mform-select"
        aria-label={linkOnly ? t('vfdLink') : controlText('SpindleLinkSection.text081')}
        data-testid={linkOnly ? 'machine-def-area-spindle-vfd-link' : 'machine-def-area-spindle-drive-value'}
        value={value}
        disabled={disabled}
        aria-disabled={disabled}
        onChange={(event) => {
          const next = event.target.value
          if (next === value) return
          requestDriveChange(next)
        }}
      >
        {!linkOnly && value === DRIVE_LEGACY && (
          <option value={DRIVE_LEGACY}>{legacyLabel}</option>
        )}
        <option value={DRIVE_MANUAL}>{linkOnly ? t('vfdLinkNone') : SPINDLE_DRIVE_KIND_LABEL.manual}</option>
        {!linkOnly && <>
          <option value={DRIVE_BOARD_PWM}>{boardPwmLabel}</option>
          <option value={DRIVE_BOARD_ANALOG}>{SPINDLE_DRIVE_KIND_LABEL['board-analog']}</option>
          <option value={DRIVE_RELAY}>{SPINDLE_DRIVE_KIND_LABEL.relay}</option>
        </>}
        {value === DRIVE_CURRENT && (
          <option value={DRIVE_CURRENT}>
            {linkOnly ? definition?.name : controlText('SpindleLinkSection.text083', { value1: String(vfdText(definition?.name) ?? controlText('SpindleLinkSection.text082')) })}
          </option>
        )}
        {VFD_MODEL_TEMPLATES.map((template) => (
          <option key={template.id} value={`vfd:${template.id}`}>
            {linkOnly ? template.label : controlText('SpindleLinkSection.text084', { value1: String(template.label) })}
          </option>
        ))}
      </select>
    </label>
  )
}

/** Port, baud (serial only) and inverter name, for a summary line that shows
 *  something without opening the full section (WO-1691's collapsed VFD
 *  link). Whichever transport the document names, in the document's own
 *  words - a TCP inverter's "port" is `host:tcpPort`, not an empty COM box. */
export function vfdLinkSummary(definition: VfdDefinition | MachineSpindleLinkDefinition): {
  port: string | null
  baud: string | null
  name: string | null
} {
  const port = definition.link.transport === 'tcp'
    ? (vfdText(definition.link.host) !== null && vfdText(definition.link.tcpPort) !== null
      ? `${definition.link.host}:${definition.link.tcpPort}`
      : null)
    : vfdText(definition.link.port)
  const baud = definition.link.transport === 'tcp' ? null : vfdText(definition.link.baud)
  return { port, baud, name: vfdText(definition.name) }
}

export function SpindleLinkSection({
  link, foreign, stored, storedIsStated, edit, machineId, showDrive = true, fieldRows = false,
}: {
  link: VfdPortLinkState
  foreign: boolean
  /** What to CALL the machine the bridge was started for - its library name,
   *  or its id when the library has no entry, or null when the connection
   *  named no machine at all. Only read when `foreign`. */
  otherMachine: string | null
  stored: MachineSpindleLinkDefinition | null | undefined
  storedIsStated: boolean
  edit: VfdEditContext
  /** The machine whose definition this is. Absent means the Control
   *  machine, which is the record the Definition page edits. */
  machineId?: string
  /** The Drive picker. The Spindle area (WO-1691) carries it; the temporary
   *  Legacy tab keeps the page exactly as it stood (WO-1687) and does not. */
  showDrive?: boolean
  fieldRows?: boolean
}) {
  useText('control-screens-not-probing')
  const areaText = useText('ui2-machine-areas.wo3390')
  const owner = machineId ?? null
  const definition = resolvedSpindleLink({ link, foreign, stored, storedIsStated })
  const applied = definition !== null && definition !== undefined
    && link.machineId !== null && !foreign && link.applied !== null
    && vfdOperationalSignature(link.applied) === vfdOperationalSignature(definition)
  return (
    <VfdFieldLayout.Provider value={fieldRows}>
    <div data-testid="machine-def-panel-vfd-link" className={fieldRows ? 'ui2-machine-vfd-fields ui2-machine-rows' : undefined} style={fieldRows ? undefined : { marginBottom: 14 }}>
      <VfdHeading
        title={controlText('SpindleLinkSection.text085')}
        summary="This machine's editable inverter definition"
        testId="machine-def-panel-vfd-link-head"
      />
      {!fieldRows && <div
        data-testid="machine-def-panel-vfd-link-boundary"
        style={{ fontSize: 'var(--font-size-sm)', color: 'var(--text-muted)', marginBottom: 8 }}
      >{controlText('SpindleLinkSection.text086')}</div>}

      {showDrive && (
        <SpindleDrivePicker machineId={owner} definition={definition} disabled={edit.disabled} />
      )}

      {definition === null || definition === undefined ? (fieldRows ? null : (
        <div
          data-testid="machine-def-panel-vfd-link-absent"
          style={{ fontSize: 'var(--font-size-sm)', color: 'var(--text-muted)' }}
        >
          {showDrive
            ? controlText('SpindleLinkSection.text087')
              + controlText('SpindleLinkSection.text088')
            : controlText('SpindleLinkSection.text089')}
        </div>
      )) : (
        <>
          {!fieldRows && <div data-testid="machine-def-panel-vfd-apply-state" style={{ display: 'flex', gap: 16 }}>
            <VfdReadout
              label={controlText('SpindleLinkSection.text090')}
              value={applied ? 'yes' : 'no'}
              testId="machine-def-vfd-applied"
            />
          </div>}
          <div
            data-testid="machine-def-vfd-direction-inverted"
            data-wired=""
            style={{
              display: 'flex', alignItems: 'center', marginTop: 10,
              fontSize: 'var(--font-size-sm)', color: 'var(--text-muted)',
            }}
          >
            <VfdDirectionRow fieldRows={fieldRows}>
              <Toggle
              on={'directionInverted' in definition && definition.directionInverted === true}
              label={fieldRows ? '' : controlText('SpindleLinkSection.text093')}
              ariaLabel={controlText('SpindleLinkSection.text092')}
              availability={edit.disabled ? { ready: false, reason: 'control-screens-not-probing:SpindleLinkSection.directionLocked' } : undefined}
              onChange={(on) => edit.onDirectionChange(on)}
            />
            </VfdDirectionRow>
          </div>
          <VfdRows
            title={controlText('SpindleLinkSection.text094')}
            summary="Which definition the bridge is running, and where it came from"
            testId="machine-def-panel-vfd-identity"
            slug="identity"
            rows={[
              ['name', vfdText(definition.name), ['name']],
              ...(!fieldRows ? [
                ['id', vfdText(definition.id), ['id']],
                ['provenance', vfdText(definition.provenance?.kind)],
                ['source', vfdText(definition.provenance?.source)],
                ['schema version', vfdText(definition.schemaVersion)],
              ] as VfdRow[] : []),
              ['up-to-speed tolerance (rpm)', vfdText(definition.upToSpeedToleranceRpm), ['upToSpeedToleranceRpm']],
            ]}
            edit={edit}
          />
          <VfdLinkBlock
            key={owner ?? ''}
            machineId={owner}
            definition={definition}
            edit={edit}
          />
          <VfdRows
            title={controlText('SpindleLinkSection.text095')}
            summary="Function codes, and which half of a two-register value goes first"
            testId="machine-def-panel-vfd-protocol"
            slug="protocol"
            rows={vfdProtocolRows(definition)}
            edit={edit}
          />

          <div data-testid="machine-def-panel-vfd-registers" style={{ marginTop: 10 }}>
            <VfdHeading
              title={controlText('SpindleLinkSection.text096')}
              summary={
                'Where each value lives on the inverter, how many registers it spans '
                + '(the setpoint is 1 for a 16-bit drive, 2 for a 32-bit one) and how the '
                + 'setpoint is scaled'
              }
              testId="machine-def-panel-vfd-registers-head"
            />
            <div style={{ overflowX: 'auto', paddingBottom: 2 }}>
              <VfdTable label={controlText('SpindleLinkSection.text096')}
                className="mform-axis-table"
                data-testid="machine-def-panel-vfd-register-table"
                style={{ width: 'max-content', minWidth: '100%' }}
              >
                <thead>
                  <tr>
                    <th>{controlText('SpindleLinkSection.text097')}</th><th>{controlText('SpindleLinkSection.text098')}</th><th>{controlText('SpindleLinkSection.text099')}</th>
                    <th>{controlText('SpindleLinkSection.text100')}</th><th>{controlText('SpindleLinkSection.text101')}</th><th>{controlText('SpindleLinkSection.text102')}</th><th>{controlText('SpindleLinkSection.text103')}</th>
                  </tr>
                </thead>
                <tbody>
                  {[
                    ...VFD_REGISTER_ROLES,
                    // WO-1735: an optional role appears when the document
                    // states it, and simply is not a row when it does not -
                    // never an empty row claiming a register with no address.
                    ...VFD_OPTIONAL_REGISTER_ROLES.filter((role) => definition.registers?.[role] !== undefined),
                  ].map((role) => {
                    return (
                      <tr key={role} data-testid={`machine-def-panel-vfd-register-row-${role}`}>
                        <td>{role}</td>
                        {vfdRegisterRows(definition, role).map(([column, value, path]) => (
                          <td key={column}>
                            <VfdReadout
                              label=""
                              value={value}
                              path={value === null ? undefined : path}
                              edit={edit}
                              testId={`machine-def-vfd-register-${role}-${column}`}
                            />
                          </td>
                        ))}
                      </tr>
                    )
                  })}
                </tbody>
              </VfdTable>
            </div>
          </div>

          <VfdRunStateValues
            key={`${owner ?? ''}:${definition.id}`}
            machineId={owner}
            definition={definition}
            edit={edit}
          />

          <VfdFaultCodeRegisterSection
            key={`fault:${owner ?? ''}:${definition.id}`}
            machineId={owner}
            definition={definition}
            edit={edit}
          />

          <VfdRows
            title={controlText('SpindleLinkSection.text104')}
            summary="What the bridge writes to run and to stop"
            testId="machine-def-panel-vfd-commands"
            slug="command"
            rows={definition.commands ? vfdCommandRows(definition.commands) : []}
            edit={edit}
          />

          {(definition.resetSequence?.length ?? 0) > 0 && (
            <VfdRows
              title={controlText('SpindleLinkSection.text105')}
              summary="What clearing a fault writes, and how long it waits between steps"
              testId="machine-def-panel-vfd-reset"
              slug="reset"
              rows={definition.resetSequence.flatMap((step, index): VfdRow[] => [
                [`step ${index + 1} command`, vfdText(step.command), ['resetSequence', index, 'command']],
                [`step ${index + 1} wait (ms)`, vfdText(step.delayMsAfter), ['resetSequence', index, 'delayMsAfter']],
              ])}
              edit={edit}
            />
          )}

          <div data-testid="machine-def-panel-vfd-status" style={{ marginTop: 10 }}>
            <VfdHeading
              title={controlText('SpindleLinkSection.text106')}
              summary="Which words of the status block become which reading"
              testId="machine-def-panel-vfd-status-head"
            />
            <div style={{ overflowX: 'auto', paddingBottom: 2 }}>
              <VfdTable label={controlText('SpindleLinkSection.text106')}
                className="mform-axis-table"
                data-testid="machine-def-panel-vfd-status-table"
                style={{ width: 'max-content', minWidth: '100%' }}
              >
                <thead>
                  <tr><th>{controlText('SpindleLinkSection.text107')}</th><th>{controlText('SpindleLinkSection.text108')}</th><th>{controlText('SpindleLinkSection.text109')}</th><th>{controlText('SpindleLinkSection.text110')}</th></tr>
                </thead>
                <tbody>
                  {(definition.status ?? []).map((field) => (
                    <tr
                      key={field.name}
                      data-testid={`machine-def-panel-vfd-status-row-${field.name}`}
                    >
                      <td>
                        <VfdReadout
                          label="" value={vfdText(field.name)}
                          testId={`machine-def-vfd-status-${field.name}-name`}
                          path={['status', definition.status.indexOf(field), 'name']}
                          edit={edit}
                        />
                      </td>
                      {([
                        ['source', vfdText(field.source), ['status', definition.status.indexOf(field), 'source']],
                        // A DERIVED field has no word offset, and this is the
                        // one place that difference is visible: Operator's `power`
                        // is `field.volts * field.amps` and reads no register
                        // at all. `offset` is absent from its document, so the
                        // cell is empty rather than a 0 that would say it
                        // reads the first word.
                        ['offset', field.source === 'register' ? vfdText(field.offset) : null, ['status', definition.status.indexOf(field), 'offset']],
                        ['scale', vfdText(field.scale), ['status', definition.status.indexOf(field), 'scale']],
                      ] as VfdRow[]).map(([column, value, path]) => (
                        <td key={column}>
                          <VfdReadout
                            label=""
                              value={value}
                              path={value === null ? undefined : path}
                              edit={edit}
                            testId={`machine-def-vfd-status-${field.name}-${column}`}
                          />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </VfdTable>
            </div>
          </div>

          <VfdRows
            title={controlText('SpindleLinkSection.text111')}
            summary="What counts as a fault, and the named numbers the scales may use"
            testId="machine-def-panel-vfd-fault"
            slug="fault"
            rows={[
              ['fault rule', definition.fault ? vfdText(definition.fault.kind) : null, ['fault', 'kind']],
              ...(definition.fault?.kind === 'equals'
                ? [['fault value', vfdText(definition.fault.value), ['fault', 'value']] as VfdRow]
                : definition.fault?.kind === 'mask'
                  ? [['fault mask', vfdText(definition.fault.mask), ['fault', 'mask']] as VfdRow]
                  : []),
              ...Object.entries(definition.constants ?? {})
                .map(([name, value]): VfdRow => [
                  fieldRows && name === 'maxRpm' && vfdMaximumIsCalibration(definition) ? areaText('vfdSpeedScaleReference') : name,
                  vfdText(value),
                  fieldRows && name === 'maxRpm' && !vfdMaximumIsCalibration(definition) ? undefined : ['constants', name],
                ]),
            ]}
            edit={edit}
          />

          <VfdRequiredParameters machineId={owner} definition={definition} edit={edit} />

          {vfdText(definition.notes) !== null && (
            <div data-testid="machine-def-panel-vfd-notes" style={{ marginTop: 10 }}>
              <VfdHeading
                title={controlText('SpindleLinkSection.text112')}
                summary="What the definition's author wrote about this inverter"
                testId="machine-def-panel-vfd-notes-head"
              />
              <VfdReadout
                label={fieldRows ? controlText('SpindleLinkSection.text112') : ''} value={vfdText(definition.notes)} testId="machine-def-vfd-notes"
                path={['notes']} edit={edit}
              />
            </div>
          )}
        </>
      )}
    </div>
    </VfdFieldLayout.Provider>
  )
}

function VfdDirectionRow({ fieldRows, children }: { fieldRows: boolean; children: import('react').ReactNode }) {
  return fieldRows ? <PropRow label={controlText('SpindleLinkSection.text093')}>{children}</PropRow> : children
}
