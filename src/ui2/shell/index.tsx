// WO-3285 (UI M2 W1-H): the New UI test-drive shell, behind ?newui=1. App bar, six flat workspace
// tabs, the ribbon, a Browser card and a Properties card around the clear view, and the console
// strip, with today's panels hosted unchanged inside (./hosts). Theme and scale switch live. The
// shell reads no geometry or CAM state of its own: every tab and ribbon press is a store action
// the shipped UI already has. WO-3306: the ribbon, Browser, Properties, overlays, strip, windows and
// commands come from the workspace registry (../registry); a slot nobody registered keeps today's
// hosted panel. The kit gallery answers at ?newui=1&gallery=1.
import { PartViewMenu } from '../model/partViewMenu'
import { memo, useEffect, useState, type CSSProperties } from 'react'
import { applyPartSketchConstraintDefault } from '../sketch/session'
import { OpenFraming } from '../model/openFraming'
import { useDesignHomeShown } from '../model/designHomeShown'
import { textFor, useText } from '../../i18n'
import { READY, bindDeclaredShortcuts, commandShortcutSource, createShortcutManager, dialogStack, installShortcutListener } from '../../commands'
import { useUiPrefs } from '../../store/uiPrefs'
import type { MessageKey } from '../../notices/types'
import { sketchHasUserContent } from '../../lib/sketch/sketchAnchors'
import { useCamStore } from '../../store'
import { KitGallery } from '../gallery'
import { useRegistryVersion, useWorkspaceRegistry, type WorkspaceRegistry } from '../registry'
import { AppBar } from './AppBar'
import { PanelSlot, RegistryBrowserCard, RegistryPropertiesCard } from './cards'
import {
  ControlWorkspaceHost, ModelWorkspaceHost, ViewportHost, WindowHosts, useAppWiring,
} from './hosts'
import { frameMetrics, type FrameMetrics } from './layout'
import { resolveScale, useShellPrefs, useWindowSize } from './prefs'
import { useDocumentTheme } from './documentTheme'
import { Ribbon } from './RibbonBand'
import { ViewFurniture, ViewOverlays } from './ViewOverlays'
import { JobCard } from '../jobs/JobCard'
import { installWorkspaceScope } from './workspaceScope'
import { withHistoryKeys } from './undoKeys'
import { withEnterApply } from '../model/enterApplies'
import { withStandardKeys } from './standardKeys'
import { TAB_IDS, cycleTab, useActiveWorkspaceId, workspaceIdFor, type Tab } from './workspaces'
import './shell.css'

const shellText = textFor('app-shell-settings-menus')
const TAB_LABEL_KEY = {
  setup: 'app-shell-settings-menus:ModeTabStrip.setup', design: 'ui2-shell.wo3285:tabDesign',
  toolpath: 'app-shell-settings-menus:ModeTabStrip.toolpath', control: 'app-shell-settings-menus:ModeTabStrip.control',
} as const satisfies Record<Tab, MessageKey>

/** Number keys 1 to 4 pick a tab, like the tabs, and every lane command that declares a
 *  shortcut answers to it, through the registry's command registry and the shortcut manager (a key
 *  typed into a field never reaches them). Nothing happens, and nothing is refused, with a window
 *  open, while a sketch owns the keys, or inside Control (its keys are its own) for the number
 *  keys. W1-E mounts the app's one listener; this hook is then the one place to delete. */
