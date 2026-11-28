// Owner 11-24, P3-19: one stored fact, shared by every machine lens.
import { beforeAll, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { scanMachineSettingReaders } from './machineSettingReaderGuard.p3-19'
import ts from 'typescript'
import { adoptMachineDocument, useCamStore } from '../../store'
import {
  createDefaultControllerDefinition, LIENCAM_SAFE_Z_KEY, UCCNC_SAFE_Z_KEY,
  machineAxisFeedLimits, machineControllerDefinition, machineHomeConvention, machineHasNoHomeSwitches, withMachineReferencePosition,
  machineReferencePositions, machineSafeZ, machineTravel, machineVelocityCaps, reconciledMachineCoolant, controllerSettingNumber,
  machineVacuumCapability, withControllerSetting, withMachineSafeZ, withMachineAxisFeedLimit, withMachineHomeEnd, type MachineConfig,
} from '../../types'
import { machineRecord } from '../../kernel/world/machine'
import { cloneGrblSettings, recordGrblSettings } from '../../lib/machine/grbl/settings'
import { previewLocalUccncProfile } from '../../lib/machine/uccncProfileImport'
import { projectOperationFingerprint } from '../../lib/cam/generationFingerprint'
import { makeOp, makeTool, makeWcs, makeStock, stampGenerationCurrent } from '../post/helpers'
import { withMachineTravelEdited } from '../../lib/machine/axisSoftLimitEdit'
import { resolveMachineOutputWord } from '../../lib/machine/machineOutputs'
import { exportUccncProfile } from '../../lib/machine/uccncProfileExport'
import { buildSettingsIndex } from '../../lib/machine/settingsIndex'
import { tileFacts, type TileWords } from '../../ui2/machine/overviewTiles'

const profile = (): MachineConfig => JSON.parse(readFileSync('docs/machine/profiles/LienCNCV2.machine.json', 'utf8'))
const words: TileWords = {
  notSet: '-', notWired: '-', none: '-', cw: 'CW', ccw: 'CCW', vfd: 'VFD', relay: 'Relay',
  controllerOutput: 'Output', byName: 'Name', homingOrder: v => v.join(' '), faults: String,
}
const bypasses: Record<string, string[]> = {}

// Resolve symbols, rather than matching a list of today's filenames: a newly
// introduced reader, alias, optional access or destructuring is checked too.
beforeAll(() => {
  const config = ts.readConfigFile('tsconfig.app.json', ts.sys.readFile)
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, '.')
  const program = ts.createProgram(parsed.fileNames.filter(f => !f.replace(/\\/g, '/').includes('/tests/')), parsed.options)
  const scan = scanMachineSettingReaders(program, process.cwd())
  expect(scan.visited).toContain('src/lib/machine/overviewFacts.ts')
  expect(scan.visited.length).toBeGreaterThan(100)
  Object.assign(bypasses, scan.bypasses)
}, 120_000)

it('travel uses the definition span everywhere and persists no stale flat axis', () => {
  const before = profile()
  expect(before.travel?.z).toBe(129.2)
  const saved = adoptMachineDocument(before)
  expect(saved.travel).toBeUndefined()
  expect(machineTravel(saved)).toEqual({ x: 738, y: 724.5, z: 129.1 })
  expect(machineRecord(saved).travel.z).toBe(129.1)
  const preview = previewLocalUccncProfile(before, 'profile.pro', readFileSync('docs/machine/profiles/LienCNCV2.pro', 'utf8'))
  expect(preview.travel?.z).toBe(129.2) // This older .pro has Z limits -0.1..129.1.
  expect(preview.changes.find(row => row.key === 'travel.z')).toMatchObject({ before: '129.1', after: '129.2', changed: true })
  const operation = makeOp(), tool = makeTool()
  const setup = { id: 'p3-19', name: 'Setup', wcs: makeWcs(), stock: makeStock(), operations: [operation], notes: '' }
  const project = { ...useCamStore.getInitialState().project, machine: before, setups: [setup], activeSetupId: setup.id, toolLibrary: [tool] }
  stampGenerationCurrent(project, setup, operation, tool)
  expect(projectOperationFingerprint({ ...project, machine: saved }, setup, operation, operation.resolvedHeights!, tool)).toBe(operation.generationFingerprint)
  expect(tileFacts(saved, 'machine', words, 0)[0].value).toContain('129.1')
  expect(machineTravel(adoptMachineDocument(JSON.parse(JSON.stringify(saved)))).z).toBe(129.1)
  const area = profile()
  Object.assign(area.controllerDefinition!.axes.find(a => a.axis === 'Z')!, { travelMin: 0, travelMax: 129.1 })
  const edited = withMachineTravelEdited(area, 'z', 0, 129)
  expect(machineTravel(edited).z).toBe(129)
  expect(edited.controllerDefinition!.axes.find(a => a.axis === 'Z')!.softLimitMax).toBe(129.1)
  expect(edited.controllerDefinition!.homing.perAxis.Z!.homingValue).toBe(128.9)
  expect(bypasses.travel ?? []).toEqual([])
})

