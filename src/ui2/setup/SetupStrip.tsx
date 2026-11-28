// WO-3294: the setup chips of the status strip (M1 picture 1-setup): the word Setups, then one chip
// per setup in the project; the active one is lit and a click makes a chip the active setup.
// M3 B1 (plan page): the label is the active bed's name and the chips are that bed's setups.
// M3 B8 (plan-bed.png, plan-clamps.png): the bed's name opens the bed's card, and after a rule the
// workholding chip: the active setup's hold-downs when it has any ("4 hold-downs"), else the bed's
// "On the table" gear; a click selects the first of them, so its card opens.
import { useText } from '../../i18n'
import { useCamStore } from '../../store'
import { getViewport } from '../../store/slices/setup'
import { Icon } from '../../components/kit/actions/icon'
import { selectClamp } from '../../components/workholding/ClampEditor'
import { bedOfSetup, bedsOf, holdDownsOf, setupsOfBed, tableItemsOf } from '../../lib/project/beds'
import { objectPick, usePickedBed } from './objectPick'
import './setup.css'
import './b8cards.css'

function activate(id: string): void {
  // the same steps as clicking the setup's row in the Browser
  const s = useCamStore.getState()
  objectPick.pickBed(null)
  s.setSelectedStock(null); s.setActiveSetup(id); s.setSelectedGeometry(null); getViewport()?.setSelectedPart?.(null)
}

export function SetupStrip() {
  const t = useText('ui2-setup.wo3294')
  const b8 = useText('ui2-setup.m3b8')
  const project = useCamStore(s => s.project)
  const picked = usePickedBed()
  const dismissed = useCamStore(s => s.viewer.setupSelectionDismissed === true)
  const activeId = project.activeSetupId
  if (project.setups.length === 0) return null
  const bed = (activeId ? bedOfSetup(project, activeId) : null) ?? bedsOf(project)[0]
  const setups = setupsOfBed(project, bed)
  const holdDowns = activeId ? holdDownsOf(project, activeId) : []
  const table = tableItemsOf(project, bed)
  const gear = holdDowns.length > 0
    ? { label: holdDowns.length === 1 ? b8('stripHoldDownsOne') : b8('stripHoldDowns', { n: holdDowns.length }), icon: 'clamps', first: holdDowns[0].id, testId: 'setup-strip-holddowns' }
    : table.length > 0 ? { label: b8('stripOnTable'), icon: 'vise', first: table[0].id, testId: 'setup-strip-on-table' } : null
  return (
    <div className="ui2-setup-chips" data-testid="setup-strip" role="group" aria-label={`${bed.name} · ${t('stripSetups')}`}>
      <button
        type="button" className="ui2-setup-chips-label ui2-strip-bed" data-testid="setup-strip-bed" data-active={picked === bed.id ? 'true' : undefined}
        aria-label={b8('stripBed', { name: bed.name })} aria-pressed={picked === bed.id} onClick={() => objectPick.pickBed(bed.id)}
      >
        {bed.name}
      </button>
      {setups.map(s => (
        <button
          key={s.id} type="button" className="ui2-setup-chip" data-active={!dismissed && s.id === activeId ? 'true' : undefined} data-testid={`setup-chip-${s.id}`}
          aria-pressed={!dismissed && s.id === activeId} onClick={() => activate(s.id)}
        >
          <Icon id="setup-new" />{s.name}
        </button>
      ))}
      {gear !== null && (
        <>
          <span className="ui2-strip-rule" aria-hidden="true" />
          <button type="button" className="ui2-setup-chip ui2-strip-gear" data-testid={gear.testId} onClick={() => selectClamp(gear.first)}>
            <Icon id={gear.icon} />{gear.label}
          </button>
        </>
      )}
    </div>
  )
}