function useWorkspaceKeys(registry: WorkspaceRegistry, version: number): void {
  useEffect(() => {
    const commands = registry.commandRegistry
    const manager = createShortcutManager({
      registry: commands,
      dialogs: dialogStack,
      context: () => ({ workspace: workspaceIdFor(useCamStore.getState().workspace, useCamStore.getState().viewer.mode) }),
      // WO-3376: the operator's keys, read from the one map at key time (Settings > Keyboard shortcuts)
      ...commandShortcutSource(() => commands.list(), () => useUiPrefs.getState().commandShortcutOverrides),
    })
    const undo: (() => void)[] = []
    let unbind = () => {}
    let uninstall = () => {}
    const cleanup = () => { uninstall(); unbind(); for (const remove of undo) remove() }
    try {
      TAB_IDS.forEach((id, i) => {
        const remove = commands.register({
          id: `workspace.${id}`,
          labelKey: TAB_LABEL_KEY[id],
          place: 'global',
          group: 'workspace',
          kind: 'choice',
          shortcut: String(i + 1),
          availability: () => READY,
          run: () => {
            const s = useCamStore.getState()
            // M3-B6: Design's blank sketch (nothing drawn yet) is only a target for the tools; leaving
            // removes it, so the keys still switch tabs from it.
            if (s.activeModal !== null || s.workspace === 'control' || (s.activeSketch !== null && sketchHasUserContent(s.activeSketch))) return
            cycleTab(id)
          },
        })
        undo.push(remove)
      })
      undo.push(commands.register({
        id: 'search.focus',
        labelKey: 'ui2-shell.wo3285:searchCommands',
        place: 'global',
        group: 'workspace',
        kind: 'momentary',
        shortcut: '/',
        availability: () => READY,
        run: () => {
          const field = document.querySelector<HTMLInputElement>('[data-testid="ui2-search-field"] input')
          if (field) field.focus()
          else document.querySelector<HTMLElement>('[data-testid="ui2-search-fold"]')?.click()
        },
      }))
      unbind = bindDeclaredShortcuts(manager, commands)
      // Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z on the project history (./undoKeys), Ctrl+S, Delete, Ctrl+C / V / D,
      // Ctrl+A and F (./standardKeys) and Enter on a running feature card (../model/enterApplies)
      // ride this one listener
      uninstall = installShortcutListener(document, withEnterApply(withStandardKeys(withHistoryKeys(manager))))
    } catch (error) {
      cleanup()
      throw error
    }
    return cleanup
    // the registry's version is the change signal: a lane's commands come and go with it
  }, [registry, version])
}

/** A registered Properties card in its frame: the card's own title, icon, status pill and footer. */
/** The Model runtime is a large tree: a shell render (a resize, a theme or the rail) must not re-render it. */
const ModelSceneHost = memo(ModelWorkspaceHost)

/** WO-3300: Model on the shell's grid. The scene runtime is the view (its own view cube and display
 *  mode, no old chrome); its model tree draws in the Browser card and its status line in the strip,
 *  through the slots handed to it. Registry sections, Properties cards and overlays for Model draw
 *  as they do for the other workspaces. Hidden, not unmounted, on the other tabs. */
const OVERLAY_SIDES = ['left', 'right', 'top'] as const