it('home direction and coordinate keep only the stated definition value', () => {
  const before = profile()
  before.homeConvention = Object.fromEntries(['x', 'y', 'z'].map(a => [a, { homesToward: 'min', machineZeroAt: 'max' }]))
  const saved = adoptMachineDocument(before)
  expect(saved.homeConvention).toBeUndefined()
  expect(machineHomeConvention(saved)?.z).toEqual({ homesToward: 'max', homePositionMm: 128.9 })
  expect(saved.controllerDefinition?.homing.perAxis.Z?.homingValue).toBe(128.9)
  const grbl = adoptMachineDocument({ ...before, controller: 'grbl', grblSettings: undefined })
  expect(grbl.homeConvention?.z).not.toHaveProperty('machineZeroAt')
  expect(grbl.controllerDefinition?.homing.perAxis.Z).not.toHaveProperty('homingValue')
  expect(machineControllerDefinition(grbl)?.homing.perAxis.Z?.homingValue).toBe(0)
  expect(bypasses.homeConvention ?? []).toEqual([])
})

it('safe Z removes both losing copies and clearing never exposes an old fallback', () => {
  const before = profile()
  before.safeZMachine = 15
  before.controllerDefinition!.settings = withControllerSetting(
    withControllerSetting(before.controllerDefinition!.settings, 'uccnc', UCCNC_SAFE_Z_KEY, { kind: 'number', value: 30 }),
    'uccnc', LIENCAM_SAFE_Z_KEY, { kind: 'number', value: 90 },
  )
  before.controllerDefinition!.settings!.find(s => s.key === UCCNC_SAFE_Z_KEY)!.key = 'generalsettings.safez'
  before.controllerDefinition!.settings!.push({ controller: 'uccnc', key: LIENCAM_SAFE_Z_KEY.toUpperCase(), value: { kind: 'number', value: 77 } })
  const saved = adoptMachineDocument(before)
  expect(saved.controllerDefinition!.settings!.filter(s => s.key.toLowerCase() === LIENCAM_SAFE_Z_KEY.toLowerCase())).toHaveLength(1)
  expect(machineSafeZ(saved)).toEqual({ z: 90, from: 'app' })
  expect(buildSettingsIndex(saved).find(r => r.key === UCCNC_SAFE_Z_KEY)?.value).toBe('90')
  expect(exportUccncProfile(saved.controllerDefinition).text).toContain('SafeZ=90')
  expect(saved.safeZMachine).toBeUndefined()
  expect(saved.controllerDefinition?.settings?.some(s => s.key.toLowerCase() === UCCNC_SAFE_Z_KEY.toLowerCase())).toBe(false)
  const edited = adoptMachineDocument(withMachineSafeZ(saved, 95))
  expect(machineSafeZ(edited)?.z).toBe(95)
  const cleared = adoptMachineDocument(JSON.parse(JSON.stringify(withMachineSafeZ(edited, null))))
  expect(machineSafeZ(cleared)).toBeNull()
  expect(cleared.safeZMachine).toBeUndefined()
  const standalone = { ...profile(), id: 'p3-19-clear-safe-z', controllerDefinition: undefined, safeZMachine: -3 }
  useCamStore.getState().addMachineToLibrary(standalone)
  useCamStore.getState().updateMachineInLibrary(standalone.id, withMachineSafeZ(standalone, null))
  expect(machineSafeZ(useCamStore.getState().machineLibrary.find(m => m.id === standalone.id))).toBeNull()
  expect(bypasses.safeZMachine ?? []).toEqual([])
})

