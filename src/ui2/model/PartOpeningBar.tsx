// Design rethink step 1 (b): the bar a part open shows from the press until the part is ready: a
// thin running stripe across the top of the window and a pill naming the part. Mounted once at the
// New UI root (a registered window), so it shows over whichever tab the open started from.
// 11-03: the pill also names the phase (editor, geometry, steps), so a long open never looks frozen.
import { useText } from '../../i18n'
import { usePartOpening, type PartOpeningPhase } from './partOpening'

const PHASE_WORDS = { editor: 'openingPhaseEditor', geometry: 'openingPhaseGeometry', steps: 'openingPhaseSteps' } as const satisfies Record<PartOpeningPhase, string>

export function PartOpeningBar() {
  const opening = usePartOpening()
  const t = useText('ui2-design.m3b6')
  if (opening === null) return null
  const words = opening.name === '' ? t('openingPartUnnamed') : t('openingPart', { name: opening.name })
  return (
    <div className="ui2-part-opening" role="status" aria-live="polite" data-testid="ui2-part-opening">
      <span className="ui2-part-opening-track" aria-hidden="true"><span className="ui2-part-opening-run" /></span>
      <span className="ui2-part-opening-pill">
        <span className="ui2-docname-spinner" aria-hidden="true" />
        <span data-testid="ui2-part-opening-words">{words}</span>
        {opening.phase !== undefined && <span className="ui2-part-opening-phase" data-testid="ui2-part-opening-phase">{t(PHASE_WORDS[opening.phase])}</span>}
      </span>
    </div>
  )
}