function ModelWorkspace({ active, modelItemId, metrics, logicalWidth, statusSlot }: {
  active: boolean
  modelItemId: string | undefined
  metrics: FrameMetrics
  logicalWidth: number
  statusSlot: HTMLDivElement | null
}) {
  const registry = useWorkspaceRegistry()
  useRegistryVersion()
  const [browserSlot, setBrowserSlot] = useState<HTMLDivElement | null>(null)
  const overlays = OVERLAY_SIDES.map(side => registry.viewOverlays('model', side))
  // the runtime's own panel and status line give way once a lane draws the Browser and the history:
  // they stay mounted but hidden, because parts of the runtime (the drawings list behind Drawing mode,
  // the status the tests read) still live in them until their parts move to the registry
  const ownBrowser = registry.browserHeader('model') !== undefined
  // the part editor's sketches open with "Show constraints" off (the old UI keeps its own default)
  useEffect(() => { applyPartSketchConstraintDefault() }, [])
  return (
    <div className="ui2-cam" data-floating="true" data-active={active} data-testid="part-workspace-host">
      <PanelSlot side="browser" workspace="model" metrics={metrics} logicalWidth={logicalWidth} testId="ui2-model-card-browser" railTestId="ui2-model-rail-button">
        {close => (
          <RegistryBrowserCard
            workspace="model"
            testId="ui2-model-browser"
            onClose={close}
            after={<div className="ui2-host panel-left" ref={setBrowserSlot} data-testid="ui2-model-browser-slot" hidden={ownBrowser} />}
          />
        )}
      </PanelSlot>
      <div className="ui2-view" data-ui2-card="view" data-testid="ui2-model-view">
        <div className="ui2-framing" aria-hidden="true" />
        {/* ui2-full: the filled flex box the shipped shell already gives a workspace that hosts its own view */}
        <div className="ui2-full" data-testid="ui2-model-scene">
          <ModelSceneHost modelItemId={modelItemId} loading={shellText('App.loadingModel')} browserSlot={browserSlot} statusSlot={statusSlot} />
        </div>
        <OpenFraming partId={modelItemId} />
      <PartViewMenu active={active} />
        {overlays.some(items => items.length > 0) && (
          <ViewFurniture>
            {overlays.map((items, i) => (
              <div key={i} className={`ui2-overlay ui2-overlay-${OVERLAY_SIDES[i]}`}>
                {items.length > 0 && <div className="ui2-overlay-extra" data-registry="overlays">{items.map(item => <item.Component key={item.id} />)}</div>}
              </div>
            ))}
          </ViewFurniture>
        )}
      </div>
      <PanelSlot side="properties" workspace="model" metrics={metrics} logicalWidth={logicalWidth} testId="ui2-model-card-properties">
        {() => <RegistryPropertiesCard workspace="model" testId="ui2-model-properties" />}
      </PanelSlot>
    </div>
  )
}

