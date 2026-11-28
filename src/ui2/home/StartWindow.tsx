import { unitPrefsFrom } from '../../lib/units/format/appPrefs'
import { useUiPrefs } from '../../store/uiPrefs'
// WO-3304 (MISFIT-HOMES M20): the start page, Home. Each start of the app opens it unless "Show
// Home at startup" is off: Start here, new, open, recent and examples, in a kit Window. It replaces
// the classic startup picker in the New UI and keeps the machine-choice gate that picker carried.
// Design redo step 6 (9-main-home.png): it is Main Home, one level above the tab homes (the app
// bar's Home opens this directly). It holds what is unique
// to LienCAM: recent jobs with their machining state, your machines, the run log and the shared
// libraries; the app's own items (Settings, Help) sit in the rail at the left.
import { useEffect, useState, useSyncExternalStore, type CSSProperties } from 'react'
import { BrowserRow, Button, Toggle, Tooltip, WarnSign, Window } from '../../components/kit'
import { ProjectPicture, useProjectPickerModel, useStartupGate } from '../../components/modals/DemoExamplePickerModal'
import { useGuidedSetup } from '../../components/modals/GuidedSetupModal'
import { openReportProblem } from '../../components/modals/ReportProblemModal'
import { useText } from '../../i18n'
import { useCamStore } from '../../store'
import { machineTravel } from '../../types'
import { units } from '../../lib/units'
import { useMachineControl } from '../../store/machineControlStore'
import { controllerNameFromRegistry } from '../../lib/machine/backendRegistry'
import { projectPreviews, subscribeProjectPreviews } from '../../lib/projectOpen/previews'
import { useProjectPicker } from '../../lib/projectOpen/picker'
import { projectHost, type RecentProject } from '../../lib/projectOpen/host'
import { openHelpTopic } from '../../help/helpOpen'
import { openMachineDefinition, openMachineWindow, openMachineWindowForNew } from '../machine/windowState'
import { openSettings } from '../settings/openSettings'
import { openShopLibrary } from '../shop-library/windowState'
import { useAboutWindow } from './aboutWindow'
import { homeAtStart, homeExamples, importGeometry, newProject, setHomeAtStart, setHomeExamples } from './homeModel'
import { useJobLedger, watchJobs } from './jobLedger'
import { useLibraryWindow } from './libraryStores'
import { useRunLog, watchRuns, type RunLogEntry } from './runLog'
import type { JobSummary } from './tabHomeModel'
import './home.css'

type Words = ReturnType<typeof useText<'ui2-home.step6'>>
type LibWords = ReturnType<typeof useText<'ui2-home.libraries'>>

/** One recent job's card: the desktop's recent entry (a file to open) and what this computer last
 *  saw of its machining state, matched by name. */
interface JobCard {
  readonly name: string
  readonly recent: RecentProject | null
  readonly summary: JobSummary | null
}

function jobCards(recents: readonly RecentProject[], ledger: readonly JobSummary[]): JobCard[] {
  const cards: JobCard[] = recents.map(r => ({ name: r.name, recent: r, summary: ledger.find(s => s.name === r.name) ?? null }))
  for (const s of ledger) if (!cards.some(c => c.name === s.name)) cards.push({ name: s.name, recent: null, summary: s })
  return cards
}

type Tone = 'ok' | 'warn' | 'err' | 'none'

/** The card's state line: a stopped run first (it is waiting on the operator), then setups that
 *  need recalculating, then ready to post. */
function jobState(t: Words, summary: JobSummary | null, lastRun: RunLogEntry | undefined): { text: string; tone: Tone } | null {
  if (lastRun && lastRun.outcome === 'stopped') return { text: t('stateStopped', { line: lastRun.line.toLocaleString() }), tone: 'err' }
  if (lastRun && lastRun.outcome === 'failed') return { text: t('stateFailed', { line: lastRun.line.toLocaleString() }), tone: 'err' }
  if (!summary) return null
  if (summary.needsRecalc > 0) return { text: t('stateRecalc', { count: summary.needsRecalc }), tone: 'warn' }
  if (summary.ops === 0) return { text: t('stateNoOps'), tone: 'none' }
  if (lastRun && lastRun.outcome === 'finished' && Date.parse(lastRun.endedAt) >= Date.parse(summary.seenAt)) return { text: t('stateFinished'), tone: 'ok' }
  return { text: t('stateReady'), tone: 'ok' }
}

