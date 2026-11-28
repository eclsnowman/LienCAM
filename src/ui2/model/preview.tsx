// WO-3310: the Model workspace's screens in the New UI frame, for the layout suite and the M1
// captures. It draws the shell's own parts (app bar, ribbon, the registry's Browser and Properties
// cards, the clear view with its overlays, the strip) over a registry holding the shell's table and
// this lane's registration, with a ready stand-in for each model.* command the runtime registers, and a
// fixed ModelPort; nothing here ships into the app.
/* eslint-disable react-refresh/only-export-components -- the layout suite imports this module by path and calls mountModelFrame */
import { createRoot } from 'react-dom/client'
import { READY, type CommandSpec } from '../../commands/types'
import { tokenCss, UI2_THEME_ATTRIBUTE, type Ui2ThemeId } from '../../theme/tokens'
import { createWorkspaceRegistry, WorkspaceRegistryProvider, type WorkspaceRegistry } from '../registry'
import { shellRegistration } from '../registry/builtin'
import { AppBar } from '../shell/AppBar'
import { RegistryBrowserCard, RegistryPropertiesCard } from '../shell/cards'
import { frameMetrics } from '../shell/layout'
import { resolveScale, useShellPrefs, useWindowSize, type ScaleChoice } from '../shell/prefs'
import { Ribbon } from '../shell/RibbonBand'
import '../shell/shell.css'
import { registration } from './registration'
import { MODEL_TOOLS, modelCommandId, toolWordKey } from './modelTools'
import { MODEL_IMAGE_COMMAND, MODEL_TOOL_COMMANDS } from '../../components/model3d/runtime/modelRuntimeCommands'
import { setModelPort, type ModelActions, type ModelSnapshot } from './modelPort'
import type { CSSProperties } from 'react'

export interface ModelFrameOptions {
  readonly theme: Ui2ThemeId
  readonly scale: ScaleChoice
  readonly snapshot: ModelSnapshot
  readonly actions?: ModelActions
}

/** The shell's table, this lane's registration and a ready stand-in for every model.* command. */
function previewRegistry(): WorkspaceRegistry {
  const registry = createWorkspaceRegistry()
  registry.register(shellRegistration)
  registry.register(registration)
  // the commands the runtime registers (WO-3300), so the ribbon draws exactly the buttons the app does
  const registered = new Set([...MODEL_TOOL_COMMANDS, MODEL_IMAGE_COMMAND].map(c => c.id))
  const commands: CommandSpec[] = MODEL_TOOLS.filter(t => t.ribbon && registered.has(modelCommandId(t.id))).map(t => ({
    id: modelCommandId(t.id), labelKey: toolWordKey(t.word), icon: t.icon, place: 'model', group: t.group, kind: 'momentary',
    availability: () => READY, run: () => {},
  }))
  registry.register({ owner: 'model-preview', commands })
  return registry
}

function Overlays({ registry }: { registry: WorkspaceRegistry }) {
  return (
    <div className="ui2-overlays">
      {(['left', 'right', 'top'] as const).map(side => {
        // the part bar is drawn by the frame itself: the registered one draws only while the app is on Model
        const items = registry.viewOverlays('model', side).filter(item => item.id !== 'model-partbar')
        return (
          <div key={side} className={`ui2-overlay ui2-overlay-${side}`}>
            {items.length > 0 && <div className="ui2-overlay-extra" data-registry="overlays">{items.map(item => <item.Component key={item.id} />)}</div>}
          </div>
        )
      })}
    </div>
  )
}

function ModelFrame({ theme, scale: choice, registry }: Pick<ModelFrameOptions, 'theme' | 'scale'> & { registry: WorkspaceRegistry }) {
  const prefs = useShellPrefs()
  const win = useWindowSize()
  const scale = resolveScale(choice, win.width, win.pixelRatio)
  const m = frameMetrics(win.width, win.height, scale)
  const vars = {
    '--ui2-scale': String(scale), '--ui2-browser-w': `${m.browserWidth}px`, '--ui2-props-w': `${m.propertiesWidth}px`,
    '--ui2-band-h': `${m.groupBand}px`, '--ui2-strip-h': `${m.strip}px`,
  } as CSSProperties
  const strip = registry.stripItems('model')
  return (
    <div className="ui2-shell" data-testid="ui2-shell" data-workspace="model" style={vars} data-ui2="" {...{ [UI2_THEME_ATTRIBUTE]: theme }}
      data-ui2-width={m.sizeClass.width} data-ui2-short={m.sizeClass.short}>
      <style>{tokenCss()}</style>
      <AppBar prefs={{ ...prefs, theme }} searchFolded={m.searchFolded} />
      <Ribbon active="model" captions={m.groupCaptions} />
      <main className="ui2-main">
        <div className="ui2-cam" data-active="true">
          <div className="ui2-slot ui2-slot-browser" data-ui2-card="browser" data-testid="ui2-card-browser" data-railed={m.browserRailed} data-open={true}>
            <RegistryBrowserCard workspace="model" testId="ui2-browser" />
          </div>
          <div className="ui2-view" data-ui2-card="view" data-testid="ui2-view"><Overlays registry={registry} /></div>
          <div className="ui2-slot ui2-slot-properties" data-ui2-card="properties" data-testid="ui2-card-properties">
            <RegistryPropertiesCard workspace="model" testId="ui2-properties" />
          </div>
        </div>
      </main>
      <footer className="ui2-strip" data-ui2-card="strip" data-testid="ui2-strip">
        <div className="ui2-strip-inner"><div className="ui2-strip-extra">{strip.map(s => <s.Component key={s.id} />)}</div></div>
      </footer>
    </div>
  )
}

/** Mount the frame over a fixed port; returns the unmount. */
export function mountModelFrame(container: HTMLElement, options: ModelFrameOptions): () => void {
  const restore = setModelPort({ snapshot: () => options.snapshot, subscribe: () => () => {}, actions: options.actions ?? {} })
  const registry = previewRegistry()
  const root = createRoot(container)
  root.render(<WorkspaceRegistryProvider registry={registry}><ModelFrame theme={options.theme} scale={options.scale} registry={registry} /></WorkspaceRegistryProvider>)
  return () => { root.unmount(); restore() }
}
