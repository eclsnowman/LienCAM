// WO-3296: the Browser card header on the Toolpath tab, as in the M1 picture: "Operations" with
// Search (the shared Browser frame's) and New operation on the active setup.
import { Glyph } from '../../components/kit/actions/Glyph'
import { useText } from '../../i18n'
import { useCamStore } from '../../store'
import { BrowserHeaderTools } from '../browser/BrowserFrame'
import { startOperation } from './actions'

export function OperationsHeader() {
  const t = useText('ui2-toolpath-post.wo3296')
  const hasSetup = useCamStore(s => s.project.activeSetupId !== null && s.project.activeSetupId !== undefined)
  return (
    <span className="ui2-browser-icons" data-testid="ui2-operations-header">
      <BrowserHeaderTools />
      <button
        type="button" className="ui2-rowbutton" data-testid="ui2-operations-new" aria-label={t('newOperation')}
        aria-disabled={!hasSetup} data-tooltip={hasSetup ? t('newOperation') : t('reasonNoSetup')}
        onClick={() => { if (hasSetup) startOperation() }}
      ><Glyph id="plus" size={16} aria-hidden="true" /></button>
    </span>
  )
}
