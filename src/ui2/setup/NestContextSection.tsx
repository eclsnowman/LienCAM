// A short return route to the existing Nest panel, wherever a nest-related object is selected.
import { Button, PropRow, Section } from '../../components/kit'
import { useText } from '../../i18n'
import { useCamStore } from '../../store'
import { useClampUi } from '../../components/workholding/ClampEditor'
import { nestHome, nestOfSelection } from './nestMembership'
import { objectPick } from './objectPick'

export function openNestEditor(nestId: string): void {
  const s = useCamStore.getState()
  const nest = s.project.nests?.find(n => n.id === nestId)
  if (!nest) return
  objectPick.pickBed(null)
  useClampUi.getState().selectClamp(null)
  const setupId = nestHome(s.project, nest)
  if (setupId && setupId !== s.project.activeSetupId) s.setActiveSetup(setupId)
  s.setNestEditTarget(nestId)
  s.openModal('new-nest')
}

export function NestContextSection() {
  const t = useText('ui2-setup-tree.m3b1')
  const nest = useCamStore(s => nestOfSelection(s.project, s.viewer))
  if (!nest) return null
  return (
    <Section caption={t('nestSection')} defaultOpen testId="nest-context">
      <PropRow label={t('nestName')}>
        <span className="ui2-readout" data-tooltip={nest.name}>{nest.name}</span>
      </PropRow>
      <Button kind="momentary" form="text" emphasis="secondary" label={t('editNest')} hint={t('editNestHint')}
        testId="nest-context-edit" onPress={() => openNestEditor(nest.id)} />
    </Section>
  )
}

export function NestSummaryCard() {
  const t = useText('ui2-setup-tree.m3b1')
  const nest = useCamStore(s => nestOfSelection(s.project, s.viewer))
  if (!nest) return null
  return <div className="ui2-card-body" data-testid="nest-summary-card">
    <NestContextSection />
    <PropRow label={t('nestPlaced')}><span className="ui2-readout">{nest.placements.length}</span></PropRow>
    <PropRow label={t('nestUtilization')}><span className="ui2-readout">{Math.round(nest.utilization * 100)} %</span></PropRow>
  </div>
}