export function Ui2Shell() {
  const t = useText('ui2-shell.wo3285')
  useText('app-shell-settings-menus')
  const registry = useWorkspaceRegistry()
  const version = useRegistryVersion()
  const prefs = useShellPrefs()
  useDocumentTheme(prefs.theme)
  const win = useWindowSize()
  const scale = resolveScale(prefs.scaleChoice, win.width, win.pixelRatio)
  const m = frameMetrics(win.width, win.height, scale)
  const active = useActiveWorkspaceId()
  const workspace = useCamStore(s => s.workspace)
  const viewerMode = useCamStore(s => s.viewer.mode)
  const modelItemId = useCamStore(s => s.activeModelItemId)
  const activeBedId = useCamStore(s => s.project.activeBedId)
  // Model and Control mount on first entry and stay mounted (hidden) afterwards, as in the shipped shell
  const [modelEverMounted, setModelEverMounted] = useState(workspace === 'part')
  const [controlEverMounted, setControlEverMounted] = useState(workspace === 'control')
  if (workspace === 'part' && !modelEverMounted) setModelEverMounted(true)
  if (workspace === 'control' && !controlEverMounted) setControlEverMounted(true)
  // WO-3300: where the Model runtime draws its status line (the strip is there only while Model is open)
  const [modelStatusSlot, setModelStatusSlot] = useState<HTMLDivElement | null>(null)
  const gallery = new URLSearchParams(window.location.search).get('gallery') === '1'
  useAppWiring()
  useWorkspaceKeys(registry, version)
  useEffect(installWorkspaceScope, [])
  const stripItems = registry.stripItems(active)
  // the console pill (a strip item with this id) is the console: the classic bottom console steps aside
  const consoleInStrip = stripItems.some(item => item.id === 'console')

  const vars = {
    '--ui2-scale': String(scale),
    '--ui2-browser-w': `${m.browserWidth}px`,
    '--ui2-props-w': `${m.propertiesWidth}px`,
    '--ui2-band-h': `${m.groupBand}px`,
    '--ui2-strip-h': `${m.strip}px`,
  } as CSSProperties
  const sizeAttrs = { 'data-ui2-width': m.sizeClass.width, 'data-ui2-short': m.sizeClass.short }
  const rootAttrs = { 'data-ui2': '', 'data-ui2-theme': prefs.theme }

  // the Design home hides the view under it, so the CAM viewport stops painting there (a hidden
  // viewport kept drawing every frame and left the GPU a backlog that froze the next workspace)
  const designHome = useDesignHomeShown()

  if (gallery) {
    return (
      <div className="ui2-shell ui2-shell-gallery" data-testid="ui2-shell" style={vars} {...rootAttrs} {...sizeAttrs}>
        <KitGallery prefs={prefs} />
      </div>
    )
  }

  const cam = workspace === 'cam'
  return (
    <>
      <div className="ui2-shell" data-testid="ui2-shell" data-workspace={active} style={vars} {...rootAttrs} {...sizeAttrs}>
        <AppBar prefs={prefs} searchFolded={m.searchFolded} />
        <Ribbon active={active} captions={m.groupCaptions} />
        <main className="ui2-main">
          {/* WO-3375: the one progress card for every long job, over whichever workspace is open */}
          <JobCard />
          <div className="ui2-cam" data-floating="true" data-active={cam}>
            {/* M3-B4: the cards fold to a rail and resize; the slot keeps their widths per workspace */}
            <PanelSlot side="browser" workspace={active} metrics={m} logicalWidth={win.width / scale} testId="ui2-card-browser" railTestId="ui2-rail-button">
              {/* the Model workspace draws its own cards (ModelWorkspace below): never twice */}
              {close => cam && <RegistryBrowserCard
                workspace={active}
                testId="ui2-browser"
                onClose={close}
              />}
            </PanelSlot>
            <div className="ui2-view" data-ui2-card="view" data-testid="ui2-view">
              <div className="ui2-framing" aria-hidden="true" />
              <div className="ui2-viewport"><ViewportHost suspended={!cam || designHome} resetKey={viewerMode} /></div>
              {cam && <ViewOverlays workspace={active} />}
            </div>
            <PanelSlot side="properties" workspace={active} metrics={m} logicalWidth={win.width / scale} testId="ui2-card-properties">
              {() => cam && <RegistryPropertiesCard workspace={active} testId="ui2-properties" />}
            </PanelSlot>
          </div>
          {modelEverMounted && (!activeBedId || modelItemId !== null) && (
            <ModelWorkspace
              active={workspace === 'part'}
              modelItemId={modelItemId ?? undefined}
              metrics={m}
              logicalWidth={win.width / scale}
              statusSlot={modelStatusSlot}
            />
          )}
          {controlEverMounted && (
            <div className="ui2-full" data-active={workspace === 'control'} data-ui2-card="workspace-control" data-testid="control-workspace-host">
              <ControlWorkspaceHost loading={shellText('App.loadingControl')} />
            </div>
          )}
        </main>
        {workspace === 'part' && (
          <footer className="ui2-strip" data-ui2-card="strip" data-testid="ui2-strip" aria-label={t('console')} data-console={consoleInStrip || undefined}>
            <div className="ui2-strip-inner">
              {stripItems.length > 0 && (
                <div className="ui2-strip-extra" data-registry="strip">
                  {stripItems.map(item => <item.Component key={item.id} />)}
                </div>
              )}
              <div ref={setModelStatusSlot} data-testid="ui2-model-status" hidden={registry.stripItems('model').length > 0} />
            </div>
          </footer>
        )}
        {cam && (
          <footer className="ui2-strip" data-ui2-card="strip" data-testid="ui2-strip" aria-label={t('console')} data-console={consoleInStrip || undefined}>
            <div className="ui2-strip-inner">
              {stripItems.length > 0 && (
                <div className="ui2-strip-extra" data-registry="strip">
                  {stripItems.map(item => <item.Component key={item.id} />)}
                </div>
              )}
            </div>
          </footer>
        )}
      </div>
      {/* the windows mount beside the shell, so they carry the chosen theme and scale themselves */}
      <div className="ui2-windows" data-testid="ui2-windows" style={vars} {...rootAttrs}>
        <WindowHosts replaced={registry.replacedWindows()} />
        {registry.windows().map(w => <w.Component key={w.id} />)}
      </div>
    </>
  )
}
