// Design tree gaps (11-01): the card of an Inspect tool (Measure, Section, Mass, Appearance,
// Parameters) from the Design ribbon's Inspect group. It stands where the Properties card stands
// while no feature runs; the scene runtime draws the tool's own panel into the card's slot (the
// panels the old page's Inspect section drew). Close, or the tool's ribbon button again, shuts it.
import type { ReactElement } from 'react'
import { useText } from '../../i18n'
import { Card } from '../../components/kit'
import { closeInspect, setInspectSlot, type InspectTool } from '../../components/model3d/runtime/inspectSlot'

const TITLE = {
  measure: 'toolMeasure', section: 'toolSection', mass: 'toolMass', appearance: 'toolAppearance', parameters: 'toolParameters',
} as const satisfies Record<InspectTool, string>

const ICON = { measure: 'measure', section: 'section', mass: 'mass', appearance: 'appearance', parameters: 'parameters' } as const

export function InspectCard({ tool }: { tool: InspectTool }): ReactElement {
  const t = useText('ui2-model.wo3310')
  return (
    <div className="ui2-model-card" data-testid="model-inspect-card" data-tool={tool}>
      <Card title={t(TITLE[tool])} icon={ICON[tool]} onClose={closeInspect} closeLabel={t('closeCard')}>
        <div className="ui2-model-inspect-slot" ref={setInspectSlot} data-testid="model-inspect-slot" />
      </Card>
    </div>
  )
}
