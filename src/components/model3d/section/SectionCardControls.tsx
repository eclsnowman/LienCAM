// Layout sweep follow-up (11-04): Design's Section card in the New UI, in kit controls. The Inspect
// card drew the old toolbar (a bare checkbox, X/Y/Z buttons, a second bare checkbox and an unlabelled
// slider with no value on one wrapping row). This is the same controller, laid out the way the Show
// card's and the Simulation card's section view already are (ui2/view/SectionControls): an on/off
// toggle, then Axis, Position (with its value), Flip side, Drag plane and Clear while it is on.
// Drag plane and Clear are the kit's bordered text buttons, one height and padding (capture review).
// Classic and the UI4 demo keep SectionControls.
import type { ReactElement } from 'react'
import { useText } from '../../../i18n'
import { Button, PropRow, Segmented, Slider, Toggle } from '../../kit'
import { SECTION_AXES, type SectionAxis, type SectionController } from './useSectionState'

const DRAG_UNAVAILABLE = { ready: false, reason: 'sketch-and-model-workbench:SectionControls.dragNeedsBody' } as const

export function SectionCardControls({ controller, canDrag = true }: { controller: SectionController; canDrag?: boolean }): ReactElement {
  const t = useText('ui2-simulate-view.wo3297')
  const { state, setAxis, setPos, setFlip, setEnabled, setDragEnabled, reset } = controller
  const { min, max } = state.range
  return (
    <div className="model-section-card" data-testid="model-section-controls">
      <Toggle testId="model-section-enabled" ariaLabel={t('dispSection')} label={t('dispSection')} on={state.enabled} onChange={setEnabled} />
      {state.enabled && (
        <>
          <PropRow label={t('secAxis')}>
            <Segmented testId="model-section-axis" ariaLabel={t('secAxis')} value={state.axis}
              options={SECTION_AXES.map(a => ({ value: a, label: a.toUpperCase(), testId: `model-section-axis-${a}` }))}
              onChange={v => setAxis(v as SectionAxis)} />
          </PropRow>
          <PropRow label={t('secPosition')}>
            <Slider testId="model-section-position" ariaLabel={t('secPosition')} min={min} max={max}
              step={Math.max((max - min) / 200, 0.01)} quantity="length" value={state.pos ?? max} onChange={setPos} />
          </PropRow>
          <Toggle testId="model-section-flip" ariaLabel={t('secFlip')} label={t('secFlip')} on={state.flip} onChange={setFlip} />
          <div className="model-section-actions">
            <Button kind="latched" testId="model-section-drag" label={t('secDrag')} on={state.dragEnabled}
              availability={canDrag ? undefined : DRAG_UNAVAILABLE} onToggle={() => setDragEnabled(!state.dragEnabled)} />
            <Button kind="momentary" testId="model-section-clear" label={t('secClear')} onPress={reset} />
          </div>
        </>
      )}
    </div>
  )
}
