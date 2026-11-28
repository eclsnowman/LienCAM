import { machineControllerDefinition } from '../../../types'
// The Machine window's drive-fault section uses kit surfaces and actions. Keep the shared
// digit-only pin boxes and Toggle: their immediate writes and null polarity are unchanged.
import { textFor, useText } from '../../../i18n'
import { Button, Section, Toggle } from '../../../components/kit'
import { PinNumberBox } from '../../../components/machine/definition/DefinitionFields'
import { UNASSIGNED_PIN, type MachineConfig, type PinRef } from '../../../types'
import { ControllerHelp } from './ControllerHelp'

const controlText = textFor('control-screens-not-probing')

export function DriveFaultInputsSection({ machine, onChange }: {
  machine: MachineConfig
  onChange(mut: (machine: MachineConfig) => MachineConfig): void
}) {
  useText('control-screens-not-probing')
  const t = useText('ui2-machine-areas.wo3390')
  const inputs = machineControllerDefinition(machine)?.driveFaultInputs ?? []
  const writeInputs = (next: PinRef[]) => onChange(current => machineControllerDefinition(current) === undefined ? current : {
    ...current, controllerDefinition: { ...machineControllerDefinition(current)!, driveFaultInputs: next },
  })
  const patchInput = (index: number, pin: PinRef) => writeInputs(inputs.map((current, candidate) => candidate === index ? pin : current))
  return (
    <div className="ui2-machine-areabody">
      <Section
        testId="machine-def-drive-fault-inputs" caption={controlText('DriveSignalsSection.text007')}
        summary={inputs.length === 0 ? t('driveFaultNone') : t('driveFaultCount', { count: inputs.length })}
        actions={<ControllerHelp text={controlText('DriveSignalsSection.text008')} />}
      >
        {inputs.length > 0 && (
          <table className="ui2-machine-table ui2-machine-fault-table" data-testid="machine-def-drive-fault-inputs-table">
            <thead><tr><th>#</th><th>{controlText('DriveSignalsSection.text010')}</th><th /></tr></thead>
            <tbody>{inputs.map((pin, index) => {
              const name = t('driveFaultName', { index: index + 1 })
              return (
                <tr key={index} data-testid={`machine-def-drive-fault-input-row-${index}`}>
                  <td>{index + 1}</td>
                  <td>
                    <span
                      className="ui2-machine-pin" data-testid={`machine-def-drive-fault-input-pin-${index}`} data-wired=""
                      data-tooltip={controlText('DriveSignalsSection.text001', { value1: name })}
                      data-negate-unknown={pin.negate === null ? '' : undefined}
                    >
                      <span className="kit-field kit-number ui2-machine-stored-number">
                        <PinNumberBox value={pin.port} ariaLabel={controlText('DriveSignalsSection.text002', { value1: name })} invalid={false} onChange={port => patchInput(index, { ...pin, port })} />
                      </span>
                      <span className="kit-field kit-number ui2-machine-stored-number">
                        <PinNumberBox value={pin.pin} ariaLabel={controlText('DriveSignalsSection.text003', { value1: name })} invalid={false} onChange={value => patchInput(index, { ...pin, pin: value })} />
                      </span>
                      <span data-tooltip={controlText(pin.negate === null ? 'DriveSignalsSection.text005' : 'DriveSignalsSection.text006')}>
                        <Toggle label="" ariaLabel={controlText('DriveSignalsSection.text004', { value1: name })} mixed={pin.negate === null} on={pin.negate === true} onChange={negate => patchInput(index, { ...pin, negate })} />
                      </span>
                    </span>
                  </td>
                  <td><Button kind="momentary" testId={`machine-def-drive-fault-input-remove-${index}`} label={controlText('DriveSignalsSection.text011')} onPress={() => writeInputs(inputs.filter((_, candidate) => candidate !== index))} /></td>
                </tr>
              )
            })}</tbody>
          </table>
        )}
        <Button kind="momentary" testId="machine-def-drive-fault-input-add" label={controlText('DriveSignalsSection.text012')} onPress={() => writeInputs([...inputs, { ...UNASSIGNED_PIN }])} />
      </Section>
    </div>
  )
}
