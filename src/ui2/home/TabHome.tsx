// Design redo step 6 (8-smart-home-per-tab.png): one Home button, a home for each tab. The home of
// the tab on screen opens in a kit Window: the starting point for the job that tab does, with Main
// Home one click further. Every row and button runs what the tab's own ribbon or menu runs (a
// registered command with explicit targets, else today's store action), so nothing here is a
// second way of doing a job.
import { useMemo, useState, type ReactNode } from 'react'
import { BrowserRow, Button, TextField, Window } from '../../components/kit'
import type { CommandId } from '../../commands'
import { useText } from '../../i18n'
import { useCamStore } from '../../store'
import { useMachineControl } from '../../store/machineControlStore'
import { useWorkspaceRegistry } from '../registry'
import { enterTab, enterWorkspace, useActiveTab, type Tab } from '../shell/workspaces'
import { runWithTargets, type WorkflowTargets } from '../workflow/targets'
import { openMachineWindow } from '../machine/windowState'
import { partsLibrary, type LibraryPart } from '../model/partsLibraryModel'
import { importPart, newPart, openPart } from '../model/newPart'
import { importGeometry } from './homeModel'
import { useRunLog, type RunLogEntry } from './runLog'
import { bedRows, designGroups, setupRows, type HomeSetupRow, type SetupState } from './tabHomeModel'
import { openMainHome, useTabHome } from './tabHomeState'
import { HomeCrumb } from './HomeCrumb'
import './home.css'

type Words = ReturnType<typeof useText<'ui2-home.step6'>>

const TONE: Readonly<Record<SetupState, 'ok' | 'warn' | 'err' | undefined>> = {
  'no-ops': undefined, 'needs-recalc': 'warn', errors: 'err', ready: 'ok',
}
const STATE_KEY = {
  'no-ops': 'noOps', 'needs-recalc': 'needsRecalc', errors: 'hasErrors', ready: 'readyToPost',
} as const satisfies Record<SetupState, string>

/** Closes the home, shows `tab`, then runs `then` once the tab is drawn (its ribbon buttons, which
 *  some commands open their menus under, are on screen by then). */
function useGo(): (tab: Tab, then?: () => void) => void {
  const hide = useTabHome(s => s.hide)
  return (tab, then) => {
    hide()
    enterTab(tab)
    if (then) setTimeout(then, 0)
  }
}

/** Runs a registered command with explicit targets (the way a workflow names its setup), else
 *  `fallback`. */
function useRun(): (id: CommandId, targets: WorkflowTargets, fallback?: () => void) => void {
  const registry = useWorkspaceRegistry()
  return (id, targets, fallback) => {
    if (!registry.commandRegistry.get(id)) { fallback?.(); return }
    void runWithTargets(registry.commandRegistry, id, targets)
  }
}

function Group({ title, testId, children }: { title: string; testId: string; children: ReactNode }) {
  return (
    <section className="ui2-tabhome-group" data-testid={testId}>
      <h3>{title}</h3>
      <div role="tree" aria-label={title} className="ui2-tabhome-rows">{children}</div>
    </section>
  )
}

function Actions({ children }: { children: ReactNode }) {
  return <div className="ui2-tabhome-actions">{children}</div>
}

function act(testId: string, icon: string, label: string, onPress: () => void, hint?: string, primary = false) {
  return <Button kind="momentary" emphasis={primary ? 'primary' : 'secondary'} testId={testId} icon={icon} label={label} hint={hint} onPress={onPress} />
}

function setupMeta(t: Words, row: HomeSetupRow): string {
  return `${t('partCount', { count: row.parts })} · ${t('opCount', { count: row.ops })}`
}

// ---------------------------------------------------------------- Setup home
function SetupHome({ t }: { t: Words }) {
  const project = useCamStore(s => s.project)
  const beds = useMemo(() => bedRows(project), [project])
  const go = useGo()
  const run = useRun()
  const openSetup = (id: string) => go('setup', () => useCamStore.getState().setActiveSetup(id))
  return (
    <>
      <Actions>
        {act('ui2-tabhome-new-setup', 'setup-new', t('newSetup'), () => go('setup', () => run('setup.newSetup', {})), undefined, true)}
        {act('ui2-tabhome-new-bed', 'bed', t('newBed'), () => go('setup', () => run('setup.newBed', {})))}
        {act('ui2-tabhome-import', 'import-part', t('importPart'), () => go('setup', () => run('setup.import', {}, importGeometry)), t('importTip'))}
      </Actions>
      <Group title={t('beds')} testId="ui2-tabhome-beds">
        {beds.map(bed => (
          <div key={bed.id} role="group">
            <BrowserRow depth={0} icon="bed" name={bed.name} meta={bed.machine} testId={`ui2-tabhome-bed-${bed.id}`} />
            {bed.setups.length === 0 && <BrowserRow depth={1} icon="work-origin" name={t('noSetups')} muted />}
            {bed.setups.map(s => (
              <BrowserRow key={s.id} depth={1} icon="work-origin" name={s.name} meta={setupMeta(t, s)} selected={s.active}
                testId={`ui2-tabhome-setup-${s.id}`} onSelect={() => openSetup(s.id)} />
            ))}
          </div>
        ))}
      </Group>
    </>
  )
}