function runText(t: Words, r: RunLogEntry): string {
  const outcome = r.outcome === 'finished' ? t('runFinished') : r.outcome === 'failed' ? t('runFailed', { line: r.line.toLocaleString() }) : t('runStopped', { line: r.line.toLocaleString() })
  return t('runRow', { when: new Date(r.endedAt).toLocaleString(), machine: r.machine, job: r.job, minutes: r.minutes, outcome })
}

/** The rail: projects, the shared libraries, then the app. Each runs what the File and Help menus
 *  run. */
function Rail({ t, lib, home, close, openFile }: { t: Words; lib: LibWords; home: HomeWords; close(): void; openFile(): void }) {
  const openModal = (id: string) => useCamStore.getState().openModal(id)
  const library = (w: 'blocks' | 'templates' | 'recipes' | 'recover') => () => useLibraryWindow.getState().show(w)
  const item = (id: string, icon: string, label: string, run: () => void, keepOpen = false) => (
    <Button key={id} kind="momentary" form="text" emphasis="ghost" icon={icon} testId={`ui2-main-rail-${id}`} label={label}
      onPress={() => { if (!keepOpen) close(); run() }} />
  )
  return (
    <nav className="ui2-main-rail" aria-label={t('rail')} data-testid="ui2-main-rail">
      <div className="ui2-main-rail-band">
        {item('new', 'file-new', home('startNewProject'), () => void newProject())}
        {item('open', 'folder', home('startOpen'), openFile, true)}
        {item('import', 'import-part', t('importAPart'), importGeometry)}
        {item('recover', 'reset', lib('recoverAutosaves'), library('recover'))}
        {item('backup', 'storage', t('backup'), () => openSettings('userdata'))}
      </div>
      <div className="ui2-main-rail-band">
        {item('machines', 'machine', t('machines'), openMachineWindow)}
        {item('tools', 'tool', t('toolLibrary'), () => openModal('tool-library'))}
        {item('shop', 'library', t('shopLibrary'), () => openShopLibrary())}
        {item('blocks', 'block', lib('blockLibrary'), library('blocks'))}
        {item('templates', 'bed', lib('projectTemplates'), library('templates'))}
        {item('recipes', 'feeds', lib('machiningRecipes'), library('recipes'))}
        {item('posts', 'post-import', t('postProcessors'), () => openMachineDefinition('controller'))}
      </div>
      <div className="ui2-main-rail-band">
        {item('settings', 'settings', t('settings'), () => openSettings())}
        {item('shortcuts', 'keyboard', t('shortcuts'), () => openSettings('shortcuts'))}
        {item('help', 'help', t('helpTroubleshooting'), () => openModal('help'))}
        {item('report', 'warn', t('reportProblem'), openReportProblem)}
        {item('about', 'info', t('about'), () => useAboutWindow.getState().show())}
      </div>
    </nav>
  )
}

function Machines({ t, close }: { t: Words; close(): void }) {
  const library = useCamStore(s => s.machineLibrary)
  const current = useCamStore(s => s.project.machine)
  const phase = useMachineControl(s => s.connectionPhase)
  const displayUnits = useCamStore(s => s.appSettings.displayUnits)
  const language = useUiPrefs(s => s.language)
  const prefs = unitPrefsFrom(displayUnits, language)
  const machines = library.some(m => m.id === current.id) ? library : [current, ...library]
  return (
    <section data-testid="ui2-start-machines">
      <h3>{t('yourMachines')}</h3>
      <div role="tree" aria-label={t('yourMachines')} className="ui2-main-rows">
        {machines.map(m => {
          const travel = machineTravel(m)
          const length = (v: number) => units.formatLength(v, { prefs, withUnit: false, precision: displayUnits === 'inch' ? 4 : 1, trim: true })
          const here = m.id === current.id
          const state = here && phase === 'connected' ? t('connected') : here ? t('inUse') : t('offline')
          return (
            <BrowserRow key={m.id} depth={0} icon="machine" name={m.name} testId={`ui2-start-machine-${m.id}`}
              status={here && phase === 'connected' ? 'ok' : undefined}
              meta={`${t('machineCap', { controller: controllerNameFromRegistry(m.controller), x: length(travel.x), y: length(travel.y), z: length(travel.z), unit: units.unitLabel('length', prefs) })} · ${state}`}
              onSelect={() => { close(); openMachineDefinition('overview', here ? null : m.id) }} />
          )
        })}
      </div>
      <div className="ui2-start-actions">
        <Button kind="momentary" icon="plus" testId="ui2-start-add-machine" label={t('addMachine')} onPress={() => { close(); openMachineWindowForNew() }} />
      </div>
    </section>
  )
}

