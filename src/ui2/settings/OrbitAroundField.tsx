import { useText } from '../../i18n'
import type { OrbitAround } from '../../types'
import { Segmented } from '../../components/kit'
import { ThemedListbox } from '../../components/ui/ThemedListbox'

/** Shared by Settings' two presentations; each option owns its hover line. */
export function OrbitAroundField({ value, onChange, testId, segmented = false }: {
  value: OrbitAround
  onChange(value: OrbitAround): void
  testId: string
  segmented?: boolean
}) {
  const t = useText('navigation-mapping.wo3368')
  const options = [
    { value: 'last-zoom-point', label: t('lastZoomPoint'), hint: t('lastZoomPointHint') },
    { value: 'mouse-pointer', label: t('mousePointer'), hint: t('mousePointerHint') },
    { value: 'model-centre', label: t('modelCentre'), hint: t('modelCentreHint') },
  ] satisfies { value: OrbitAround; label: string; hint: string }[]
  if (segmented) return <Segmented testId={testId} ariaLabel={t('orbitAround')}
    value={value ?? 'last-zoom-point'} onChange={onChange} options={options} />
  return <ThemedListbox testId={testId} ariaLabel={t('orbitAround')}
    value={value ?? 'last-zoom-point'} onChange={v => onChange(v as OrbitAround)} options={options} />
}
