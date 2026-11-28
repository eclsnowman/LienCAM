import { textFor, useText } from '../../i18n'
import { Segmented } from '../kit/inputs'
import './RoughingScopeSelector.css'
const tx = textFor('cam-operations-new-operation')
type RoughingScopeSelectorProps = {
  useStockBoundary: boolean
  onChange: (useStockBoundary: boolean) => void
  testId: string
}

type Scope = 'clear-all-stock' | 'clear-around-part'

/**
 * The operator-facing two-mode control for Adaptive 3D roughing scope.
 * `useStockBoundary` remains the persisted compatibility field, but the UI
 * presents it as an explicit machining choice instead of an optional feature.
 * 11-05 one checkbox look: a choice of one is the kit Segmented, stacked (each choice a full row).
 */
export function RoughingScopeSelector({
  useStockBoundary,
  onChange,
  testId,
}: RoughingScopeSelectorProps) {
  useText('cam-operations-new-operation')
  const legend = tx('RoughingScopeSelector.Roughing_scope')
  return (
    <fieldset data-testid={testId} className="roughing-scope">
      <legend>{legend}</legend>
      <Segmented<Scope>
        ariaLabel={legend}
        value={useStockBoundary ? 'clear-all-stock' : 'clear-around-part'}
        onChange={(scope) => onChange(scope === 'clear-all-stock')}
        options={[
          { value: 'clear-all-stock', label: tx('RoughingScopeSelector.Clear_all_stock_everything_that_is_not_the_part'),
            hint: tx('RoughingScopeSelector.Everything_that_is_not_the_part'), testId: `${testId}-clear-all-stock` },
          { value: 'clear-around-part', label: tx('RoughingScopeSelector.Clear_around_part'),
            hint: tx('RoughingScopeSelector.Clear_every_accessible_side_without_clearing_the_whole_stock'), testId: `${testId}-clear-around-part` },
        ]}
      />
    </fieldset>
  )
}
