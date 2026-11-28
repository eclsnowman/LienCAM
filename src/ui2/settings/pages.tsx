// WO-3304: the pages of the New UI Settings window (M3 Settings R2: ten, in groups). Rows are kit parts; every value is the
// classic window's own stored setting, so the same choice gives the same result in both.
import type { ReactNode } from 'react'
import { NumberField, PropRow, Section, Select, Toggle, Button, FieldHelp } from '../../components/kit'
import { OrbitAroundField } from './OrbitAroundField'
import { CommandShortcuts } from './CommandShortcuts'
import { GamepadJogSection } from './GamepadJogSection'
import { UserDataSection } from './UserDataSection'
import { useGuidedSetup } from '../../components/modals/GuidedSetupModal'
import { AVAILABLE_LANGUAGES, languageName, machineTranslationNote, useText } from '../../i18n'
import { useCamStore } from '../../store'
import { NAV_PRESETS } from '../../types'
import type { NavPresetId } from '../../types'
import { UI2_THEME_IDS } from '../../theme/tokens'
import { SCALE_CHOICES } from '../shell/prefs'
import { changeLook, useLook } from './appearance'
import { setRayTraceEnabled } from '../../lib/viewport/renderedPreferences'
import { useRayTraceEnabled } from '../../components/viewport/useRenderedPreferences'
import { PROJECTION_PRESETS, type ProjectionPreset, type useSettingsModel } from './useSettingsModel'

export const SETTINGS_PAGES = ['general', 'appearance', 'navigation', 'shortcuts', 'import', 'nesting', 'performance', 'machine', 'assistant', 'userdata'] as const
export type SettingsPageId = (typeof SETTINGS_PAGES)[number]
/** M3 Settings R2: the group each page sits under in the window's list (none: the first two). */
export const SETTINGS_GROUP: Partial<Record<SettingsPageId, 'input' | 'work' | 'more'>> = {
  navigation: 'input', shortcuts: 'input',
  import: 'work', nesting: 'work', performance: 'work', machine: 'work',
  assistant: 'more', userdata: 'more',
}
type Model = ReturnType<typeof useSettingsModel>

const NAV_LABEL: Record<string, string> = {
  'LienCAM default (left-orbit)': 'lienCAMDefaultLeftOrbit',
  'Right-button orbit': 'rightButtonOrbit',
  'Orbit on middle button': 'orbitOnMiddleButton',
  'Middle-button pan + Shift orbit': 'middleButtonPanShiftOrbit',
  'Middle-button orbit + Ctrl pan': 'middleButtonOrbitCtrlPan',
  'Middle-button pan + Shift orbit + Ctrl zoom': 'middleButtonPanShiftOrbitCtrlZoom',
  'Middle-button orbit + Shift pan + Ctrl zoom': 'middleButtonOrbitShiftPanCtrlZoom',
}

function Page({ id, title, hint, children }: { id: SettingsPageId; title: string; hint?: string; children: ReactNode }) {
  const help = useText('ui2-panels.m3b4')
  return (
    <div className="ui2-settings-page" data-page={id}>
      <h3 className="ui2-settings-head">{title}{hint !== undefined && <FieldHelp label={help('helpFor', { field: title })} text={hint} />}</h3>
      <div className="ui2-settings-body">
        {children}
      </div>
    </div>
  )
}

export function SettingsPage({ id, model }: { id: SettingsPageId; model: Model }) {
  switch (id) {
    case 'general': return <General model={model} />
    case 'import': return <ImportPage model={model} />
    case 'nesting': return <Nesting model={model} />
    case 'navigation': return <Navigation model={model} />
    case 'appearance': return <Appearance model={model} />
    case 'performance': return <Performance model={model} />
    case 'assistant': return <Assistant model={model} />
    case 'userdata': return <UserData />
    case 'shortcuts': return <Shortcuts />
    case 'machine': return <MachineControl model={model} />
  }
}

