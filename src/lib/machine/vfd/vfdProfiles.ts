// WO-3390: read-only starting data. No I/O and no commissioning claims.
import { HUANYANG_GT } from './huanyangGt'
import { VFD_DEFINITION_FORMAT, VFD_DEFINITION_SCHEMA_VERSION, type VfdDefinition, type VfdRunStateValue } from './vfdDefinition'

export interface VfdProfile {
  id: string
  name: string
  verifiedOnHardware: boolean
  sources: readonly string[]
  definition: VfdDefinition
}

const GS10_MANUAL = 'https://cdn.automationdirect.com/static/manuals/gs10m/gs10usermanual.pdf'
const GS20_MANUAL = 'https://cdn.automationdirect.com/static/manuals/gs20m/ch5.pdf'
const EM61_MANUAL = 'https://www.delixidrive.com/index.php?c=file&id=d86ea612dec96096c5e0fcc8dd42ab6d&m=down&s=api'
const H100_MANUAL = 'https://d2v0huudrf11kh.cloudfront.net/vevor-center-goods/H100manualV1.8_1662430049189.pdf'

/** Timing and RPM conversion are editable app starting choices, not factory facts.
 *  60 RPM/Hz assumes a two-pole motor. Set this from the motor nameplate. */
function startingDefinition(id: string, name: string, source: string): VfdDefinition {
  return {
    format: VFD_DEFINITION_FORMAT, schemaVersion: VFD_DEFINITION_SCHEMA_VERSION,
    id, name, provenance: { kind: 'factory', source },
    link: { transport: 'rtu', port: typeof navigator !== 'undefined' && /linux/i.test(navigator.platform) ? '/dev/ttyUSB0' : 'COM3',
      baud: 9600, dataBits: 8, parity: 'none', stopBits: 1, rs485: 'two-wire', slaveAddress: 1,
      pollIntervalMs: 200, retryCount: 1, timeoutMs: 500 },
    protocol: { readFunction: 3, writeFunction: 6, wordOrder: 'high-first' },
    registers: { command: { address: 0, count: 1 },
      setpoint: { address: 0, count: 1, scale: 'set.rpm * 100 / vfd.rpmPerHz', encode: { round: 'nearest', min: 0, max: 6000 } },
      runState: { address: 0, count: 1, values: [] }, status: { address: 0, count: 1 } },
    commands: { style: 'value', values: { stop: 0 } }, resetSequence: [], status: [],
    fault: { kind: 'nonZero' }, constants: { rpmPerHz: 60, maxRpm: 3600 },
    upToSpeedToleranceRpm: 30, requiredParameters: [],
    notes: 'Starting settings only. Match the motor nameplate, maximum frequency, serial port and keypad parameters before commissioning. Timing and RPM/Hz are editable app defaults.',
  }
}

function automationDirect(id: string, name: string, source: string, baud: number, parity: 'none' | 'odd', stopBits: 1 | 2): VfdProfile {
  const d = startingDefinition(id, name, source)
  // GS10 ch5 pp5-1,5-5..5-7; GS20 ch5 pp5-1,5-7..5-8: RTU framing,
  // address 1; 0x2000 command (bits0..1 run/stop, bits4..5 direction),
  // 0x2001 reference and 0x2103 feedback in 0.01 Hz; 0x2100 low byte fault.
  d.link = { ...d.link, baud, parity, stopBits } as typeof d.link
  d.registers.command.address = 0x2000
  d.registers.setpoint.address = 0x2001
  d.registers.runState.address = 0x2101
  // Standard serial-control source bits8/10 must be set by P00.20/P00.21.
  // Enumerate the documented jog/direction/lock/copy flags because today's
  // bridge accepts exact words, not a masked run-state table. Deceleration
  // and standby remain conservatively running until operation bits are 00.
  const values: VfdRunStateValue[] = []
  for (const flags of [0, 0x800, 0x1000, 0x1800]) {
    for (let low = 0; low < 32; low++) {
      values.push({ value: 0x500 | flags | low, meaning: (low & 3) === 0 ? 'stopped' : 'running' })
    }
  }
  d.registers.runState.values = values
  d.registers.status = { address: 0x2103, count: 1 }
  d.registers.faultCode = { address: 0x2100, count: 1, rule: { kind: 'mask', mask: 0xff } }
  d.commands = { style: 'value', values: { runCw: 0x12, runCcw: 0x22, stop: 1 } }
  d.status = [{ name: 'frequencyHz', source: 'register', offset: 0, scale: 'raw.value / 100' },
    { name: 'actualRpm', source: 'derived', scale: 'field.frequencyHz * vfd.rpmPerHz' }]
  // GS10 ch4 pp4-3,4-188; GS20 ch4 Group00 and ch5 p5-1.
  d.requiredParameters = [
    { parameter: 'P00.20', value: '1', why: 'RS-485 frequency reference; use AUTO/REMOTE mode.' },
    { parameter: 'P00.21', value: '2', why: 'RS-485 operation commands; use AUTO/REMOTE mode.' },
    { parameter: 'P09.00', value: '1', why: 'Slave address; match the link.' },
    { parameter: 'P09.01', value: String(baud / 1000), why: 'Baud rate in kbps; match the link.' },
    { parameter: 'P09.04', value: id === 'automationdirect-gs10' ? '13' : '15', why: 'RTU framing; GS10 8-N-2, GS20 8-O-1.' },
    { parameter: 'P09.02', value: '1', why: 'Suggested starting choice: fault and ramp to stop on communication loss.' },
    { parameter: 'P09.03', value: '2.0', why: 'Suggested starting choice: enable communication timeout in seconds; verify at commissioning.' },
  ]
  return { id, name, verifiedOnHardware: false, sources: [source], definition: d }
}

