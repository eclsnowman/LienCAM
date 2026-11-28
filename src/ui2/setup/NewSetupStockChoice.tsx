import { StockShapeFields } from './StockShapeFields'
// Owner 11-05: "New setup asks: fixed, from part with a way to select that part, or autostock (which
// would start blank if there is no part to define it)." The New setup card's Stock choice: a stock
// the project has, or a new one: a fixed block (W x L x H), an auto stock around a part picked here,
// or an empty auto stock that the first part put in it sizes. The card makes the new stock as it is
// chosen (cardStock.ts), so the work origin can sit on its corner while the card is open.
import { setupIntent } from './intent'
import { useEffect, useState } from 'react'
import { NumberField, PropRow, Segmented, Select } from '../../components/kit'
import { useText } from '../../i18n'
import { useCamStore } from '../../store'
import { partsOf } from '../../lib/project/parts'
import { wcsBoundStockId } from '../../lib/post/workOffsets'
import { derivedStockMembers } from '../../store/stockAssignment'
import type { Project } from '../../types'
import type { useSetupForm } from '../../components/modals/useSetupForm'
import { cardStock, discardCardStock, makeCardStock, type CardStockKind } from './cardStock'

type Form = ReturnType<typeof useSetupForm>
export type StockChoice = 'existing' | CardStockKind
type Choice = StockChoice

const AXES = ['x', 'y', 'z'] as const
const SIZE = { x: 'width', y: 'height', z: 'depth' } as const
const SIZE_WORD = { x: 'stockSizeX', y: 'stockSizeY', z: 'stockSizeZ' } as const

/** The stocks Existing lists: the project's own, less an empty auto stock nothing cuts (the one a
 *  new project starts with is not a stock the operator made) and the one this card made. */
export function existingStocksOf(project: Project): Project['stocks'] & object {
  const made = cardStock()
  const stocks = project.stocks ?? []
  return stocks.filter(st => st.id !== made?.id && !(st.mode === 'derived'
    && derivedStockMembers(st, project.geometry, stocks).length === 0
    && !project.setups.some(s => wcsBoundStockId(s.wcs) === st.id)))
}

/** The first work offset (G54 to G59) no setup uses yet, or null when all are taken. A new setup
 *  starts on it (picture check 11-05: Setup 2 opened on Setup A's G54). */
export function nextFreeRegister(project: Project): 54 | 55 | 56 | 57 | 58 | 59 | null {
  const used = new Set(project.setups.map(s => s.wcs.fixtureOffset))
  return ([54, 55, 56, 57, 58, 59] as const).find(g => !used.has(g)) ?? null
}

/** The choice made so far: what the card starts on, before the operator picks. */
export function initialStockChoice(project: Project, selectedId: string | null): Choice | '' {
  if (setupIntent.takeStockFromPart()) return 'part'
  const made = cardStock()
  if (made) return made.kind
  if (existingStocksOf(project).length > 0) return 'existing'
  return (project.stocks ?? []).some(st => st.id === selectedId && st.mode === 'derived') ? 'auto' : ''
}

export function NewSetupStockChoice({ form, choice, setChoice }: { form: Form; choice: Choice | ''; setChoice(next: Choice): void }) {
  const t = useText('ui2-setup.wo3294')
  const m3 = useText('ui2-setup.m3b8')
  const project = useCamStore(s => s.project)
  const made = cardStock()
  const others = existingStocksOf(project)
  const [partId, setPartId] = useState('')
  useEffect(() => {
    if (choice === 'part' && partId === '' && form.selectedStockId !== null) form.handleStockSelect(null)
  }, [choice, partId, form.selectedStockId, form.handleStockSelect])
  const parts = partsOf(project).filter(p => p.source !== 'sketch-layer')
  const bind = (id: string | null) => { form.handleStockSelect(id) }

  const choose = (next: Choice) => {
    setChoice(next)
    if (next === 'existing') { discardCardStock(); bind(existingStocksOf(useCamStore.getState().project)[0]?.id ?? null); return }
    if (next === 'part') { discardCardStock(); setPartId(''); bind(null); return }
    bind(makeCardStock(next))
  }
  const pickPart = (id: string) => {
    setPartId(id)
    const part = parts.find(p => p.id === id)
    bind(part ? makeCardStock('part', { partId: part.id, partKind: part.linkKind }) : null)
  }
  const fixed = made?.kind === 'fixed' ? (project.sceneStock.fixedStocks ?? []).find(f => f.id === made.id) : undefined

  const options = [
    ...(others.length > 0 ? [{ value: 'existing' as const, label: t('stockSourceExisting'), testId: 'setup-new-stock-existing' }] : []),
    { value: 'fixed' as const, label: t('stockSourceFixed'), hint: t('hintStockSourceFixed'), testId: 'setup-new-stock-fixed' },
    { value: 'part' as const, label: t('stockSourcePart'), hint: t('hintStockSourcePart'), testId: 'setup-new-stock-part' },
    { value: 'auto' as const, label: t('stockSourceAuto'), hint: t('hintStockSourceAuto'), testId: 'setup-new-stock-auto' },
  ]
  return (
    <>
      <Segmented<Choice | ''> testId="setup-new-stock-kind" ariaLabel={t('sectionStock')} value={choice} options={options} onChange={choose} />
      {choice === 'fixed' && fixed && AXES.filter(a => !fixed.shape || (fixed.shape.kind === 'cylinder' && a === 'z')).map(a => (
        <PropRow key={a} label={m3(SIZE_WORD[a])}>
          <NumberField
            testId={`setup-new-stock-size-${a}`} ariaLabel={m3(SIZE_WORD[a])} quantity="length" min={1} value={fixed[SIZE[a]]}
            onChange={v => {
              if (v === null) return
              useCamStore.getState().updateFixedStock(fixed.id, { [SIZE[a]]: v })
              // the origin's corner follows the new size
              bind(fixed.id)
            }}
          />
        </PropRow>
      ))}
      {choice === 'part' && (
        <PropRow label={t('stockFromPart')}>
          <Select
            testId="setup-new-stock-part-pick" ariaLabel={t('stockFromPart')} value={partId}
            options={[...(partId === '' ? [{ value: '', label: parts.length === 0 ? t('stockFromPartNone') : t('stockFromPartPick') }] : []), ...parts.map(p => ({ value: p.id, label: p.name }))]}
            onChange={pickPart}
          />
        </PropRow>
      )}
      {form.selectedStockId && project.sceneStock.fixedStocks.filter(s => s.id === form.selectedStockId).map(stock => <StockShapeFields key={stock.id} stock={stock} onChange={() => bind(stock.id)} />)}
      {/* the text-fit rule (owner 11-05): what Auto and From part do is in each choice's hover, not a line here */}
    </>
  )
}