function General({ model }: { model: Model }) {
  const t = useText('ui2-settings-home.wo3304')
  const shell = useText('app-shell-settings-menus')
  const lang = useText('language')
  const guided = useText('guided-setup.wo3256')
  const help = useText('ui2-panels.m3b4')
  const languageNotes = AVAILABLE_LANGUAGES.flatMap(code => {
    const note = machineTranslationNote(code)
    return note === null ? [] : [`${languageName(code)}: ${note}`]
  }).join('\n')
  const units = [{ value: 'mm', label: 'mm' }, { value: 'inch', label: 'in' }] as const
  return (
    <Page id="general" title={t('page_general')}>
      <Toggle testId="settings2-open-direct" ariaLabel={t('openDirect')} label={t('openDirect')} on={model.ui.projectOpenDirectly} onChange={model.ui.setProjectOpenDirectly} />
      <Section caption={shell('SettingsModal.units')} summary={model.settings.displayUnits === 'inch' ? 'in' : 'mm'}>
      <PropRow label={shell('SettingsModal.displayUnits')}>
        <Select testId="settings2-display-units" ariaLabel={shell('SettingsModal.displayUnits')} value={model.settings.displayUnits} options={units} onChange={v => model.setDisplayUnits(v)} />
      </PropRow>
      <PropRow label={shell('SettingsModal.exportUnits')}>
        <Select testId="settings2-export-units" ariaLabel={shell('SettingsModal.exportUnits')} value={model.settings.exportUnits} options={units} onChange={v => model.setExportUnits(v)} />
      </PropRow>
      </Section>
      <PropRow label={lang('label')} help={{ testId: 'settings2-language-help', label: help('helpFor', { field: lang('label') }), text: languageNotes }}>
        <Select
          testId="settings2-language"
          ariaLabel={lang('label')}
          value={model.ui.language}
          options={AVAILABLE_LANGUAGES.map(code => ({ value: code, label: languageName(code) }))}
          onChange={model.ui.setLanguage}
        />
      </PropRow>
      <PropRow label={shell('SettingsModal.startup')}>
        <Toggle testId="settings2-splash" ariaLabel={shell('SettingsModal.showSplashScreenOnStartup')} label={shell('SettingsModal.showSplashScreenOnStartup')} on={model.settings.showSplash} onChange={model.setShowSplash} />
      </PropRow>
      <PropRow label={guided('settingsHeading')}>
        <Button kind="momentary" testId="settings2-guided-setup" label={guided('openerButton')} hint={guided('settingsHint')} onPress={() => useGuidedSetup.getState().show()} />
      </PropRow>
    </Page>
  )
}

function ImportPage({ model }: { model: Model }) {
  const t = useText('ui2-settings-home.wo3304')
  const shell = useText('app-shell-settings-menus')
  const presets: { value: ProjectionPreset; label: string }[] = [
    { value: 'draft', label: shell('SettingsModal.draft') },
    { value: 'standard', label: shell('SettingsModal.standard') },
    { value: 'fine', label: shell('SettingsModal.fine') },
    { value: 'custom', label: shell('SettingsModal.custom') },
  ]
  return (
    <Page id="import" title={t('page_import')}>
      <Section caption={shell('SettingsModal.sTLProjection')}>
      <PropRow label={shell('SettingsModal.qualityPreset')}>
        <Select
          testId="settings2-projection-preset"
          ariaLabel={shell('SettingsModal.qualityPreset')}
          value={model.projectionPreset}
          options={presets}
          onChange={v => { if (v !== 'custom') model.setProjectionTolerance(PROJECTION_PRESETS[v]) }}
        />
      </PropRow>
      <PropRow label={t('projectionTolerance')}>
        <NumberField
          testId="settings2-projection-tolerance"
          ariaLabel={t('projectionTolerance')}
          quantity="length"
          value={model.settings.projectionToleranceDefault}
          min={0.005} max={2} step={0.005}
          onChange={v => { if (v !== null) model.setProjectionTolerance(v) }}
        />
      </PropRow>
      </Section>
      <PropRow label={shell('SettingsModal.dXFImport')}>
        <Toggle testId="settings2-dxf-keep-origin" ariaLabel={shell('SettingsModal.keepDrawingOrigin')} label={shell('SettingsModal.keepDrawingOrigin')} on={model.ui.dxfKeepOrigin} onChange={model.ui.setDxfKeepOrigin} />
      </PropRow>
    </Page>
  )
}

function Nesting({ model }: { model: Model }) {
  const t = useText('ui2-settings-home.wo3304')
  return (
    <Page id="nesting" title={t('page_nesting')}>
      <PropRow label={t('stockThickness')}>
        <NumberField testId="settings2-stock-thickness" ariaLabel={t('stockThickness')} quantity="length" value={model.settings.defaultStockThicknessMm} min={0.001} step={1} onChange={v => { if (v !== null) model.setStockThickness(v) }} />
      </PropRow>
      <PropRow label={t('stockPadding')}>
        <NumberField testId="settings2-stock-padding" ariaLabel={t('stockPadding')} quantity="length" value={model.settings.defaultStockPaddingXYMm} min={0} step={1} onChange={v => { if (v !== null) model.setStockPadding(v) }} />
      </PropRow>
    </Page>
  )
}