function delixi(): VfdProfile {
  const d = startingDefinition('delixi-em61', 'Delixi EM61', EM61_MANUAL)
  // EM60/EM61 manual pp188,193..195: factory 9600,8-N-2,address1;
  // A000 commands 1 CW,2 CCW,6 ramp stop,7 reset; A001 0..10000 =
  // 0..100% of P0.0.07. B000 states 1 CW,2 CCW,3 stop; B001 fault.
  d.link = { ...d.link, stopBits: 2 } as typeof d.link
  d.constants = { rpmPerHz: 60, maxRpm: 3000 }
  d.registers.command.address = 0xa000
  d.registers.setpoint = { address: 0xa001, count: 1, scale: 'set.rpm * 10000 / vfd.maxRpm', encode: { round: 'nearest', min: 0, max: 10000 } }
  d.registers.runState = { address: 0xb000, count: 1, values: [{ value: 1, meaning: 'runningForward' }, { value: 2, meaning: 'runningReverse' }, { value: 3, meaning: 'stopped' }] }
  d.registers.faultCode = { address: 0xb001, count: 1, rule: { kind: 'nonZero' } }
  // pp63,195: P9.0.00 at 9000H, output frequency in 0.01 Hz.
  d.registers.status = { address: 0x9000, count: 1 }
  d.commands = { style: 'value', values: { runCw: 1, runCcw: 2, stop: 6, resetFault: 7 } }
  d.status = [{ name: 'frequencyHz', source: 'register', offset: 0, scale: 'raw.value / 100' },
    { name: 'actualRpm', source: 'derived', scale: 'field.frequencyHz * vfd.rpmPerHz' }]
  // pp66..68 and188. P0.0.07 factory50 Hz sets the percent-reference base.
  d.requiredParameters = [
    { parameter: 'P0.0.03', value: '2', why: 'Communication run/stop control.' },
    { parameter: 'P0.0.04', value: '9', why: 'Communication frequency reference.' },
    { parameter: 'P0.0.07', value: '50.00', why: 'Maximum frequency in Hz; set maxRpm and rpmPerHz to match the motor.' },
    { parameter: 'P4.1.00', value: '3', why: '9600 baud; match the link.' },
    { parameter: 'P4.1.01', value: '0', why: '8-N-2 framing; match the link.' },
    { parameter: 'P4.1.02', value: '1', why: 'Slave address; match the link.' },
    { parameter: 'P4.1.05', value: '1', why: 'Standard Modbus RTU.' },
    { parameter: 'P4.1.06', value: '0', why: 'Enable communication replies.' },
    { parameter: 'P4.1.04', value: '2.0', why: 'Suggested communication timeout in seconds.' },
    { parameter: 'P4.1.07', value: '1', why: 'Suggested stop on communication error; verify at commissioning.' },
  ]
  return { id: d.id, name: d.name, verifiedOnHardware: false, sources: [EM61_MANUAL], definition: d }
}

