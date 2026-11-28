import { textFor, useText } from '../../../../../i18n'
import { Toggle } from '../../../../kit'
const controlText = textFor('control-screens-not-probing')

import { AXIS_NAMES, axisTravelArea } from '../../../../../types'
import { DefNumber } from '../../DefinitionFields'
import { StepsPerMm } from '../StepsPerMm'
import type { MachineDefinitionPanelState } from '../../useMachineDefinitionPanel'

// WO-1696 step 2 (v2/SLICES.md T13) - the axis table WO-1690's Machine area
// draws, trimmed to what this step asks: which axes exist, their steps per
// unit, and how far each may travel. Pins, homing and the drawer belong to
// step 3 and to the Machine area itself - this step edits the SAME fields
// through the SAME callbacks (`patchAxis`, `patchAxisTravel`,
// `toggleAxisEnabled`), never a second copy of the record.
//
// WO-1697 (v2/SLICES.md T14) - "work it out": a popover beside the steps/mm
// box, one per axis. It writes through the SAME `patchAxis(name, {
// stepsPerUnit: v })` callback the box above calls directly - one field, two
// ways in, never a second writer.

type Step2Props = Pick<MachineDefinitionPanelState, 'draft' | 'patchAxis' | 'patchAxisTravel' | 'toggleAxisEnabled'> & {
  def: NonNullable<MachineDefinitionPanelState['def']>
}

export function Step2AxesAndTravel({ def, patchAxis, patchAxisTravel, toggleAxisEnabled }: Step2Props) {
  useText('control-screens-not-probing')
  return (
    <div data-testid="setup-step-axes">
      <p style={{ margin: '0 0 8px', color: 'var(--text-secondary)' }}>{controlText('Step2AxesAndTravel.text001')}</p>
      <table className="mform-axis-table" data-testid="setup-step-axes-table" style={{ width: 'auto' }}>
        <thead>
          <tr>
            <th>{controlText('Step2AxesAndTravel.text002')}</th>
            <th>{controlText('Step2AxesAndTravel.text003')}</th>
            <th></th>
            <th>{controlText('Step2AxesAndTravel.text004')}</th>
            <th>{controlText('Step2AxesAndTravel.text005')}</th>
          </tr>
        </thead>
        <tbody>
          {AXIS_NAMES.map((name) => {
            const a = def.axes.find((x) => x.axis === name)
            if (!a) {
              return (
                <tr key={name} data-testid={`setup-step-axes-absent-${name}`}>
                  <td>{name}</td>
                  <td colSpan={4} style={{ color: 'var(--text-muted)' }}>{controlText('Step2AxesAndTravel.text006')}</td>
                </tr>
              )
            }
            return (
              <tr key={name} data-testid={`setup-step-axes-${name}`}>
                <td>
                  <Toggle
                    on={a.enabled}
                    label={name}
                    ariaLabel={controlText('Step2AxesAndTravel.text007', { value1: String(name) })}
                    inputTestId={`setup-step-axes-enabled-${name}`}
                    onChange={(on) => toggleAxisEnabled(name, on)}
                  />
                </td>
                <td>
                  <DefNumber
                    label="" name={`${name} steps per unit`} width={78}
                    value={a.stepsPerUnit} min={0} step={10}
                    onChange={(v) => patchAxis(name, { stepsPerUnit: v })}
                  />
                </td>
                <td>
                  <StepsPerMm onChange={(v) => patchAxis(name, { stepsPerUnit: v })} />
                </td>
                <td>
                  <DefNumber
                    label="" name={`${name} travel minimum`} width={72}
                    value={axisTravelArea(a).min} step={1}
                    onChange={(v) => patchAxisTravel(name, 'min', v)}
                  />
                </td>
                <td>
                  <DefNumber
                    label="" name={`${name} travel maximum`} width={72}
                    value={axisTravelArea(a).max} step={1}
                    onChange={(v) => patchAxisTravel(name, 'max', v)}
                  />
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