it('axis rapid limits have one stored ceiling while cutting feed remains independent', () => {
  const before = profile()
  before.axisLimits = { x: { maxCutting: 600, maxRapid: 999 }, y: { maxCutting: 600, maxRapid: 999 }, z: { maxCutting: 200, maxRapid: 999 } }
  const saved = adoptMachineDocument(before)
  expect(Object.values(saved.axisLimits!).every(a => a.maxRapid === undefined)).toBe(true)
  expect(machineAxisFeedLimits(saved).z).toEqual({ maxCutting: 200, maxRapid: 8000 })
  saved.controllerDefinition!.axes.find(a => a.axis === 'Z')!.maxVelocity = 7000
  expect(machineVelocityCaps(adoptMachineDocument(saved)).z).toBe(7000)
  expect(bypasses.axisLimits ?? []).toEqual([])
})

it('position macros and listed vacuum outputs discard their masked fallback copies', () => {
  const before = profile()
  before.coolantCapability = { ...before.coolantCapability, vacuum: { onCode: 'M10' } }
  const positions = machineReferencePositions(before)
  const vacuum = machineVacuumCapability(before)
  const saved = adoptMachineDocument(before)
  expect(saved.referencePositions).toBeUndefined()
  expect(saved.coolantCapability?.vacuum).toBeUndefined()
  expect(machineReferencePositions(saved)).toEqual(positions)
  const edited = withMachineReferencePosition(saved, 1, { ...positions![1]!, x: 737 })
  expect(edited.referencePositions).toBeUndefined()
  expect(machineReferencePositions(edited)?.[1]?.x).toBe(737)
  expect(machineVacuumCapability(saved)).toEqual(vacuum)
  const preview = previewLocalUccncProfile(saved, 'profile.pro', readFileSync('docs/machine/profiles/LienCNCV2.pro', 'utf8').replace('M7relaypin=16', 'M7relaypin=17'))
  expect(preview.changes.find(row => row.key === 'coolantCapability.vacuum')).toMatchObject({ before: 'M7 -> port 3 pin 16', after: 'M7 -> port 3 pin 17', changed: true })
  expect(adoptMachineDocument(saved)).toBe(saved)
  expect(bypasses.referencePositions ?? []).toEqual([])
  expect(bypasses.vacuum ?? []).toEqual([])
})

it('GRBL rows project definition values without persisting mirrors or bypassing the definition accessor', () => {
  const before = { ...profile(), controller: 'grbl' as const, controllerDefinition: createDefaultControllerDefinition() }
  const settings = { 3: '1', 5: '1', 22: '1', 23: '4', 24: '120', 25: '700', 27: '2', 30: '20000', 31: '1000', 100: '250', 110: '3200', 120: '400', 130: '500', 131: '300', 132: '80' }
  const saved = adoptMachineDocument(recordGrblSettings(before, settings))
  const storedX = saved.controllerDefinition!.axes.find(a => a.axis === 'X')!
  expect(storedX).not.toHaveProperty('stepsPerUnit')
  expect(storedX).not.toHaveProperty('maxVelocity')
  expect(storedX).not.toHaveProperty('acceleration')
  expect(storedX).not.toHaveProperty('softLimitMax')
  expect(saved.travel).toBeUndefined()
  expect(saved.grblSettings).not.toHaveProperty('30')
  expect(saved.grblSettings).not.toHaveProperty('31')
  expect(saved.grblSettings?.[22]).toBe('1')
  expect(saved.noHomingSwitches).toBeUndefined()
  expect(machineHasNoHomeSwitches(saved)).toBe(false)
  expect(cloneGrblSettings(saved)).toEqual(settings)
  const definition = machineControllerDefinition(saved)!
  expect(definition.axes.find(a => a.axis === 'X')).toMatchObject({ stepsPerUnit: 250, maxVelocity: 3200, acceleration: 400, softLimitMin: -500, softLimitMax: 0 })
  expect(definition.homing.perAxis.Z).toMatchObject({ direction: 'negative', homingValue: 0, slowSpeed: 120, fastSpeed: 700, backOff: 2 })
  expect(machineTravel(saved)).toEqual({ x: 500, y: 300, z: 80 })
  expect(machineHomeConvention(saved)?.z).toEqual({ homesToward: 'min', machineZeroAt: 'min' })
  const rapidEdit = withMachineAxisFeedLimit(saved, 'x', 'maxRapid', 3100)
  expect(rapidEdit.grblSettings?.[110]).toBe('3100')
  expect(machineVelocityCaps(rapidEdit).x).toBe(3100)
  expect(rapidEdit.controllerDefinition!.axes.find(a => a.axis === 'X')).not.toHaveProperty('maxVelocity')
  const travelEdit = withMachineTravelEdited(rapidEdit, 'z', 0, 79)
  expect(travelEdit.grblSettings?.[132]).toBe('79')
  expect(machineTravel(travelEdit).z).toBe(79)
  const homeEdit = withMachineHomeEnd(travelEdit, 'z', 'max', 'max', 79)
  expect(homeEdit.grblSettings?.[23]).toBe('0')
  expect(machineHomeConvention(homeEdit)?.z.homesToward).toBe('max')
  expect(bypasses.controllerDefinition ?? []).toEqual([])
  expect(bypasses.noHomingSwitches ?? []).toEqual([])
  expect(bypasses.grblSettings ?? []).toEqual([])
})