function h100(): VfdProfile {
  const d = startingDefinition('vevor-h100', 'VEVOR H100', H100_MANUAL)
  // Manufacturer H100 V1.8 pp79,82..86: 19200,8-N-1,address1;
  // holding0200 maps command bits0..7 to coils0048..004F (run,forward,
  // reverse,stop); 0201 reference is 0.1Hz. 0210 mirrors state coils0000..000F;
  // 0220..022D mirror input0000..000D, including frequency and fault000A.
  d.link = { ...d.link, baud: 19200 } as typeof d.link
  d.registers.command.address = 0x0200
  d.registers.setpoint = { address: 0x0201, count: 1, scale: 'set.rpm * 10 / vfd.rpmPerHz', encode: { round: 'nearest', min: 0, max: 500 } }
  d.registers.runState = { address: 0x0210, count: 1,
    values: Array.from({ length: 256 }, (_, value) => ({ value, meaning: value & 0x09 ? 'running' : 'stopped' })) }
  d.registers.status = { address: 0x0220, count: 1 }
  d.registers.faultCode = { address: 0x022a, count: 1, rule: { kind: 'nonZero' } }
  d.commands = { style: 'value', values: { runCw: 3, runCcw: 5, stop: 8 } }
  d.constants = { rpmPerHz: 60, maxRpm: 3000 }
  d.status = [{ name: 'frequencyHz', source: 'register', offset: 0, scale: 'raw.value / 10' },
    { name: 'actualRpm', source: 'derived', scale: 'field.frequencyHz * vfd.rpmPerHz' }]
  // pp36,79; the 50Hz clamp is a conservative editable starting choice.
  d.requiredParameters = [
    { parameter: 'F001', value: '2', why: 'Run control from the communication port.' },
    { parameter: 'F002', value: '2', why: 'Frequency reference from the communication port.' },
    { parameter: 'F163', value: '1', why: 'Slave address; match the link.' },
    { parameter: 'F164', value: '2', why: '19200 baud; match the link.' },
    { parameter: 'F165', value: '3', why: 'Modbus RTU 8-N-1; match the link.' },
    { parameter: 'F169', value: '0', why: 'Reference register 0201 uses one decimal place (0.1 Hz); manual p80.' },
  ]
  return { id: d.id, name: d.name, verifiedOnHardware: false, sources: [H100_MANUAL,
    'https://github.com/grblHAL/Plugins_spindle/blob/master/vfd/h100.c'], definition: d }
}

function v70(): VfdProfile {
  // V70 manufacturer manual pp67..74 documents the same holding-register
  // command/state/feedback map as H100, but F169 selects the protocol.
  // The LinuxCNC author's configuration identifies the H100/V70 family:
  // https://forum.linuxcnc.org/24-hal-components/38733-vfdmod-an-easy-vfd-control-over-modbus-rtu?start=100
  const source = 'https://www.omc-stepperonline.com/download/VFD%20manual%20datasheet.pdf'
  const profile = h100()
  const definition = structuredClone(profile.definition)
  definition.id = 'vevor-v70'; definition.name = 'VEVOR V70'
  definition.provenance = { kind: 'factory', source }
  definition.requiredParameters = definition.requiredParameters.map(row => row.parameter === 'F169'
    ? { parameter: 'F169', value: '0', why: 'Standard Modbus protocol (not the proprietary V70 protocol); V70 manual p68.' } : row)
  definition.notes += ' For the F001/F002/F163-F169 V70 family only; match the keypad parameter names to the linked V70 manual.'
  return { id: definition.id, name: definition.name, definition, verifiedOnHardware: false,
    sources: [source, 'https://forum.linuxcnc.org/24-hal-components/38733-vfdmod-an-easy-vfd-control-over-modbus-rtu?start=100'] }
}

// GT values are imported, never reconstructed. Hardware evidence is profile
// metadata, independent of the machine definition settings.
function readOnlyProfile(profile: VfdProfile): VfdProfile {
  const copy = structuredClone(profile)
  const freeze = (value: unknown): void => {
    if (value && typeof value === 'object') {
      for (const item of Object.values(value)) freeze(item)
      Object.freeze(value)
    }
  }
  freeze(copy)
  return copy
}

export const BUILT_IN_VFD_PROFILES: readonly VfdProfile[] = Object.freeze([
  { id: HUANYANG_GT.id, name: HUANYANG_GT.name, verifiedOnHardware: true,
    sources: ['https://github.com/LinuxCNC/linuxcnc/blob/master/src/hal/user_comps/hy_gt_vfd.c'], definition: HUANYANG_GT },
  delixi(),
  h100(),
  v70(),
  automationDirect('automationdirect-gs10', 'AutomationDirect GS10', GS10_MANUAL, 38400, 'none', 2),
  automationDirect('automationdirect-gs20', 'AutomationDirect GS20', GS20_MANUAL, 9600, 'odd', 1),
].map(readOnlyProfile))