function Navigation({ model }: { model: Model }) {
  const t = useText('ui2-settings-home.wo3304')
  const shell = useText('app-shell-settings-menus')
  const orbit = useText('navigation-mapping.wo3368')
  const nav = useText('app-shell-settings-menus')
  const label = (english: string) => {
    const key = NAV_LABEL[english]
    return key === undefined ? english : nav(`NavigationLabels.${key}` as 'NavigationLabels.rightButtonOrbit')
  }
  return (
    <Page id="navigation" title={t('page_navigation')}>
      <PropRow label={shell('SettingsModal.mouseScheme')}>
        <Select
          testId="settings2-mouse-scheme"
          ariaLabel={shell('SettingsModal.mouseScheme')}
          value={model.settings.navPreset}
          options={(Object.keys(NAV_PRESETS) as NavPresetId[]).map(id => ({ value: id, label: label(NAV_PRESETS[id].label) }))}
          onChange={v => model.setNavPreset(v)}
        />
      </PropRow>
      <PropRow label={orbit('orbitAround')}>
        <OrbitAroundField segmented testId="settings2-orbit-around" value={model.settings.orbitAround} onChange={model.setOrbitAround} />
      </PropRow>
      <Toggle testId="settings2-orbit-coasting" ariaLabel={orbit('orbitCoasting')} label={orbit('orbitCoasting')} on={model.settings.orbitCoasting ?? false} onChange={model.setOrbitCoasting} />
      <Toggle testId="settings2-invert-zoom" ariaLabel={shell('SettingsModal.invertZoomDirection')} label={shell('SettingsModal.invertZoomDirection')} on={model.settings.invertZoom} onChange={model.setInvertZoom} />
      <Toggle testId="settings2-invert-pan" ariaLabel={shell('SettingsModal.invertPanDirection')} label={shell('SettingsModal.invertPanDirection')} on={model.settings.invertPan} onChange={model.setInvertPan} />
    </Page>
  )
}

/** M3 Settings R2: the keyboard shortcuts, a page of their own (File > Keyboard shortcuts opens it).
 *  WO-3376: every New UI command, the CAM rows of WO-3257 among them, in the one map. */
function Shortcuts() {
  const t = useText('ui2-settings-home.wo3304')
  const shortcuts = useText('ui2-shortcuts.wo3376')
  return (
    <Page id="shortcuts" title={t('page_shortcuts')} hint={shortcuts('hint')}>
      <CommandShortcuts />
    </Page>
  )
}

/** M3 Settings R2: how this computer drives the machine: the gamepad jog and the program listing.
 *  The machine's own facts stay in the Machine window. */
function MachineControl({ model }: { model: Model }) {
  const t = useText('ui2-settings-home.wo3304')
  const shell = useText('app-shell-settings-menus')
  return (
    <Page id="machine" title={t('page_machine')} hint={t('machinePageHint')}>
      <Toggle testId="settings2-listing-colours" ariaLabel={shell('SettingsModal.programListingColours')} label={shell('SettingsModal.programListingColours')} on={model.ui.programListingColours === true} onChange={model.ui.setProgramListingColours} />
      <GamepadJogSection />
    </Page>
  )
}

const THEME_KEY = { dark: 'themeDefault', amber: 'themeAmber', light: 'themeLight' } as const

