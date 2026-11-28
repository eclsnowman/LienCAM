// WO-3294: the Import choices as Dialogs. They take over the hosted Multi-body import and Import
// stock choice windows: the importer awaits the same store promises, and these resolve them the
// same way (Escape and the close button keep the default, exactly as the hosted windows do).
import { Button, Dialog } from '../../components/kit'
import { useText } from '../../i18n'
import { useCamStore } from '../../store'
import type { WindowRegistration } from '../registry'

function Choice(p: { label: string; hint: string; testId: string; primary?: boolean; onPress(): void }) {
  return (
    <div className="ui2-choice">
      <Button kind="momentary" form="big" emphasis={p.primary ? 'primary' : 'secondary'} label={p.label} testId={p.testId} onPress={p.onPress} />
      <p className="ui2-hint">{p.hint}</p>
    </div>
  )
}

export function ImportStockChoiceDialog() {
  const t = useText('ui2-setup.wo3294')
  const choice = useCamStore(s => s.importStockChoice)
  const resolve = useCamStore(s => s.resolveImportStockChoice)
  if (choice === null) return null
  return (
    <Dialog
      open title={t('importStockTitle', { name: choice.name })} testId="import-stock-dialog"
      closeLabel={t('close')} onClose={() => resolve({ kind: 'auto' })}
    >
      <div className="ui2-card-body">
        <p className="ui2-lead">{t('importStockLead')}</p>
        {choice.stocks.map(stock => (
          <Choice
            key={stock.id} label={stock.name} hint={t('importStockPin', { name: stock.name })}
            testId={`import-stock-${stock.id}`} onPress={() => resolve({ kind: 'stock', stockId: stock.id })}
          />
        ))}
        <Choice primary label={t('importStockAuto')} hint={t('importStockAutoHint')} testId="import-stock-auto" onPress={() => resolve({ kind: 'auto' })} />
        <Choice label={t('importStockNone')} hint={t('importStockNoneHint')} testId="import-stock-none" onPress={() => resolve({ kind: 'none' })} />
      </div>
    </Dialog>
  )
}

export function MultiBodyImportDialog() {
  const t = useText('ui2-setup.wo3294')
  const choice = useCamStore(s => s.multiBodyImportChoice)
  const resolve = useCamStore(s => s.resolveMultiBodyImportChoice)
  if (choice === null) return null
  const combinedDefault = choice.currentMode !== 'individual'
  const mark = (label: string, isDefault: boolean) => (isDefault ? `${label} (${t('importDefaultMark')})` : label)
  return (
    <Dialog
      open title={t('importBodiesTitle', { name: choice.name, count: choice.bodyCount })} testId="import-bodies-dialog"
      closeLabel={t('close')} onClose={() => resolve(choice.currentMode)}
    >
      <div className="ui2-card-body">
        <p className="ui2-lead">{t('importBodiesLead')}</p>
        <Choice
          primary={combinedDefault} label={mark(t('importKeepOne'), combinedDefault)} hint={t('importKeepOneHint', { count: choice.bodyCount })}
          testId="import-bodies-one" onPress={() => resolve('combined')}
        />
        <Choice
          primary={!combinedDefault} label={mark(t('importOnePerBody'), !combinedDefault)} hint={t('importOnePerBodyHint')}
          testId="import-bodies-each" onPress={() => resolve('individual')}
        />
      </div>
    </Dialog>
  )
}

export const importWindows: readonly WindowRegistration[] = [
  { id: 'setup-import-stock', Component: ImportStockChoiceDialog, replaces: 'import-stock-choice' },
  { id: 'setup-import-bodies', Component: MultiBodyImportDialog, replaces: 'multi-body-import' },
]