it('coolant availability is derived from its channel answers without a stored aggregate mirror', () => {
  const before = profile()
  before.coolant = true
  before.coolantCapability = { mist: false, flood: false }
  const saved = adoptMachineDocument(before)
  expect(saved.coolant).toBeUndefined()
  expect(reconciledMachineCoolant(saved)).toBe(false)
  expect(reconciledMachineCoolant(adoptMachineDocument(JSON.parse(JSON.stringify(saved))))).toBe(false)
  expect(bypasses.coolant ?? []).toEqual([])
})

it('output wiring and imported fallback cells persist only the selected definition facts', () => {
  const before = profile()
  const key = 'Spindlesetupsettings.M7relaypin'
  before.controllerDefinition!.settings = withControllerSetting(before.controllerDefinition!.settings, 'uccnc', key, { kind: 'number', value: 99 })
  before.unsentSettings = [{ controller: 'uccnc', key, value: '88' }, { controller: 'uccnc', key: 'Unmodelled.setting', value: '42' }]
  before.controllerDefinition!.settings = withControllerSetting(before.controllerDefinition!.settings, 'uccnc', 'Spindlesetupsettings.M9delay', { kind: 'number', value: 25 })
  before.controllerDefinition!.outputs = before.controllerDefinition!.outputs!.map(o => ({ ...o, offDelayMs: 99 }))
  const saved = adoptMachineDocument(before)
  expect(saved.controllerDefinition!.outputs!.every(o => o.offDelayMs === undefined)).toBe(true)
  expect(machineControllerDefinition(saved)!.outputs!.every(o => o.offDelayMs === 25)).toBe(true)
  const off = resolveMachineOutputWord(saved, 9)
  expect(off?.kind === 'switch' && Math.max(...off.switches.map(s => s.delayMs))).toBe(25)
  const delayed = adoptMachineDocument({ ...saved, controllerDefinition: { ...saved.controllerDefinition!, settings: withControllerSetting(saved.controllerDefinition!.settings, 'uccnc', 'Spindlesetupsettings.M9delay', { kind: 'number', value: 30 }) } })
  expect(machineControllerDefinition(delayed)!.outputs!.every(o => o.offDelayMs === 30)).toBe(true)
  expect(exportUccncProfile(delayed.controllerDefinition).text).toContain('M9delay=30')
  expect(saved.controllerDefinition!.settings?.some(s => s.key === key)).toBe(false)
  expect(saved.unsentSettings).toEqual([{ controller: 'uccnc', key: 'Unmodelled.setting', value: '42' }])
  expect(controllerSettingNumber(machineControllerDefinition(saved)?.settings, 'uccnc', key)).toBe(16)
  expect(exportUccncProfile(saved.controllerDefinition).text).toContain('M7relaypin=16')
  const edited = { ...saved, controllerDefinition: { ...saved.controllerDefinition!, outputs: saved.controllerDefinition!.outputs!.map(o => o.onCode === 'M7' ? { ...o, pin: { ...o.pin, pin: 17 } } : o) } }
  const stored = adoptMachineDocument(edited)
  expect(stored.controllerDefinition!.settings?.some(s => s.key === key)).toBe(false)
  expect(controllerSettingNumber(machineControllerDefinition(stored)?.settings, 'uccnc', key)).toBe(17)
  expect(adoptMachineDocument(stored)).toBe(stored)
  expect(bypasses.actionOverrides ?? []).toEqual([])
  expect(bypasses.actionOverrideCache ?? []).toEqual([])
})