function RunLogSection({ t }: { t: Words }) {
  const runs = useRunLog()
  return (
    <section data-testid="ui2-start-runlog">
      <h3>{t('runLog')}</h3>
      {runs.length === 0
        ? <p className="ui2-settings-hint" data-tooltip={t('runLogEmpty')}>{t('noneYet')}</p>
        : <ul className="ui2-main-runlog">{runs.slice(0, 8).map(r => <li key={r.endedAt} data-outcome={r.outcome}>{runText(t, r)}</li>)}</ul>}
    </section>
  )
}

type HomeWords = ReturnType<typeof useText<'ui2-settings-home.wo3304'>>

function StartPage({ section, onExampleOpened }: { section: 'recent' | 'examples'; onExampleOpened(id: string): void }) {
  const t = useText('ui2-settings-home.wo3304')
  const w = useText('ui2-home.step6')
  const lib = useText('ui2-home.libraries')
  const guided = useText('guided-setup.wo3256')
  const close = () => useProjectPicker.getState().close()
  const m = useProjectPickerModel({ initialSection: section, onExampleOpened, onOpened: close })
  const [atStart, setAtStart] = useState(homeAtStart)
  const [showExamples, setShowExamples] = useState(homeExamples)
  const ledger = useJobLedger()
  const previews = useSyncExternalStore(subscribeProjectPreviews, projectPreviews, projectPreviews)
  const runs = useRunLog()
  const openName = useCamStore(s => (s.project.setups.length > 0 ? s.project.name : null))
  const cards = jobCards(m.desktop ? m.recents : [], ledger)
  const openCard = (card: JobCard) => {
    if (card.recent) { m.openFile(card.recent.path); return }
    if (card.name === openName) { close(); return }
    m.openFile()
  }
  return (
    <>
      <Window open size="full" testId="ui2-start-window" title={t('startTitle')} icon="home" closeLabel={t('close')} onClose={() => { if (!m.busy) close() }}>
        <div className="ui2-mainhome" inert={m.confirmPending || undefined}>
          <Rail t={w} lib={lib} home={t} close={close} openFile={() => m.openFile()} />
          <div className="ui2-start" data-testid="ui2-start-page">
            <div className="ui2-start-strip" data-testid="ui2-start-actions">
              <section data-testid="ui2-start-new">
                <h3>{t('startNew')}</h3>
                <div className="ui2-start-actions">
                  <Button kind="momentary" emphasis="primary" icon="file-new" testId="ui2-start-new-project" label={t('startNewProject')} hint={w('newProjectCap')} onPress={() => { close(); void newProject() }} />
                </div>
              </section>
              <section data-testid="ui2-start-open">
                <h3>{t('startOpen')}</h3>
                <div className="ui2-start-actions">
                  <Button kind="momentary" icon="folder" testId="ui2-start-browse" label={t('startBrowse')} hint={w('openCap')} onPress={() => m.openFile()} />
                  <Button kind="momentary" icon="file-import" testId="ui2-start-import" label={w('importAPart')} hint={w('importAPartCap')} onPress={() => { close(); importGeometry() }} />
                </div>
              </section>
              <section data-testid="ui2-start-here">
                <h3>{t('startHere')}</h3>
                <div className="ui2-start-actions">
                  <Button kind="momentary" icon="help" testId="ui2-start-getting-started" label={t('startGettingStarted')} hint={w('startHereCap')} onPress={() => { close(); openHelpTopic('welcome-overview', null) }} />
                  {m.startChoice && <Button kind="momentary" icon="tour" testId="ui2-start-guided" label={guided('openerButton')} onPress={() => { close(); useGuidedSetup.getState().show() }} />}
                </div>
              </section>
            </div>
            <section data-testid="ui2-start-recent">
              <h3>{w('recentJobs')}</h3>
              {cards.length === 0 && (!m.desktop || !m.recentsLoading)
                ? <p className="ui2-settings-hint" data-tooltip={t('startRecentEmpty')}>{w('noneYet')}</p>
                : (
                  <div className="ui2-start-grid" style={{ '--n': cards.length } as CSSProperties}>
                    {cards.map(card => {
                      const state = jobState(w, card.summary, runs.find(r => r.project === card.name))
                      const s = card.summary
                      const detail = card.recent?.missing === true ? t('startMissing')
                        : s ? [w('bedCount', { count: s.beds }), w('setupCount', { count: s.setups }), ...s.machines].join(' · ')
                          : card.recent ? new Date(card.recent.openedAt).toLocaleString() : ''
                      return (
                        <div key={card.recent?.path ?? `job:${card.name}`} className="ui2-start-job" data-testid="ui2-start-job">
                          <Tooltip text={card.recent ? `${card.name} · ${card.recent.path}` : w('openJobTip', { name: card.name })}><button type="button" className="ui2-start-card" disabled={m.busy || card.recent?.missing === true} onClick={() => openCard(card)}>
                            <ProjectPicture src={card.recent ? card.recent.thumbnail : previews.find(row => row.id === card.summary?.id)?.thumbnail} emptyLabel={t('noPreview')} />
                            <span className="ui2-start-card-text">
                            <strong><span className="ui2-start-title">{card.name}</span>{card.name === openName && <span className="ui2-start-now"> · {w('thisJob')}</span>}</strong>
                            <small className="ui2-start-detail">{detail}</small>
                            {state && <small className="ui2-start-state" data-tone={state.tone} data-testid="ui2-start-job-state">{state.text}</small>}
                            </span>
                          </button></Tooltip>
                          {card.recent && <Button kind="momentary" form="small" label={t('startRemove', { name: card.name })} onPress={() => { const path = card.recent!.path; void m.runOpen(`remove:${path}`, async () => { await projectHost()!.removeRecentProject(path); m.setRecents(await projectHost()!.recentProjects()) }) }} />}
                        </div>
                      )
                    })}
                  </div>
                )}
            </section>
            <Machines t={w} close={close} />
            <RunLogSection t={w} />
            <section data-testid="ui2-start-examples">
              <div className="ui2-start-head">
                <h3 data-tooltip={t('startExamplesNote')}>{w('samples')}</h3>
                <Toggle testId="ui2-start-show-examples" label={t('startShowExamples')} ariaLabel={t('startShowExamples')} on={showExamples} onChange={on => { setHomeExamples(on); setShowExamples(on) }} />
              </div>
              {showExamples && <div className="ui2-start-grid" style={{ '--n': m.examples.length } as CSSProperties}>
                {m.examples.map(example => (
                  <Tooltip key={example.path} text={`${example.label} · ${example.group}`}><button type="button" className="ui2-start-card" data-example-url={example.url} disabled={m.busy} onClick={() => void m.openExample(example)}>
                    <ProjectPicture src={example.thumbnail} emptyLabel={t('noPreview')} />
                    <span className="ui2-start-card-text">
                      <strong><span className="ui2-start-title">{example.label}</span></strong>
                      <small className="ui2-start-wrap">{m.loading === example.path ? t('startOpening') : example.group}</small>
                    </span>
                  </button></Tooltip>
                ))}
              </div>}
            </section>
            {/* P11-14 (owner 11-25): a project that would not open is a sign, its words on hover */}
            {m.error !== null && <span className="kit-signed ui2-start-error"><WarnSign tone="error" testId="ui2-start-error" text={m.error} /></span>}
            <Toggle testId="ui2-start-at-launch" label={t('startAtLaunch')} ariaLabel={t('startAtLaunch')} on={atStart} onChange={on => { setHomeAtStart(on); setAtStart(on) }} />
          </div>
        </div>
      </Window>
    </>
  )
}

/** The start page window (mounted once at the root of the New UI) with the startup gate and the
 *  machine choice the classic picker carried. Open while the shared project picker is open, so
 *  Home, the ribbon's Open and a fresh visit all show it. It also starts the run log and the job
 *  ledger, which note runs and job states while the app runs. */
export function StartWindow() {
  const { pickerOpen, section, setExampleProjectId } = useStartupGate()
  useEffect(() => { watchRuns(); watchJobs() }, [])
  return (
    <>
      {pickerOpen && <StartPage section={section ?? 'recent'} onExampleOpened={setExampleProjectId} />}
    </>
  )
}