function Appearance({ model }: { model: Model }) {
  const t = useText('ui2-settings-home.wo3304')
  const shell = useText('app-shell-settings-menus')
  const safe = useText('ui2-colour-safe.wo3374')
  const look = useLook()
  const viewer = useCamStore(s => s.viewer)
  const toggleViewerFlag = useCamStore(s => s.toggleViewerFlag)
  return (
    <Page id="appearance" title={t('page_appearance')}>
      <PropRow label={shell('SettingsModal.theme')}>
        <div className="ui2-theme-cards" role="group" aria-label={t('theme')}>
          {UI2_THEME_IDS.map(id => (
            <div key={id} className="ui2-theme-card">
              {/* Owner 11-10: "Selecting the theme picture should act just like selecting the button below it." */}
              <span className="ui2-theme-swatch" data-ui2="" data-ui2-theme={id} aria-hidden="true" data-testid={`settings2-theme-swatch-${id}`}
                style={{ cursor: 'pointer' }} onClick={() => changeLook({ theme: id })}><span className="ui2-theme-dot" /></span>
              <Button kind="choice" testId={`settings2-theme-${id}`} label={t(THEME_KEY[id])} selected={look.theme === id} onSelect={() => changeLook({ theme: id })} />
            </div>
          ))}
        </div>
      </PropRow>
      <PropRow label={shell('SettingsModal.interfaceScale')}>
        <div className="ui2-scale-row" role="group" aria-label={shell('SettingsModal.interfaceScale')}>
          {SCALE_CHOICES.map(c => (
            <Button
              key={String(c)}
              kind="choice"
              testId={`settings2-scale-${c}`}
              label={c === 'auto' ? shell('SettingsModal.auto') : `${Math.round(c * 100)} %`}
              selected={look.scale === c}
              onSelect={() => changeLook({ scale: c })}
            />
          ))}
        </div>
      </PropRow>
      <div className="ui2-settings-inline ui2-settings-helped">
        <Toggle testId="settings2-colour-safe" ariaLabel={safe('colourSafe')} label={safe('colourSafe')} on={look.colourSafe} onChange={on => changeLook({ colourSafe: on })} />
        <FieldHelp label={safe('colourSafe')} text={safe('colourSafeHint')} />
      </div>
      <Section caption={t('viewSection')}>
        <Toggle testId="settings2-view-grid" ariaLabel={t('viewGrid')} label={t('viewGrid')} on={viewer.showGrid} onChange={() => toggleViewerFlag('showGrid')} />
        <Toggle testId="settings2-view-cube" ariaLabel={t('viewCube')} label={t('viewCube')} on={model.ui.showViewCube} onChange={model.ui.setShowViewCube} />
        <Toggle testId="settings2-view-axes" ariaLabel={t('viewAxes')} label={t('viewAxes')} on={viewer.showAxes} onChange={() => toggleViewerFlag('showAxes')} />
      </Section>
    </Page>
  )
}

function Performance({ model }: { model: Model }) {
  const t = useText('ui2-settings-home.wo3304')
  const shell = useText('app-shell-settings-menus')
  const rayTrace = useRayTraceEnabled()
  return (
    <Page id="performance" title={t('page_performance')}>
      <PropRow label={shell('SettingsModal.modelRenderFidelity')}>
        <Select
          testId="settings2-brep-quality"
          ariaLabel={shell('SettingsModal.modelRenderFidelity')}
          value={model.settings.brepTessellationQuality}
          options={[
            { value: 'performance', label: shell('SettingsModal.performance') },
            { value: 'balanced', label: shell('SettingsModal.balanced') },
            { value: 'high', label: shell('SettingsModal.high') },
          ]}
          onChange={v => model.setBrepQuality(v)}
        />
      </PropRow>
      <PropRow label={shell('SettingsModal.simulationEngine')}>
        <Select
          testId="settings2-sim-engine"
          ariaLabel={shell('SettingsModal.simulationEngine')}
          value={model.settings.simulationEngine}
          options={[
            { value: 'auto', label: shell('SettingsModal.auto3DFallsBackTo25D') },
            { value: 'voxel', label: shell('SettingsModal.text3DSmoothTrueUndercuts') },
            { value: 'heightmap', label: shell('SettingsModal.text25DFastLowEndGPUs') },
          ]}
          onChange={v => model.setSimulationEngine(v)}
        />
      </PropRow>
      <Toggle testId="settings2-ray-trace" ariaLabel={t('rayTraceExperimental')} label={t('rayTraceExperimental')} on={rayTrace} onChange={setRayTraceEnabled} />
    </Page>
  )
}

function Assistant({ model }: { model: Model }) {
  const t = useText('ui2-settings-home.wo3304')
  const shell = useText('app-shell-settings-menus')
  return (
    <Page id="assistant" title={t('page_assistant')}>
      {model.mcpAvailable
        ? (
          <div className="ui2-settings-inline ui2-settings-helped">
            <Toggle testId="settings-mcp-server" ariaLabel={shell('SettingsModal.allowMcpClients')} label={shell('SettingsModal.allowMcpClients')} on={model.ui.mcpServerEnabled} onChange={model.ui.setMcpServerEnabled} />
            <FieldHelp label={shell('SettingsModal.allowMcpClients')} text={shell('SettingsModal.mcpClientsHint')} />
          </div>
        )
        : <p className="ui2-settings-hint" data-testid="settings2-assistant-desktop">{t('assistantDesktopOnly')}</p>}
    </Page>
  )
}

function UserData() {
  const t = useText('ui2-settings-home.wo3304')
  return (
    <Page id="userdata" title={t('page_userdata')}>
      <UserDataSection />
    </Page>
  )
}
