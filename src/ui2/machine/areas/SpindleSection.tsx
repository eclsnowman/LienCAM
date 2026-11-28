import { machineControllerDefinition } from '../../../types'
// WO-3390: one Drive selector owns spindle routing and VFD transport. New UI edits stay in the machine draft until Save.
import { textFor, useText } from '../../../i18n'
import { NumberField, PropRow, Section, Select } from '../../../components/kit'
import { boardSpeedSpindleDrive } from '../../../lib/machine/machineSession'
import { SpindleLinkSection, vfdPathKey, vfdValueAt, withVfdValue, parseVfdEdit, vfdOperationalSignature, type VfdEditContext } from '../../../components/machine/definition/SpindleLinkSection'
import { SPINDLE_DRIVE_KIND_LABEL, spindleDriveKind, storedMachineSpindleDrive } from '../../../components/machine/definition/SpindleFields'
import type { MachineDefinitionPanelState } from '../../../components/machine/definition/useMachineDefinitionPanel'
import type { MachineBoardSpeedSpindleDrive, MachineSpindleDriveDefinition, MachineSpindleLinkDefinition } from '../../../types'
import type { Availability } from '../../../commands/types'
import { useEffect, useState } from 'react'
import { VfdLibraryRows } from './VfdLibraryRows'
import { BUILT_IN_VFD_PROFILES } from '../../../lib/machine/vfd/vfdProfiles'
import { customVfdLink, readVfdLibrary } from '../../../lib/machine/vfd/vfdLibrary'
import { vfdMaximumIsCalibration, withFollowedParameters, type VfdDefinition } from '../../../lib/machine/vfd'

const controlText = textFor('control-screens-not-probing')
const APPLYING: Availability = { ready: false, reason: 'ui2-machine-areas.wo3390:applyingVfd' }

type SpindleSectionProps = Pick<MachineDefinitionPanelState,
  | 'draft' | 'editDraft' | 'source' | 'unsent' | 'stagedVfdError' | 'setStagedVfdError'
  | 'spindleLink' | 'spindleLinkIsForeign' | 'spindleLinkOtherMachine' | 'spindleStoredIsStated' | 'vfdEdit'>

/** The board-speed drive's RPM-to-output mapping, one kit row per number. */
function BoardDrive({ drive, disabled, onChange }: { drive: MachineBoardSpeedSpindleDrive; disabled: boolean; onChange(drive: MachineBoardSpeedSpindleDrive): void }) {
  useText('control-screens-not-probing')
  const t = useText('ui2-machine-areas.wo3390')
  const patch = (next: Partial<MachineBoardSpeedSpindleDrive>) => onChange({ ...drive, ...next })
  const availability = disabled ? APPLYING : undefined
  const rows: [label: string, testId: string, value: number | null, quantity: 'count' | 'speed' | 'percent', set: (v: number | null) => void][] = [
    [controlText('SpindleArea.text002'), 'machine-def-board-spindle-port', drive.output.port, 'count', v => patch({ output: { ...drive.output, port: v ?? 0 } })],
    [controlText('SpindleArea.text003'), 'machine-def-board-spindle-pin', drive.output.pin, 'count', v => patch({ output: { ...drive.output, pin: v ?? 0 } })],
    [controlText('SpindleArea.text004'), 'machine-def-board-spindle-frequency', drive.frequencyHz, 'count', v => patch({ frequencyHz: v })],
    [controlText('SpindleArea.text005'), 'machine-def-board-spindle-min-rpm', drive.minimumRpm, 'speed', v => patch({ minimumRpm: v })],
    [controlText('SpindleArea.text006'), 'machine-def-board-spindle-max-rpm', drive.maximumRpm, 'speed', v => patch({ maximumRpm: v })],
    [controlText('SpindleArea.text007'), 'machine-def-board-spindle-min-percent', drive.minimumPercent, 'percent', v => patch({ minimumPercent: v })],
    [controlText('SpindleArea.text008'), 'machine-def-board-spindle-max-percent', drive.maximumPercent, 'percent', v => patch({ maximumPercent: v })],
  ]
  return (
    <Section caption={controlText('SpindleArea.text001')} summary={t('boardSummary')} testId="machine-def-board-spindle">
      {rows.map(([label, testId, value, quantity, set]) => (
        <PropRow key={testId} label={label}>
          <NumberField testId={testId} ariaLabel={label} quantity={quantity} precision={0} optional value={value} onChange={set} availability={availability} />
        </PropRow>
      ))}
    </Section>
  )
}

