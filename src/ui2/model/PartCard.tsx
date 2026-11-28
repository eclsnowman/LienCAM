// Option C (the owner 11-05: "Do parts need to be done? ... If you switch parts, you just switch.
// Actions need to be done. Sketches need to be done."): there is no part bar and no part-level Done.
// What the bar held about the part is here, on the open part's Properties card, shown while no tool
// or sketch is open: what the part is (2D or 3D, its configuration), the setups it is used in (each
// one goes there, and Save as new part), Back to the setup it was opened from, where a new part goes,
// Add to the active setup, then the
// Document settings, Named views and Parameters that left the tree. Revert part is last.
import { useMemo, useRef } from 'react'
import { Glyph } from '../../components/kit/actions/Glyph'
import { useText } from '../../i18n'
import { Button, Card, PropRow, Section } from '../../components/kit'
import { useCamStore } from '../../store'
import { addPartsToSetup } from '../setup/setupWorkflow'
import type { PartLink } from '../../types/beds'
import { enterWorkspace } from '../shell/workspaces'
import { partsLibrary, type LibraryPart } from './partsLibraryModel'
import { IconButton, MenuButton } from './parts'
import { chooseDestination, destinationChoices, destinationLabel, usePendingDestination } from './partDestination'
import { useModelSnapshot } from './modelPort'
import { forgetDesignTrip, useDesignTripSetupId } from './designTrip'
import { revertPart } from './partActions'
import { ConfigSwitch, PlacesMenu } from './configurations/ConfigBar'
import { DocumentFields } from './documentSettings'
import { NamedViewRows, useSaveView } from './namedViews'
import { useNamedViews } from './designDoc'
import { ParameterRows } from './sections'

function useLibrary(): readonly LibraryPart[] {
  const geometry = useCamStore(s => s.project.geometry)
  const workholding = useCamStore(s => s.project.workholding)
  const setups = useCamStore(s => s.project.setups)
  const modelItems = useCamStore(s => s.project.modelItems)
  const stocks = useCamStore(s => s.project.stocks)
  return useMemo(() => partsLibrary({ geometry, workholding, setups, modelItems, stocks }), [geometry, workholding, setups, modelItems, stocks])
}

/** The part as a link names it: a model item by its id, any other part by its geometry row. A part
 *  read from an older shared sketch has no link of its own. */
function linkRefOf(p: LibraryPart): { partId: string; partKind: PartLink['partKind'] } | null {
  if (p.kind === 'model-item') return { partId: p.id, partKind: 'model-item' }
  if (p.source === 'sketch-layer') return null
  return { partId: p.id, partKind: 'geometry' }
}

/** The active setup with its name, or null. */
function useActiveSetup(): { id: string; name: string } | null {
  const setups = useCamStore(s => s.project.setups)
  const activeId = useCamStore(s => s.project.activeSetupId ?? null)
  const i = setups.findIndex(s => s.id === activeId)
  return i < 0 ? null : { id: setups[i].id, name: setups[i].name }
}

/** Has the part anything in it yet (a sketch, a feature or a body)? A part made a moment ago is not
 *  offered to a setup until it has. */
function useHasContent(part: LibraryPart | undefined): boolean {
  const snap = useModelSnapshot()
  if (part === undefined) return false
  if (part.kind !== 'model-item') return true
  return part.geometryIds.length > 0 || snap.features.some(f => !f.genesis)
}

/** The "Goes into" chip: where a new part goes once it holds something, while there is a choice. */
function GoesInto({ partId }: { partId: string }) {
  const b = useText('ui2-design.s2')
  const p = usePendingDestination(partId)
  const project = useCamStore(s => s.project)
  if (p === undefined || !p.ask) return null
  const choices = destinationChoices(project)
  const here = destinationLabel(project, p.dest)
  return (
    <MenuButton
      label={b('tipGoesInto')} testId="design-goes-into"
      items={choices.map(c => ({ id: c.id, label: c.label, current: c.label === here, run: () => { chooseDestination(partId, c.dest) } }))}
      trigger={(_open, toggle) => (
        <Button kind="momentary" form="small" icon="link" testId="design-goes-into-chip"
          label={b('goesInto', { place: here })} hint={b('tipGoesInto')} onPress={toggle} />
      )}
    />
  )
}

/** Go to a setup the part is used in (the part bar's "back to the setup" before option C). */
function goToSetup(setupId: string): void {
  forgetDesignTrip()
  const s = useCamStore.getState()
  if (s.project.activeSetupId !== setupId) s.setActiveSetup(setupId)
  enterWorkspace('setup')
}

