import { reconciledMachineCoolant } from '../../../types'
import { machineControllerDefinition } from '../../../types'
// WO-3390 (design W3-3): the Outputs & coolant area of the Machine window, built from the kit. The
// same record and the same writes as the classic sections (WO-965 coolant answers, WO-1729 charge
// pump, WO-1651/WO-1703 outputs list): coolant and the charge pump are kit sections with kit rows
// and the kit pin field; the outputs list keeps the classic table and its rules (code conflicts,
// shared switches, CAM roles) inside a kit section, drawn in the kit's table look.
import { textFor, useText } from '../../../i18n'
import { Button, FieldHelp, NumberField, PropRow, Section, Select, WarnSign } from '../../../components/kit'
import { COOLANT_CHANNELS } from '../../../components/machine/definition/CoolantCapabilitySection'
import { OutputsSection, type OutputRowParts } from '../../../components/machine/definition/OutputsSection'
import {
  UNASSIGNED_PIN, coolantRecordAgrees, describeCoolantCapability, machineVacuumCapability, statedCoolantCapability,
  type ChargePumpDefinition, type MachineConfig,
} from '../../../types'
import { PinField } from './PinField'

const controlText = textFor('control-screens-not-probing')

type EditProps = { machine: MachineConfig; onChange(mut: (machine: MachineConfig) => MachineConfig): void }

/** Coolant and dust extraction on a defined machine: the outputs list's CAM roles give the answers,
 *  so this section says what they mean and what a posted program carries. */
function CoolantSection({ machine }: { machine: MachineConfig }) {
  useText('control-screens-not-probing')
  const t = useText('ui2-machine-areas.wo3390')
  const vacuum = machineVacuumCapability(machine)
  const summary = [
    ...COOLANT_CHANNELS.map(({ channel, label }) => `${label.toLowerCase()} ${describeCoolantCapability(statedCoolantCapability(machine, channel)).toLowerCase()}`),
    `${t('vacuum')} ${describeCoolantCapability(statedCoolantCapability(machine, 'vacuum')).toLowerCase()}`,
  ].join(', ')
  const help = [
    controlText('CoolantCapabilitySection.text005') + controlText('CoolantCapabilitySection.text006') + controlText('CoolantCapabilitySection.text007'),
    (reconciledMachineCoolant(machine) ? controlText('CoolantCapabilitySection.text041') : controlText('CoolantCapabilitySection.text042'))
      + (vacuum ? controlText('CoolantCapabilitySection.text043', { value1: String(vacuum.onCode) }) : controlText('CoolantCapabilitySection.text044'))
      + controlText('CoolantCapabilitySection.text045') + controlText('CoolantCapabilitySection.text046') + controlText('CoolantCapabilitySection.text047') + controlText('CoolantCapabilitySection.text048'),
  ].join(' ')
  return (
    <Section
      caption={controlText('CoolantCapabilitySection.text004')} summary={summary} testId="machine-def-panel-coolant"
      actions={<>
        {/* P11-14 (owner 11-25): a coolant record that disagrees is a sign on the caption, words on hover */}
        {!coolantRecordAgrees(machine) && <WarnSign testId="machine-def-panel-coolant-disagrees" text={controlText('CoolantCapabilitySection.text049') + controlText('CoolantCapabilitySection.text050')} />}
        <FieldHelp testId="machine-def-panel-coolant-help" label={t('coolantHelpLabel')} text={help} />
      </>}
    >
      {/* one short line on the page; the full rules (what is sent, what a posted program carries)
          are the section's help */}
      <p className="ui2-machine-prose" data-testid="machine-def-panel-coolant-boundary">{t('coolantLine')}</p>
    </Section>
  )
}

/** WO-1729: one explicit charge-pump statement; "Not stated" removes the record, Off keeps a real
 *  `{ enabled: false }`, and pin and frequency stay optional. */
