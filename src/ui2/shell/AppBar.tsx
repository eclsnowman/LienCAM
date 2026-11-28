// WO-3285 (UI M2 W1-H) and WO-3304 (W2-11, lane B5): the app bar (spec 6.1, the M1 and plan pictures).
// The logo, Home, Save, Undo and Redo (icons; Undo and Redo act on the active workspace's history),
// the four workspace tabs, the document tabs with the open-progress spinner, then at the right command
// search, the machine pill (and any status item a lane
// registers), the Tool library, the assistant badge, Settings, Help, and last the test-drive
// controls: theme, interface scale and the way back to the classic interface. Those are dev-only
// (a dev build, or `?dev=1`); Settings > Appearance is where an operator changes the look.
import { createElement, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { useText } from '../../i18n'
import { Button, Select, Tooltip } from '../../components/kit'
import { UI2_THEME_IDS, type Ui2ThemeId } from '../../theme/tokens'
import { useCamStore } from '../../store'
import { AssistantBadge } from '../home/AssistantBadge'
import { HelpMenu } from '../home/HelpMenu'
import { HomeMenu } from '../home/HomeMenu'
import { ProjectName } from '../home/ProjectName'
import { newProject, useActiveHistory, useHomeAtStart } from '../home/homeModel'
import { openMainHome } from '../home/tabHomeState'
import { useAppBarItems } from '../home/registryAccess'
import { LOOK_EVENT, type LookChange } from '../settings/appearance'
import { MachineStatusHost } from './hosts'
import { CommandSearch, WorkspaceTabs } from './RibbonBand'
import { SCALE_CHOICES, isScaleChoice, type ScaleChoice, type ShellPrefs } from './prefs'

/** The theme and scale test-drive controls show only when the address carries `dev=1`; an operator
 *  changes the look in Settings > Appearance, and goes back to the Classic UI from the Help menu. */
export function testControlsShown(): boolean {
  try { return new URLSearchParams(window.location.search).get('dev') === '1' } catch { return false }
}

const THEME_LABEL = { dark: 'themeDark', amber: 'themeAmber', light: 'themeLight' } as const satisfies Record<Ui2ThemeId, string>

/** The theme and scale selects, shared by the shell and the gallery so every theme can be looked at. */
export function LookControls({ prefs }: { prefs: ShellPrefs }) {
  const t = useText('ui2-shell.wo3285')
  const scaleLabel = (c: ScaleChoice) => c === 'auto' ? t('scaleAuto') : t('scalePercent', { percent: Math.round(c * 100) })
  return (
    <>
      <Select
        testId="ui2-theme-select"
        ariaLabel={t('theme')}
        value={prefs.theme}
        options={UI2_THEME_IDS.map(id => ({ value: id, label: t(THEME_LABEL[id]) }))}
        onChange={id => prefs.setTheme(id)}
      />
      <Select
        testId="ui2-scale-select"
        ariaLabel={t('scale')}
        value={String(prefs.scaleChoice)}
        options={SCALE_CHOICES.map(c => ({ value: String(c), label: scaleLabel(c) }))}
        onChange={v => { const n = v === 'auto' ? v : Number(v); if (isScaleChoice(n)) prefs.setScaleChoice(n) }}
      />
    </>
  )
}

/** The Settings window changes the look through one event; the live shell applies it here. */
function useLookRequests(prefs: ShellPrefs): void {
  const { setTheme, setScaleChoice } = prefs
  useEffect(() => {
    const on = (event: Event) => {
      const change = (event as CustomEvent<LookChange>).detail
      if (change.theme !== undefined) setTheme(change.theme)
      if (change.scale !== undefined) setScaleChoice(change.scale)
    }
    window.addEventListener(LOOK_EVENT, on)
    return () => window.removeEventListener(LOOK_EVENT, on)
  }, [setTheme, setScaleChoice])
}

/** The project strip always uses the remaining space; it cannot move workflow navigation or
 *  displace the right-side actions. When those fixed items do not fit, fold Tool library and
 *  command search to icons, then shorten the machine name (its tooltip keeps it whole).
 *  Keep the workspace number hints visible. A step unfolds only
 *  when the bar is again as wide as the content was when it folded, so it never flickers. */
const FOLD_STEPS = 3
function useAppBarFold(bar: RefObject<HTMLElement | null>): number {
  const [step, setStep] = useState(0)
  const neededAt = useRef<number[]>([])
  useLayoutEffect(() => {
    const el = bar.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const check = () => {
      setStep(current => {
        if (el.scrollWidth > el.clientWidth + 1 && current < FOLD_STEPS) {
          neededAt.current[current] = el.scrollWidth
          return current + 1
        }
        if (current > 0 && el.clientWidth >= (neededAt.current[current - 1] ?? Infinity)) return current - 1
        return current
      })
    }
    const seen = new ResizeObserver(check)
    seen.observe(el)
    for (const child of el.children) seen.observe(child)
    check()
    return () => seen.disconnect()
  })
  return step
}

export function AppBar({ prefs, searchFolded = false }: { prefs: ShellPrefs; searchFolded?: boolean }) {
  const t = useText('ui2-shell.wo3285')
  const shell = useText('app-shell-settings-menus')
  const home = useText('ui2-settings-home.wo3304')
  const tabHome = useText('ui2-home.step6')
  const openModal = useCamStore(s => s.openModal)
  const projectOpen = useCamStore(s => s.projectOpen)
  const history = useActiveHistory()
  const status = useAppBarItems('status')
  const actions = useAppBarItems('actions')
  useLookRequests(prefs)
  useHomeAtStart()
  const bar = useRef<HTMLElement>(null)
  const fold = useAppBarFold(bar)
  const libraryIcon = searchFolded || fold >= 1
  const searchIcon = searchFolded || fold >= 2
  const undoReady = history?.canUndo === true
  const redoReady = history?.canRedo === true
  return (
    <>
    <header ref={bar} className="ui2-appbar" data-fold={fold || undefined} data-ui2-card="appbar" data-ui2-chrome="" data-testid="ui2-appbar" aria-label={t('appBar')} aria-busy={projectOpen !== null}>
      <span className="ui2-logo" aria-hidden="true">L</span>
      <Tooltip text={tabHome('homeTip')}>
        <Button kind="momentary" form="icon" emphasis="ghost" icon="home" testId="ui2-home-page" label={home('homePage')} onPress={openMainHome} />
      </Tooltip>
      <HomeMenu />
      <Tooltip text={shell('TopToolbar.save')}>
        <Button kind="momentary" form="icon" emphasis="ghost" icon="save" testId="ui2-save" label={shell('TopToolbar.save')} onPress={() => void useCamStore.getState().saveProjectToFile()} />
      </Tooltip>
      <Tooltip text={shell('TopToolbar.undo')}>
        <Button
          kind="momentary"
          form="icon"
          emphasis="ghost"
          icon="undo"
          testId="ui2-undo"
          label={shell('TopToolbar.undo')}
          availability={undoReady ? undefined : { ready: false, reason: 'app-shell-settings-menus:TopToolbar.undoCtrlZ' }}
          onPress={() => history?.undo()}
        />
      </Tooltip>
      <Tooltip text={shell('TopToolbar.redo')}>
        <Button
          kind="momentary"
          form="icon"
          emphasis="ghost"
          icon="redo"
          testId="ui2-redo"
          label={shell('TopToolbar.redo')}
          availability={redoReady ? undefined : { ready: false, reason: 'app-shell-settings-menus:TopToolbar.nothingToRedo' }}
          onPress={() => history?.redo()}
        />
      </Tooltip>
      <WorkspaceTabs />
      <div className="ui2-projects" data-testid="ui2-projects">
        <div className="ui2-project-tabs" data-testid="ui2-project-tabs">
          <span className="ui2-docname" data-testid="ui2-doc-name">
            <ProjectName />
            {projectOpen !== null && (
              <span role="status" aria-live="polite" data-testid="ui2-open-progress">
                <span className="ui2-docname-spinner" aria-hidden="true" />
                <span className="ui2-sr">{shell('TopToolbar.opening')} {projectOpen.message}</span>
              </span>
            )}
            <Tooltip text={home('closeProject')}>
              <Button kind="momentary" form="icon" emphasis="ghost" icon="close" testId="ui2-close-project" label={home('closeProject')} onPress={() => void newProject()} />
            </Tooltip>
          </span>
        </div>
        <Tooltip text={shell('TopToolbar.newProject')}>
          <Button kind="momentary" form="icon" emphasis="ghost" icon="plus" testId="ui2-new-project" label={shell('TopToolbar.newProject')} onPress={() => void newProject()} />
        </Tooltip>
      </div>
      <CommandSearch folded={searchIcon} />
      {status.length > 0 ? status.map(item => createElement(item.Component, { key: item.id })) : <MachineStatusHost />}
      <div className="ui2-appbar-actions">
        <Button kind="momentary" emphasis="ghost" form={libraryIcon ? 'icon' : undefined} icon="library" testId="ui2-open-tool-library" label={shell('ModeTabStrip.toolLibrary2')} onPress={() => openModal('tool-library')} />
        {actions.map(item => createElement(item.Component, { key: item.id }))}
      </div>
      <AssistantBadge />
      <Tooltip text={shell('TopToolbar.settings')}>
        <Button kind="momentary" form="icon" emphasis="ghost" icon="settings" testId="ui2-open-settings" label={shell('TopToolbar.settings')} onPress={() => openModal('settings')} />
      </Tooltip>
      <HelpMenu />
    </header>
    {testControlsShown() && (
      <div className="ui2-appbar-look" data-testid="ui2-devbar">
        <LookControls prefs={prefs} />
      </div>
    )}
    </>
  )
}