// ---------------------------------------------------------------- Design home
function DesignHome({ t }: { t: Words }) {
  const geometry = useCamStore(s => s.project.geometry)
  const workholding = useCamStore(s => s.project.workholding)
  const setups = useCamStore(s => s.project.setups)
  const modelItems = useCamStore(s => s.project.modelItems)
  const stocks = useCamStore(s => s.project.stocks)
  const beds = useCamStore(s => s.project.beds)
  const machine = useCamStore(s => s.project.machine)
  const [find, setFind] = useState('')
  const parts = useMemo(() => partsLibrary({ geometry, workholding, setups, modelItems, stocks }), [geometry, workholding, setups, modelItems, stocks])
  const groups = useMemo(() => designGroups({ geometry, workholding, setups, beds, machine }, parts, find), [geometry, workholding, setups, beds, machine, parts, find])
  const go = useGo()
  const open = (p: LibraryPart) => go('design', () => openPart(p))
  return (
    <>
      <Actions>
        <span className="ui2-tabhome-find"><TextField testId="ui2-tabhome-find" ariaLabel={t('findPart')} placeholder={t('findPart')} value={find} onChange={setFind} /></span>
        {act('ui2-tabhome-new-part', 'plus', t('newPart'), () => go('design', () => { newPart() }), undefined, true)}
        {act('ui2-tabhome-import-part', 'import-part', t('importPart'), () => go('design', importPart))}
      </Actions>
      {parts.length === 0 && <p className="ui2-settings-hint">{t('noParts')}</p>}
      {parts.length > 0 && groups.length === 0 && <p className="ui2-settings-hint">{t('noMatch')}</p>}
      {groups.map(g => (
        <Group key={g.setupId ?? 'loose'} testId={`ui2-tabhome-parts-${g.setupId ?? 'loose'}`}
          title={g.setup === null ? t('notInSetup') : g.bed === null ? g.setup : `${g.bed} › ${g.setup}`}>
          {g.parts.map(p => (
            <BrowserRow key={p.id} depth={0} icon={p.definition === '3d' ? 'extrude' : 'new-sketch'} name={p.name}
              meta={p.definition === '3d' ? t('badge3d') : t('badge2d')} testId={`ui2-tabhome-part-${p.id}`} onSelect={() => open(p)} />
          ))}
        </Group>
      ))}
    </>
  )
}

// ---------------------------------------------------------------- Toolpath home
function ToolpathHome({ t }: { t: Words }) {
  const project = useCamStore(s => s.project)
  const rows = useMemo(() => setupRows(project), [project])
  const go = useGo()
  const run = useRun()
  const select = (id: string) => useCamStore.getState().setActiveSetup(id)
  const stale = rows.filter(r => r.state === 'needs-recalc' || r.state === 'errors').map(r => r.id)
  return (
    <>
      <Actions>
        {act('ui2-tabhome-generate-all', 'generate-all', t('generateAll'), () => go('toolpath', () => run('toolpath.generateAll', { setupIds: stale })), undefined, stale.length > 0)}
        {act('ui2-tabhome-post-all', 'setup-sheet', t('postAll'), () => go('toolpath', () => run('toolpath.post', {})), t('postAllTip'))}
      </Actions>
      <Group title={t('setups')} testId="ui2-tabhome-setups">
        {rows.length === 0 && <BrowserRow depth={0} icon="work-origin" name={t('noSetups')} muted />}
        {rows.map(r => (
          <BrowserRow key={r.id} depth={0} icon="work-origin" name={r.name} status={TONE[r.state]} selected={r.active}
            meta={`${t('opCount', { count: r.ops })} · ${t(STATE_KEY[r.state])}`} testId={`ui2-tabhome-tp-${r.id}`}
            onSelect={() => go('toolpath', () => select(r.id))}
            actions={<>
              {(r.state === 'needs-recalc' || r.state === 'errors') && <Button kind="momentary" form="icon" emphasis="ghost" icon="refresh" label={t('generateTip')} testId={`ui2-tabhome-gen-${r.id}`}
                onPress={() => go('toolpath', () => { select(r.id); run('toolpath.generateAll', { setupIds: [r.id] }) })} />}
              {r.ops > 0 && <Button kind="momentary" form="icon" emphasis="ghost" icon="circle-play" label={t('simulateTip')} testId={`ui2-tabhome-sim-${r.id}`}
                onPress={() => { useTabHome.getState().hide(); select(r.id); enterWorkspace('simulate') }} />}
              {r.state === 'ready' && <Button kind="momentary" form="icon" emphasis="ghost" icon="file-export" label={t('postTip')} testId={`ui2-tabhome-post-${r.id}`}
                onPress={() => run('post.export', { setupId: r.id })} />}
              {r.state === 'ready' && <Button kind="momentary" form="icon" emphasis="ghost" icon="send" label={t('sendTip')} testId={`ui2-tabhome-send-${r.id}`}
                onPress={() => { useTabHome.getState().hide(); run('post.sendToControl', { setupId: r.id }) }} />}
            </>}
          />
        ))}
      </Group>
    </>
  )
}

