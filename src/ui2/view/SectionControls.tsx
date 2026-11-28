// WO-3297: the section view controls (axis, position, flip, drag, clear), shared by the Show
// card's Section view row and the Simulation card. They set the store state the shipped Display flyout sets.
import { useText } from '../../i18n'
import { Button, PropRow, Segmented, Slider, Toggle } from '../../components/kit'
import { useCamStore } from '../../store'
import type { SectionAxis } from '../../types'
import './view.css'
import { SECTION_FALLBACK, sectionOnPatch, sectionRangeFor } from './sectionRange'

export const SECTION_MIN = SECTION_FALLBACK.min
export const SECTION_MAX = SECTION_FALLBACK.max

export function SectionControls({ showToggle = true }: { showToggle?: boolean }) {
  const t = useText('ui2-simulate-view.wo3297')
  const viewer = useCamStore(s => s.viewer)
  const setSection = useCamStore(s => s.setSectionView)
  const project = useCamStore(s => s.project)
  const range = sectionRangeFor(project, viewer.sectionAxis)
  return (
    <>
      {showToggle && <Toggle testId="display-section" ariaLabel={t('dispSection')} label={t('dispSection')} on={viewer.sectionEnabled}
        onChange={on => setSection(sectionOnPatch(project, viewer, on))} />}
      {viewer.sectionEnabled && (
        <>
          <PropRow label={t('secAxis')}>
            <Segmented testId="display-section-axis" ariaLabel={t('secAxis')} value={viewer.sectionAxis}
              options={[{ value: 'x', label: 'X' }, { value: 'y', label: 'Y' }, { value: 'z', label: 'Z' }]}
              onChange={v => setSection({ ...sectionOnPatch(project, viewer, true, v as SectionAxis), sectionPosition: sectionRangeFor(project, v as SectionAxis).mid })} />
          </PropRow>
          <PropRow label={t('secPosition')}>
            <Slider testId="display-section-position" ariaLabel={t('secPosition')} min={range.min} max={range.max} step={1}
              quantity="length" value={viewer.sectionPosition} onChange={v => setSection({ sectionPosition: v })} />
          </PropRow>
          <div className="ui2-section-actions" data-testid="display-section-actions">
            <Toggle testId="display-section-flip" ariaLabel={t('secFlip')} label={t('secFlip')} on={viewer.sectionFlip} onChange={() => setSection({ sectionFlip: !viewer.sectionFlip })} />
            <Toggle testId="display-section-drag" ariaLabel={t('secDrag')} label={t('secDrag')} on={viewer.sectionDragEnabled}
              onChange={on => setSection({ sectionDragEnabled: on, ...(on ? { sectionEnabled: true } : {}) })} />
            <Button kind="momentary" form="small" testId="display-section-clear" label={t('secClear')}
              onPress={() => setSection({ sectionEnabled: false, sectionAxis: 'x', sectionPosition: 0, sectionFlip: false, sectionDragEnabled: false })} />
          </div>
        </>
      )}
    </>
  )
}

/** Display header supplies the enable checkbox; Simulation retains its own. */
export function SectionSettings() { return <SectionControls showToggle={false} /> }
