// WO-1817 in the New UI (UNWIRED gap, 11-04): the installed probe's calibration in the Machine
// window's Probing area. The state comes from the one reader, describeProbeCalibration
// (lib/machine/probeCalibration): an absent tip diameter is UNCALIBRATED, never a silent zero radius.
// The owner 11-14 17:08Z ("stop taking over my UI"): the state is ONE short plain-colour status in the
// section's header row ("Tip: not set"); the why sits behind the ? help, closed until asked for.
// No warning colour and no paragraph in the layout. A stated or measured tip and runout still show
// as their one-line facts.
import { textFor, useText } from '../../../i18n'
import { jsxTextValue } from '../../../i18n/locales/en/probing-screens'
import { FieldHelp, Section } from '../../../components/kit'
import { describeProbeCalibration } from '../../../lib/machine/probeCalibration'
import type { ProbeCalibration } from '../../../types'

const probeText = textFor('probing-screens')

export function ProbeCalibrationSection({ calibration }: { calibration: ProbeCalibration | undefined }) {
  useText('probing-screens')
  const s = describeProbeCalibration(calibration)
  const uncalibrated = s.state === 'uncalibrated'
  const status = uncalibrated
    ? probeText('probingSection143')
    : probeText('probingSection144', { value1: jsxTextValue(s.tipDiameterMm) })
  return (
    <Section
      caption={probeText('probingSection101')}
      summary={probeText('probingSection102')}
      testId="machine-def-panel-head-probing-calibration"
      actions={(
        <span className="ui2-machine-calib-status">
          <span data-testid="machine-def-panel-probing-calibration-state" data-calibration-state={s.state}>{status}</span>
          <FieldHelp text={uncalibrated ? probeText('probingSection113') : s.label} label={probeText('probingSection145')} testId="machine-def-panel-probing-calibration-help" />
        </span>
      )}
    >
      <div className="ui2-machine-calib" data-testid="machine-def-panel-probing-calibration">
        {s.tipDiameterMm != null && (
          <p className="ui2-machine-calib-fact" data-testid="machine-def-panel-probing-calibration-tip-diameter">
            {probeText('probingSection107', { value1: jsxTextValue(s.tipDiameterMm), value2: jsxTextValue(s.tipRadiusMm), value3: jsxTextValue(s.tipDiameterProvenance), value4: jsxTextValue(s.tipDiameterDate), value5: jsxTextValue(s.tipDiameterStale ? probeText('probingSection106') : '') })}
          </p>
        )}
        {s.runoutMm != null && (
          <p className="ui2-machine-calib-fact" data-testid="machine-def-panel-probing-calibration-runout">
            {probeText('probingSection111', { value1: jsxTextValue(s.runoutMm), value2: jsxTextValue(s.runoutProvenance), value3: jsxTextValue(s.runoutDate), value4: jsxTextValue(s.runoutStale ? probeText('probingSection110') : '') })}
          </p>
        )}
      </div>
    </Section>
  )
}
