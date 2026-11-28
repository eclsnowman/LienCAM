// WO-3390 (design W3-3): the Probing area of the Machine window, built from the kit. The same record
// (machine.probing, MachineProbeDefaults: the one editor, WO-1693), the same writers
// (withToolSetterAxis, the probe defaults patch) and the same probe and tool-setter pin boxes as the
// classic area; only the parts it is drawn with are the New UI's: label-and-field rows at the kit's
// capped width, in kit sections (and, since 11-04, the probe's calibration, WO-1817). The look stays today's at the machine (Control readability
// rule, 11-04): Control-tier type and strong contrast, nothing smaller than the classic area drew.
import { textFor, useText } from '../../../i18n'
import { NumberField, PropRow, Section } from '../../../components/kit'
import {
  PROBING_FEED_FIELDS, PROBING_GEOMETRY_FIELDS, TOOL_SETTER_AXES, shownProbeDefaults, withProbeSetting, withToolSetterAxis, type ToolSetterAxis,
} from '../../../components/machine/definition/ProbingArea'
import type { MachineDefinitionPanelState } from '../../../components/machine/definition/useMachineDefinitionPanel'
import type { MachineProbeDefaults } from '../../../types'
import { PinField } from './PinField'
import { ProbeCalibrationSection } from './ProbeCalibrationSection'

const probeText = textFor('probing-screens')

type ProbingSectionProps =
  Pick<MachineDefinitionPanelState, 'draft' | 'editDraft' | 'patchIoPin' | 'pinProblem' | 'polarityBoxFor'>
  & { def: NonNullable<MachineDefinitionPanelState['def']> }

type ProbeField = readonly [label: string, field: keyof MachineProbeDefaults, unit: string, step: number]

export function ProbingSection({ def, draft, editDraft, patchIoPin, pinProblem, polarityBoxFor }: ProbingSectionProps) {
  useText('probing-screens')
  const t = useText('ui2-machine-areas.wo3390')
  const defaults = shownProbeDefaults(draft)
  const patchField = (field: keyof MachineProbeDefaults, value: number) => {
    editDraft(m => withProbeSetting(m, field, value))
  }
  const patchToolSetter = (axis: ToolSetterAxis, value: number | undefined) => {
    editDraft(m => withToolSetterAxis(m, axis, value))
  }
  // a feed is a speed along the axis (mm/min stored), the rest are distances (mm stored)
  const fieldRows = (fields: readonly ProbeField[]) => fields.map(([label, field, unit, step]) => (
    <PropRow key={field} label={label} testId={`machine-def-panel-probing-field-${field}`}>
      <NumberField
        testId={`machine-def-panel-probing-input-${field}`} ariaLabel={`${label} (${unit})`}
        quantity={unit === 'mm/min' ? 'feed' : 'length'} precision={unit === 'mm/min' ? 0 : undefined} min={0} step={step}
        value={defaults[field] as number} onChange={v => { if (v !== null) patchField(field, v) }}
      />
    </PropRow>
  ))

  return (
    <div className="ui2-machine-areabody" data-testid="machine-def-probing-area">
      <Section caption={probeText('probingArea10')} summary={t('probePinsSummary')} testId="machine-def-panel-head-probing-pins">
        <div className="ui2-machine-rows">
          <PropRow label={probeText('probingArea13')}>
            <PinField name={probeText('probingArea14')} testId="machine-def-panel-probing-pin-probe"
                value={def.io.probe} problem={pinProblem('probe')} polarityBox={polarityBoxFor('io.probe')}
                onChange={pin => patchIoPin('probe', pin)} />
          </PropRow>
          <PropRow label={probeText('probingArea16')}>
            <PinField name={probeText('probingArea17')} testId="machine-def-panel-probing-pin-probe2"
                value={def.io.probe2} problem={pinProblem('probe 2')} polarityBox={polarityBoxFor('io.probe2')}
                onChange={pin => patchIoPin('probe2', pin)} />
          </PropRow>
        </div>
      </Section>
      <ProbeCalibrationSection calibration={draft.probeCalibration} />
      <Section caption={probeText('probingArea18')} summary={t('toolSetterSummary')} testId="machine-def-panel-head-tool-setter-position">
        <div className="ui2-machine-rows" data-testid="machine-def-panel-tool-setter-position">
          {TOOL_SETTER_AXES.map(axis => (
            <PropRow key={axis} label={axis.toUpperCase()} testId={`machine-def-panel-tool-setter-${axis}`}>
              {/* blank is absent (unset), zero is stated: the same writer as the classic area */}
              <NumberField
                testId={`machine-def-panel-tool-setter-input-${axis}`} ariaLabel={probeText('probingArea21', { value1: axis.toUpperCase() })}
                quantity="length" optional step={0.1} placeholder={t('notSet')}
                value={defaults.toolSetter?.[axis] ?? null} onChange={v => patchToolSetter(axis, v ?? undefined)}
              />
            </PropRow>
          ))}
        </div>
      </Section>
      <Section caption={probeText('probingArea24')} summary={t('feedsSummary')} testId="machine-def-panel-head-probing-feeds">
        <div className="ui2-machine-rows">{fieldRows(PROBING_FEED_FIELDS)}</div>
      </Section>
      <Section caption={probeText('probingArea26')} summary={t('geometrySummary')} testId="machine-def-panel-head-probing-geometry">
        <div className="ui2-machine-rows">{fieldRows(PROBING_GEOMETRY_FIELDS)}</div>
      </Section>
    </div>
  )
}
