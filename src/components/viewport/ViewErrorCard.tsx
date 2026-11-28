// WO-3297: a view error in the New UI is an empty-state card in the view (spec 9), with the same
// reason and the same two actions as the shipped fallback.
import { useText } from '../../i18n'
import { Button, Card } from '../kit'
import '../../ui2/view/view.css'

export interface ViewErrorCardProps {
  readonly message: string
  onRetry(): void
  onReport(): void
}

export function ViewErrorCard({ message, onRetry, onReport }: ViewErrorCardProps) {
  const t = useText('ui2-simulate-view.wo3297')
  return (
    <div className="ui2-view-error" role="alert" data-testid="viewport-error-boundary">
      <Card title={t('errTitle')} testId="viewport-error-card">
        <p>{t('errBody')}</p>
        <pre data-testid="viewport-error-boundary-message">{message}</pre>
        <Button kind="momentary" emphasis="primary" testId="viewport-error-boundary-retry" label={t('errRetry')} onPress={onRetry} />
        <Button kind="momentary" testId="viewport-error-boundary-report" label={t('errReport')} onPress={onReport} />
      </Card>
    </div>
  )
}