export function SpindleSection({
  draft, editDraft, source, unsent, stagedVfdError, setStagedVfdError, spindleLink, spindleLinkIsForeign, spindleLinkOtherMachine, vfdEdit,
}: SpindleSectionProps) {
  useText('control-screens-not-probing')
  const t = useText('ui2-machine-areas.wo3390')
  const stored = draft.spindleLinkDefinition
  const definition = stored
  const [pending, setPending] = useState<Record<string, string>>({})
  useEffect(() => { if (stagedVfdError === null) setPending({}) }, [definition, stagedVfdError])
  const changeDefinition = (next: MachineSpindleLinkDefinition | null, fromProfile = false) => {
    setPending({})
    setStagedVfdError(null)
    editDraft(m => ({ ...m,
      maxSpindleRpm: fromProfile ? m.maxSpindleRpm ?? next?.constants.maxRpm : m.maxSpindleRpm,
      spindleLinkDefinition: fromProfile && next && !vfdMaximumIsCalibration(next) && next.constants.maxRpm !== undefined && m.maxSpindleRpm !== undefined
        ? { ...next, constants: { ...next.constants, maxRpm: m.maxSpindleRpm } } : next,
      spindleDrive: next ? { kind: 'modbus-vfd' } : m.spindleDrive?.kind === 'modbus-vfd' ? { kind: 'manual' } : m.spindleDrive }))
  }
  const replace = async (next: MachineSpindleLinkDefinition) => {
    changeDefinition(withFollowedParameters<MachineSpindleLinkDefinition>({ ...next, provenance: { kind: 'edited-here', source: `Machine ${source.id} settings` } }))
    return { stored: true }
  }
  const localEdit: VfdEditContext = {
    pending, disabled: vfdEdit.disabled, replace,
    onType: (path, value) => setPending(p => ({ ...p, [vfdPathKey(path)]: value })),
    onCommit: (path, typed) => {
      if (!definition) return
      const parsed = parseVfdEdit(vfdValueAt(definition as VfdDefinition, path), typed)
      if (!parsed.ok) { setStagedVfdError(t('vfdInvalidValue', { field: path.join('.') })); return }
      setStagedVfdError(null)
      if (Object.is(parsed.value, vfdValueAt(definition as VfdDefinition, path))) { setPending(p => { const copy = { ...p }; delete copy[vfdPathKey(path)]; return copy }); return }
      void replace(withVfdValue(definition as VfdDefinition, path, parsed.value) as MachineSpindleLinkDefinition)
    },
    onDirectionChange: inverted => { if (definition) void replace({ ...definition, directionInverted: inverted }) },
  }
  const hasVfdLink = definition !== null && definition !== undefined
  const relayEnabled = unsent.read('Spindlesetupsettings.Spindlerelaysenabled') === 'True'
  const pwmMode = unsent.read('Spindlesetupsettings.IsSpindleinPWMMode') === 'True'
  const legacyKind = spindleDriveKind({ hasVfdLink, controller: draft.controller, catalogued: unsent.catalogued, relayEnabled, pwmMode })
  const storedDrive = storedMachineSpindleDrive(draft)
  const spindleOutputs = (machineControllerDefinition(draft)?.outputs ?? []).filter(output => output.onCode === 'M3' || output.onCode === 'M4')

  const onDriveChange = (drive: MachineSpindleDriveDefinition | undefined) => editDraft(machine => {
    if (drive !== undefined) return { ...machine, spindleDrive: drive }
    const { spindleDrive: _spindleDrive, ...withoutDrive } = machine
    return withoutDrive
  })
  const driveValue = definition ? definition.link.transport : storedDrive?.kind === 'board-speed' ? `board:${storedDrive.signal}` : storedDrive?.kind ?? 'legacy'

  return (
    <div className="ui2-machine-areabody" data-testid="machine-def-area-spindle">
      <div className="ui2-machine-rows">
        <PropRow label={controlText('SpindleArea.text010')} testId="machine-def-area-spindle-drive">
          <Select ariaLabel={controlText('SpindleArea.text010')} inputTestId="machine-def-area-spindle-drive-value" value={driveValue}
            availability={vfdEdit.disabled ? APPLYING : undefined}
            options={[
              ...(driveValue === 'legacy' ? [{ value: 'legacy', label: SPINDLE_DRIVE_KIND_LABEL[legacyKind] }] : []),
              { value: 'manual', label: t('vfdDriveManual') },
              { value: 'board:pwm', label: t('vfdDrivePwm') },
              { value: 'board:analog-0-10v', label: t('vfdDriveAnalog') },
              { value: 'relay', label: t('vfdDriveRelay') },
              { value: 'rtu', label: t('vfdRtu') },
              { value: 'tcp', label: t('vfdTcp') },
              { value: 'analog-current', label: t('vfdAnalogCurrent'), disabled: true, hint: t('vfdUnsupported') },
              ...['EtherNet/IP', 'Profibus', 'Profinet'].map(label => ({ value: label, label, disabled: true, hint: t('vfdUnsupported') })),
            ]}
            onChange={kind => {
              if (kind === 'rtu' || kind === 'tcp') {
                if (!definition) { changeDefinition(customVfdLink(kind)); return }
                if (definition.link.transport === kind) return
                let profiles = [...BUILT_IN_VFD_PROFILES]
                try { profiles = [...profiles, ...readVfdLibrary()] } catch { /* Library rows show the preserved-data error. */ }
                const selected = profiles.find(p => p.id === definition.libraryProfileId)
                const serial = selected?.definition.link.transport === 'rtu' ? selected.definition.link : customVfdLink('rtu').link
                const common = { slaveAddress: definition.link.slaveAddress, pollIntervalMs: definition.link.pollIntervalMs,
                  retryCount: definition.link.retryCount, timeoutMs: definition.link.timeoutMs }
                changeDefinition({ ...definition, link: kind === 'tcp'
                  ? { transport: 'tcp', host: '', tcpPort: 502, ...common } : { ...serial, ...common } })
                return
              }
              if (definition) changeDefinition(null)
              if (kind === 'manual' || kind === 'relay') onDriveChange({ kind })
              else if (kind === 'board:pwm' || kind === 'board:analog-0-10v') onDriveChange(boardSpeedSpindleDrive(draft, kind === 'board:pwm' ? 'pwm' : 'analog-0-10v'))
            }}
          />
        </PropRow>
        <PropRow label={controlText('SpindleArea.text013')}>
          <NumberField
            testId="machine-def-spindle-max-rpm" ariaLabel={controlText('SpindleArea.text015')} quantity="speed" precision={0} optional min={0} step={1000}
            value={draft.maxSpindleRpm ?? null} onChange={v => editDraft(m => ({ ...m, maxSpindleRpm: v === null ? undefined : Math.round(v),
              spindleLinkDefinition: m.spindleLinkDefinition && !vfdMaximumIsCalibration(m.spindleLinkDefinition) && m.spindleLinkDefinition.constants.maxRpm !== undefined && v !== null
                ? { ...m.spindleLinkDefinition, constants: { ...m.spindleLinkDefinition.constants, maxRpm: Math.round(v) } } : m.spindleLinkDefinition }))}
          />
        </PropRow>
        <PropRow label={controlText('SpindleArea.text016')}>
          <NumberField
            testId="machine-def-spindle-min-rpm" ariaLabel={controlText('SpindleArea.text018')} quantity="speed" precision={0} optional min={0} step={100}
            value={draft.minSpindleRpm ?? null} onChange={v => editDraft(m => ({ ...m, minSpindleRpm: v === null ? undefined : Math.round(v) }))}
          />
        </PropRow>
        <PropRow label={controlText('SpindleArea.text019')}>
          <Select
            testId="machine-def-area-spindle-direction" ariaLabel={controlText('SpindleArea.text020')} value={draft.spindleDirection}
            options={[{ value: 'cw', label: controlText('SpindleArea.text021') }, { value: 'ccw', label: controlText('SpindleArea.text022') }]}
            onChange={v => editDraft(m => ({ ...m, spindleDirection: v }))}
          />
        </PropRow>
        <VfdLibraryRows definition={definition} disabled={vfdEdit.disabled} onChange={next => changeDefinition(next, true)} draftError={stagedVfdError}
          applied={!!definition && !!spindleLink.applied && !spindleLinkIsForeign && spindleLink.machineId === source.id && vfdOperationalSignature(definition) === vfdOperationalSignature(spindleLink.applied)} />
        {stagedVfdError && <p role="status">{stagedVfdError}</p>}
        {definition && <div className="ui2-vfd-advanced" data-testid="vfd-advanced">
        <Section caption={t('vfdAdvanced')} defaultOpen={false} testId="vfd-advanced-group">
        <SpindleLinkSection
          link={spindleLink} foreign={spindleLinkIsForeign} otherMachine={spindleLinkOtherMachine} stored={stored}
          storedIsStated={true} edit={localEdit} machineId={source.id} showDrive={false} fieldRows
        />
        </Section>
        </div>}
      </div>
      {storedDrive?.kind === 'board-speed' && (
        <BoardDrive drive={storedDrive} disabled={vfdEdit.disabled} onChange={drive => editDraft(machine => ({ ...machine, spindleDrive: drive }))} />
      )}
      {storedDrive?.kind === 'relay' && (
        <Section caption={controlText('SpindleArea.text010')} summary={t('relaySummary')} testId="machine-def-relay-spindle">
          {spindleOutputs.length === 0
            ? <p className="ui2-machine-prose">{controlText('SpindleArea.text011')}</p>
            : spindleOutputs.map(output => (
              <p className="ui2-machine-prose" key={`${output.onCode}:${output.name}`}>
                {controlText('SpindleArea.text012', { value1: String(output.onCode), value2: String(output.name), value3: String(output.pin.port), value4: String(output.pin.pin) })}
              </p>
            ))}
        </Section>
      )}
    </div>
  )
}
