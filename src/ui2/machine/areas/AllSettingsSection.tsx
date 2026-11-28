// WO-3390 (design W3-3): the All settings area of the Machine window. The table itself stays the
// classic AllSettingsTable: one searchable, windowed table over every controller key, named field
// and app fact, with one writer per fact (WO-1689, WO-1720), which a second copy would let drift.
// It sits in a .ui2-machine-legacy block that dresses its filter bar and table in the kit's look
// at the Control tier, and its windowed list fills the measured height of the pane instead of a
// fixed 480 px (machine.css, "All settings").
import { AllSettingsTable } from '../../../components/machine/definition/AllSettingsTable'
import { SegmentMergingSection, type SegmentMergingSectionProps } from './SegmentMergingSection'

type AllSettingsSectionProps = Parameters<typeof AllSettingsTable>[0] & SegmentMergingSectionProps

export function AllSettingsSection(props: AllSettingsSectionProps) {
  return (
    <div className="ui2-machine-legacy ui2-machine-allsettings" data-testid="machine-def-area-all-settings">
      <SegmentMergingSection {...props} />
      <AllSettingsTable {...props} focusedValueReferences />
    </div>
  )
}