// ---------------------------------------------------------------- Control home
function runOutcome(t: Words, r: RunLogEntry): string {
  return r.outcome === 'finished' ? t('runFinished') : r.outcome === 'failed' ? t('runFailed', { line: r.line.toLocaleString() }) : t('runStopped', { line: r.line.toLocaleString() })
}

function ControlHome({ t }: { t: Words }) {
  const project = useCamStore(s => s.project)
  const phase = useMachineControl(s => s.connectionPhase)
  const job = useMachineControl(s => s.job)
  const loaded = useMachineControl(s => s.programText !== null)
  const runs = useRunLog()
  const rows = useMemo(() => setupRows(project).filter(r => r.state === 'ready'), [project])
  const go = useGo()
  const run = useRun()
  const status = phase === 'connected' ? t('connected') : phase === 'connecting' ? t('connecting') : t('offline')
  const tools = job.toolChanges.filter((c, i, all) => all.findIndex(o => o.label === c.label) === i)
  return (
    <>
      <Actions>
        {act('ui2-tabhome-connect', 'machine', t('goConnect'), () => go('control'), t('goConnectTip'), phase !== 'connected')}
        {act('ui2-tabhome-machine-settings', 'settings', t('machineSettings'), () => { useTabHome.getState().hide(); openMachineWindow() })}
      </Actions>
      <Group title={t('machine')} testId="ui2-tabhome-machine">
        <BrowserRow depth={0} icon="machine" name={project.machine.name} meta={status} status={phase === 'connected' ? 'ok' : undefined} onSelect={() => go('control')} />
      </Group>
      <Group title={t('loaded')} testId="ui2-tabhome-loaded">
        {loaded
          ? <BrowserRow depth={0} icon="file-recent" name={job.name ?? t('loaded')} meta={job.phase === 'failed' ? t('runFailed', { line: job.ackedSourceLine.toLocaleString() }) : undefined}
            status={job.phase === 'failed' ? 'err' : undefined} onSelect={() => go('control')} />
          : <BrowserRow depth={0} icon="file-recent" name={t('nothingLoaded')} muted />}
      </Group>
      <Group title={t('readySetups')} testId="ui2-tabhome-ready">
        {rows.length === 0 && <BrowserRow depth={0} icon="work-origin" name={t('noneReady')} muted />}
        {rows.map(r => (
          <BrowserRow key={r.id} depth={0} icon="work-origin" name={r.name} meta={t('opCount', { count: r.ops })} status="ok" testId={`ui2-tabhome-ready-${r.id}`}
            onSelect={() => { useTabHome.getState().hide(); run('post.sendToControl', { setupId: r.id }) }}
            actions={<Button kind="momentary" form="icon" emphasis="ghost" icon="send" label={t('sendTip')}
              onPress={() => { useTabHome.getState().hide(); run('post.sendToControl', { setupId: r.id }) }} />} />
        ))}
      </Group>
      <Group title={t('toolsNeeded')} testId="ui2-tabhome-tools">
        {tools.length === 0 && <BrowserRow depth={0} icon="tool" name={t('noTools')} muted />}
        {tools.map(c => <BrowserRow key={`${c.sourceLine}-${c.label}`} depth={0} icon="tool" name={c.label} />)}
      </Group>
      <Group title={t('recentRuns')} testId="ui2-tabhome-runs">
        {runs.length === 0 && <BrowserRow depth={0} icon="file-recent" name={t('noRuns')} muted />}
        {runs.slice(0, 5).map(r => (
          <BrowserRow key={r.endedAt} depth={0} icon="file-recent" name={`${r.job} · ${r.machine}`} meta={runOutcome(t, r)}
            status={r.outcome === 'finished' ? 'ok' : r.outcome === 'failed' ? 'err' : 'warn'} />
        ))}
      </Group>
    </>
  )
}

const BODIES: Readonly<Record<Tab, (p: { t: Words }) => ReactNode>> = {
  setup: SetupHome, design: DesignHome, toolpath: ToolpathHome, control: ControlHome,
}


/** The tab home window (mounted once at the root of the New UI). */
export function TabHome() {
  const t = useText('ui2-home.step6')
  const shell = useText('ui2-settings-home.wo3304')
  const open = useTabHome(s => s.open)
  const hide = useTabHome(s => s.hide)
  const tab = useActiveTab()
  if (!open) return null
  const Body = BODIES[tab]
  return (
    <Window open testId="ui2-tabhome-window" title={t(`title_${tab}`)} icon="home" closeLabel={shell('close')} onClose={hide}
      headerStart={<HomeCrumb testId="ui2-tabhome-main" label={t('mainHome')} hint={t('mainHomeTip')} onPress={openMainHome} />}>
      <div className="ui2-tabhome" data-testid="ui2-tabhome" data-tab={tab}>
        <Body t={t} />
      </div>
    </Window>
  )
}
