// WO-3297 (UI M2 W2-4): the selection hint of the view as the one prompt bar (spec 9, M25). The
// shipped overlay's "N faces selected" line goes here; the mode badge and machine label are gone
// from the New UI (the active tab and the machine pill say it).
import { useText } from '../../i18n'
import { PromptBar } from '../../components/kit'
import { useCamStore } from '../../store'
import './view.css'

export function ViewPrompt() {
  const t = useText('ui2-simulate-view.wo3297')
  const count = useCamStore(s => s.viewer.selectedFaceIds.length)
  const setSelectedFaces = useCamStore(s => s.setSelectedFaces)
  if (count === 0) return null
  // drawn on the view's overlay layer (placement 'view'), top centre, clear of the Show card
  return (
    <div className="ui2-view-prompt" data-testid="ui2-view-prompt">
      <PromptBar testId="ui2-prompt-bar" prompt={t(count === 1 ? 'faceSelectedOne' : 'faceSelectedMany', { count })} onCancel={() => setSelectedFaces([])} />
    </div>
  )
}
