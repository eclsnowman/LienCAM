// M3 (B2): what the Show card's shared rows draw besides an eye: the grid's spacing after its
// label, and the fold-outs of the height planes, the section view (./SectionControls) and the nest
// seed outline. They set the store state the Display menu set.
import { useText } from '../../i18n'
import { NumberField, Toggle } from '../../components/kit'
import { useCamStore } from '../../store'

const PLANES = [
  ['clearance', 'planeClearance'], ['retract', 'planeRetract'], ['feed', 'planeFeed'], ['top', 'planeTop'], ['bottom', 'planeBottom'],
] as const

export function GridSpacing() {
  const t = useText('ui2-shell.wo3285')
  const spacing = useCamStore(s => s.viewer.gridSpacing)
  const set = useCamStore(s => s.setGridSpacing)
  return (
    <NumberField testId="show-grid-spacing" ariaLabel={t('showGridSpacing')} quantity="length" min={5} max={1000} step={5}
      value={spacing} onChange={v => v !== null && set(v)} />
  )
}

export function HeightPlanes() {
  const t = useText('ui2-simulate-view.wo3297')
  const viewer = useCamStore(st => st.viewer)
  const togglePlane = useCamStore(st => st.toggleHeightPlane)
  return (
    <>
      {viewer.showHeightPlanes && PLANES.map(([id, key]) => (
        <Toggle key={id} testId={`show-plane-${id}`} ariaLabel={t(key)} label={t(key)}
          on={!viewer.hiddenHeightPlanes.includes(id)} onChange={() => togglePlane(id)} />
      ))}
    </>
  )
}

export function SeedOutline() {
  const t = useText('ui2-shell.wo3285')
  const on = useCamStore(s => s.viewer.showSeedOutline)
  const toggle = useCamStore(s => s.toggleViewerFlag)
  return <Toggle testId="show-seed" ariaLabel={t('showSeed')} label={t('showSeed')} on={on} onChange={() => toggle('showSeedOutline')} />
}