export function PartCard({ partId }: { partId: string }) {
  const b = useText('ui2-design.s2')
  const d = useText('ui2-design.m3b6')
  const dv = useText('ui2-design.docviews')
  const t = useText('ui2-model.wo3310')
  const parts = useLibrary()
  const part = parts.find(p => p.id === partId)
  const active = useActiveSetup()
  const hasContent = useHasContent(part)
  const units = useCamStore(s => s.appSettings.displayUnits)
  const snap = useModelSnapshot()
  const views = useNamedViews(partId)
  const saveView = useSaveView()
  const waiting = usePendingDestination(partId)?.ask === true
  // W2: a part opened from Setup keeps its way back to that setup
  const setups = useCamStore(s => s.project.setups)
  const tripId = useDesignTripSetupId()
  const trip = setups.find(x => x.id === tripId)
  // one Revert at a time (it waits for the confirm)
  const busy = useRef(false)
  if (part === undefined) return null
  const ref = linkRefOf(part)
  const usedIn = part.usedIn
  const offer = !waiting && active !== null && ref !== null && hasContent && !usedIn.some(c => c.setupId === active.id)
  // a part being made is 3D once it has a body, as the switch's badge says
  const solid = part.definition === '3d' || snap.bodies.length > 0
  const none = b('none')
  const revert = () => {
    if (busy.current) return
    busy.current = true
    void revertPart().finally(() => { busy.current = false })
  }
  return (
    <div className="ui2-model-card" data-testid="design-part-card" data-part={partId}>
      <Card title={part.name} testId="design-part-card-body" footer={{ cancel: { label: b('revert'), onPress: revert } }}>
        <Section testId="design-part-section" caption={b('partSection')} summary={`${solid ? d('badge3d') : d('badge2d')} · ${units === 'inch' ? 'in' : 'mm'}`}>
          {ref !== null && (
            <PropRow testId="design-part-config" label={b('configuration')}>
              <ConfigSwitch partId={partId} />
            </PropRow>
          )}
        </Section>
        {/* B-05: "Used in N places ▾" lists every place (bed, setup, turned over) and offers Save as
            new part; each setup below is a way there */}
        <Section testId="design-part-used-in" caption={b('usedIn')} summary={usedIn.length === 0 ? none : undefined}
          actions={ref === null ? undefined : <PlacesMenu partId={partId} copyRef={ref} />}>
          {usedIn.map(c => (
            <PropRow key={c.setupId} testId={`design-used-in-${c.setupId}`} label={b('setupWord')}>
              <Button kind="momentary" form="text" emphasis="ghost" testId={`design-go-setup-${c.setupId}`} label={c.name}
                hint={b('tipOpenSetup', { name: c.name })} onPress={() => goToSetup(c.setupId)} />
            </PropRow>
          ))}
          {/* C-22: a part no setup holds says so; Add to the active setup follows it */}
          {!waiting && usedIn.length === 0 && ref !== null && hasContent && (
            <p className="ui2-model-hint" data-testid="design-not-in-setup" data-tooltip={d('tipNotInSetup')}>{d('notInSetup')}</p>
          )}
          {/* a new part joins a stock (the owner 11-04): with more than one place it could go, the
              card says where it goes, preselected, and the user may change it until the part settles */}
          <GoesInto partId={partId} />
          {(trip !== undefined || offer) && (
            <div className="ui2-design-part-acts">
              {trip !== undefined && (
                <Button kind="momentary" form="small" icon="left" testId="design-back-to-setup"
                  label={d('backToSetup', { name: trip.name })} hint={d('tipBackToSetup', { name: trip.name })} onPress={() => goToSetup(trip.id)} />
              )}
              {offer && active !== null && ref !== null && (
                <Button kind="momentary" form="small" icon="link" testId="design-add-to-setup"
                  label={d('addToSetup', { name: active.name })} hint={d('tipAddToSetup', { name: active.name })}
                  onPress={() => { addPartsToSetup(active.id, [ref]) }} />
              )}
            </div>
          )}
        </Section>
        <Section testId="design-part-document" caption={dv('sectionDocument')} summary={units === 'inch' ? 'in' : 'mm'} defaultOpen={false}>
          <DocumentFields />
        </Section>
        <Section testId="design-part-views" caption={dv('sectionViews')} summary={views.length === 0 ? none : String(views.length)}
          actions={saveView === null ? undefined : (
            <IconButton label={dv('saveView')} testId="model-views-save" onPress={saveView}><Glyph id="camera" size={14} aria-hidden="true" /></IconButton>
          )}>
          <NamedViewRows />
        </Section>
        <Section testId="design-part-parameters" caption={t('sectionParameters')} summary={snap.parameters.length === 0 ? none : String(snap.parameters.length)} defaultOpen={snap.parameters.length > 0}>
          <ParameterRows />
        </Section>
      </Card>
    </div>
  )
}