function ChargePumpSection({ machine, onChange }: EditProps) {
  useText('control-screens-not-probing')
  const pump = machineControllerDefinition(machine)?.chargePump
  const write = (next: ChargePumpDefinition | undefined) => onChange(current => {
    if (machineControllerDefinition(current) === undefined) return current
    const controllerDefinition = { ...machineControllerDefinition(current)! }
    if (next === undefined) delete controllerDefinition.chargePump
    else controllerDefinition.chargePump = next
    return { ...current, controllerDefinition }
  })
  const patch = (next: Partial<ChargePumpDefinition>) => { if (pump !== undefined) write({ ...pump, ...next }) }
  const state = pump === undefined ? 'absent' : pump.enabled ? 'on' : 'off'
  const stateLabel = { absent: controlText('DriveSignalsSection.text016'), off: controlText('DriveSignalsSection.text017'), on: controlText('DriveSignalsSection.text018') }
  return (
    <Section caption={controlText('DriveSignalsSection.text013')} summary={stateLabel[state].toLowerCase()} testId="machine-def-charge-pump">
      <div className="ui2-machine-rows">
        <PropRow label={controlText('DriveSignalsSection.text014')}>
          <Select
            testId="machine-def-charge-pump-state" ariaLabel={controlText('DriveSignalsSection.text015')} value={state}
            options={(['absent', 'off', 'on'] as const).map(value => ({ value, label: stateLabel[value] }))}
            onChange={next => { if (next === 'absent') write(undefined); else write({ ...pump, enabled: next === 'on' }) }}
          />
        </PropRow>
        {pump !== undefined && (
          <>
            <PropRow label={controlText('DriveSignalsSection.text021')}>
              {pump.pin === undefined ? (
                <>
                  <span className="ui2-machine-muted" data-testid="machine-def-charge-pump-pin-absent">{controlText('DriveSignalsSection.text019')}</span>
                  <Button kind="momentary" testId="machine-def-charge-pump-pin-define" label={controlText('DriveSignalsSection.text020')} onPress={() => patch({ pin: { ...UNASSIGNED_PIN } })} />
                </>
              ) : (
                <>
                  <PinField name={controlText('DriveSignalsSection.text013')} testId="machine-def-charge-pump-pin" value={pump.pin} onChange={pin => patch({ pin })} />
                  <Button
                    kind="momentary" testId="machine-def-charge-pump-pin-clear" label={controlText('DriveSignalsSection.text022')}
                    onPress={() => { const next = { ...pump }; delete next.pin; write(next) }}
                  />
                </>
              )}
            </PropRow>
            <PropRow label={controlText('DriveSignalsSection.text023')}>
              <NumberField
                testId="machine-def-charge-pump-frequency" ariaLabel={controlText('DriveSignalsSection.text025')} quantity="count" precision={0} optional min={0} placeholder={controlText('DriveSignalsSection.text024')}
                value={pump.frequencyHz ?? null}
                onChange={hz => { if (hz === null) { const next = { ...pump }; delete next.frequencyHz; write(next) } else patch({ frequencyHz: hz }) }}
              />
            </PropRow>
            {machine.controller === 'uccnc' && (
              <p className="ui2-machine-prose" data-testid="machine-def-charge-pump-frequency-note">{controlText('DriveSignalsSection.text026')}</p>
            )}
          </>
        )}
      </div>
    </Section>
  )
}

/** The outputs table's pin and CAM role, drawn with the kit (the table keeps its rules). */
const OUTPUT_PARTS: OutputRowParts = {
  pin: p => <PinField compact {...p} />,
  role: p => <Select testId={p.testId} ariaLabel={p.ariaLabel} value={p.value} options={p.options} onChange={p.onChange} />,
}

export function OutputsArea({ machine, onChange }: EditProps) {
  useText('control-screens-not-probing')
  const t = useText('ui2-machine-areas.wo3390')
  const outputs = machineControllerDefinition(machine)?.outputs ?? []
  return (
    <div className="ui2-machine-areabody" data-testid="machine-def-area-outputs">
      <CoolantSection machine={machine} />
      <ChargePumpSection machine={machine} onChange={onChange} />
      <Section
        caption={controlText('OutputsSection.text008')}
        summary={outputs.length === 0 ? t('noneDefined') : outputs.map(o => o.name || o.onCode).join(', ')}
        testId="machine-def-outputs-section"
        actions={<FieldHelp testId="machine-def-outputs-help" label={t('outputsHelpLabel')} text={controlText('OutputsSection.text009')} />}
      >
        <p className="ui2-machine-prose" data-testid="machine-def-outputs-line">{t('outputsLine')}</p>
        <div className="ui2-machine-legacy ui2-machine-legacy-outputs">
          <OutputsSection machine={machine} onChange={onChange} parts={{ ...OUTPUT_PARTS, pinHeading: t('pinHeading') }} />
        </div>
      </Section>
    </div>
  )
}
