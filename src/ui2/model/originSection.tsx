// Design tree gaps (11-01): the Origin folder at the top of the open part's tree, as the old Model
// tree had it (Origin, XY, XZ, YZ, each with its eye). Option C (the owner 11-05): it starts folded;
// the X, Y and Z axes are rows too, drawn through the origin. The eye
// uses the runtime's own per-item preference; the group eye turns all seven items at once.
// A click on a child selects the plane, as on the canvas.
import { ORIGIN_NODE_ID } from '../../doc/genesis'
import { useText } from '../../i18n'
import { BrowserRow } from '../../components/kit'
import { useUiPrefs } from '../../store/uiPrefs'
import { useModelActions, useModelSnapshot } from './modelPort'
import { Eyed, Group } from './sections'
import { AXIS_LINE_IDS } from '../../components/model3d/workbench/genesisGlyphs'

export function OriginSection() {
  const own = useText('ui2-design.m3b6')
  const snap = useModelSnapshot()
  const act = useModelActions()
  const hidden = useUiPrefs(s => s.workbenchHiddenGenesisIds)
  const toggle = useUiPrefs(s => s.toggleWorkbenchGenesisHidden)
  const toggleGroup = useUiPrefs(s => s.toggleWorkbenchGenesisGroupHidden)
  const axes = AXIS_LINE_IDS.map(id => ({ id, name: own(id === 'axis:X' ? 'axisX' : id === 'axis:Y' ? 'axisY' : 'axisZ') }))
  const rows = [...snap.features.filter(f => f.genesis), ...axes]
  // A mixed group keeps the open eye: the next press hides every member.
  const allHidden = rows.every(f => hidden.includes(f.id))
  // B-08: while Revolve runs, an axis row is its axis (a click in the left list picks it, as in the view)
  const revolving = snap.running?.kind === 'revolve' && act.setField !== undefined
  const axisPick = (id: string) => revolving ? () => act.setField?.('axis', `world:${id.slice('axis:'.length).toLowerCase()}`) : undefined
  return (
    <Group id="origin" caption={own('sectionOrigin')} count={rows.length} defaultOpen={false}
      actions={<Eyed hidden={allHidden} name={own('sectionOrigin')} tip={own(allHidden ? 'show' : 'hide')}
        testId="model-origin-group-eye" onPress={() => toggleGroup(rows.map(f => f.id))} />}>
      <div role="group" data-testid="model-origin">
        {rows.map(f => {
          const off = hidden.includes(f.id)
          return (
            <div key={f.id} role="none" data-tooltip={f.name}>
              <BrowserRow
                testId={`model-origin-${f.id}`}
                depth={1}
                icon={f.id === ORIGIN_NODE_ID ? 'point-3d' : f.id.startsWith('axis:') ? 'axis' : 'plane'}
                name={f.name}
                muted={off}
                selected={snap.selectedId === f.id}
                onSelect={f.id.startsWith('axis:') ? axisPick(f.id) : act.select === undefined ? undefined : () => act.select?.(f.id)}
                actions={(
                  <Eyed hidden={off} name={f.name} testId={`model-origin-eye-${f.id}`} onPress={() => toggle(f.id)} />
                )}
              />
            </div>
          )
        })}
      </div>
    </Group>
  )
}
