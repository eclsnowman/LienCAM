// M3 R3: the Settings table. One row per thing a Settings page shows: the page, the words it
// shows (a catalog area and key), and for a setting, the reset that puts its fresh-install value
// back. Search settings and Reset page both read this table, so a setting added here is found by
// search and restored by Reset page with no more wiring; the settingsR2 test fails when a page
// shows a setting the table lacks.
import { useCamStore } from '../../store'
import { useUiPrefs } from '../../store/uiPrefs'
import { DEFAULT_UI2_THEME } from '../../theme/tokens'
import { DEFAULT_SCALE_CHOICE } from '../shell/prefs'
import { changeLook } from './appearance'
import type { SettingsPageId } from './pages'
import { setRayTraceEnabled } from '../../lib/viewport/renderedPreferences'

/** The catalog areas Settings words come from. */
export type SettingsTextArea = 'ui2-settings-home.wo3304' | 'app-shell-settings-menus' | 'language' | 'guided-setup.wo3256' | 'ui2-colour-safe.wo3374' | 'gamepad-jog.wo3259' | 'navigation-mapping.wo3368'

export interface SettingsRow {
  readonly page: SettingsPageId
  readonly text: readonly [SettingsTextArea, string]
  /** Put the fresh-install value back. A row without one is a heading, a button or a setting with
   *  its own Reset (the gamepad, the shortcut list). */
  reset?(): void
}

const HOME = 'ui2-settings-home.wo3304' as const
const SHELL = 'app-shell-settings-menus' as const
const s = (key: string) => [SHELL, `SettingsModal.${key}`] as const
const h = (key: string) => [HOME, key] as const

const cam = () => useCamStore.getState()
const app = () => useCamStore.getInitialState().appSettings
const ui = () => useUiPrefs.getState()
const prefs = () => useUiPrefs.getInitialState()
const viewerFlag = (flag: 'showGrid' | 'showAxes') => () => {
  if (useCamStore.getState().viewer[flag] !== useCamStore.getInitialState().viewer[flag]) cam().toggleViewerFlag(flag)
}

export const SETTINGS_TABLE: readonly SettingsRow[] = [
  { page: 'general', text: h('openDirect'), reset: () => ui().setProjectOpenDirectly(prefs().projectOpenDirectly) },
  { page: 'general', text: s('units') },
  { page: 'general', text: s('displayUnits'), reset: () => cam().setDisplayUnits(app().displayUnits) },
  { page: 'general', text: s('exportUnits'), reset: () => cam().setExportUnits(app().exportUnits) },
  { page: 'general', text: ['language', 'label'], reset: () => ui().setLanguage(prefs().language) },
  { page: 'general', text: s('startup') },
  { page: 'general', text: s('showSplashScreenOnStartup'), reset: () => cam().setShowSplash(app().showSplash) },
  { page: 'general', text: ['guided-setup.wo3256', 'settingsHeading'] },
  { page: 'general', text: ['guided-setup.wo3256', 'openerButton'] },

  { page: 'appearance', text: s('theme'), reset: () => changeLook({ theme: DEFAULT_UI2_THEME }) },
  { page: 'appearance', text: s('interfaceScale'), reset: () => changeLook({ scale: DEFAULT_SCALE_CHOICE }) },
  { page: 'appearance', text: h('viewSection') },
  { page: 'appearance', text: h('viewGrid'), reset: viewerFlag('showGrid') },
  { page: 'appearance', text: h('viewCube'), reset: () => ui().setShowViewCube(prefs().showViewCube) },
  { page: 'appearance', text: h('viewAxes'), reset: viewerFlag('showAxes') },
  // WO-3374: the Colour vision section and its switch (off by default)
  { page: 'appearance', text: ['ui2-colour-safe.wo3374', 'section'] },
  { page: 'appearance', text: ['ui2-colour-safe.wo3374', 'colourSafe'], reset: () => changeLook({ colourSafe: false }) },
  // the New UI switch is never reset by Reset page: turning it off would leave the window

  { page: 'navigation', text: ['navigation-mapping.wo3368', 'orbitAround'], reset: () => cam().setOrbitAround(app().orbitAround) },
  { page: 'navigation', text: ['navigation-mapping.wo3368', 'orbitCoasting'], reset: () => cam().setOrbitCoasting(app().orbitCoasting) },
  { page: 'navigation', text: s('mouseScheme'), reset: () => cam().setNavPreset(app().navPreset) },
  { page: 'navigation', text: s('invertZoomDirection'), reset: () => cam().setInvertZoom(app().invertZoom) },
  { page: 'navigation', text: s('invertPanDirection'), reset: () => cam().setInvertPan(app().invertPan) },

  { page: 'import', text: s('sTLProjection') },
  { page: 'import', text: s('qualityPreset') },
  { page: 'import', text: h('projectionTolerance'), reset: () => cam().setProjectionToleranceDefault(app().projectionToleranceDefault) },
  { page: 'import', text: s('dXFImport') },
  { page: 'import', text: s('keepDrawingOrigin'), reset: () => ui().setDxfKeepOrigin(prefs().dxfKeepOrigin) },

  { page: 'nesting', text: s('nesting') },
  { page: 'nesting', text: h('stockThickness'), reset: () => cam().setDefaultStockThickness(app().defaultStockThicknessMm) },
  { page: 'nesting', text: h('stockPadding'), reset: () => cam().setDefaultStockPadding(app().defaultStockPaddingXYMm) },

  { page: 'performance', text: s('performance') },
  { page: 'performance', text: s('modelRenderFidelity'), reset: () => cam().setBrepTessellationQuality(app().brepTessellationQuality) },
  { page: 'performance', text: s('simulationEngine'), reset: () => cam().setSimulationEngine(app().simulationEngine) },
  // P2-19: Experimental, off on a fresh install.
  { page: 'performance', text: h('rayTraceExperimental'), reset: () => setRayTraceEnabled(false) },

  { page: 'machine', text: s('programListingColours'), reset: () => ui().setProgramListingColours(prefs().programListingColours) },
  // WO-3391: the Gamepad step rows are kit rows of this page now (their reset is the section's own Reset)
  ...(['section', 'pad', 'deadman', 'deadZone', 'speedScale', 'preview', 'enable'] as const).map(key => ({ page: 'machine' as const, text: ['gamepad-jog.wo3259', key] as const })),

  { page: 'assistant', text: s('allowMcpClients') },

  // WO-3391: User data's rows are kit rows of its page now
  ...(['dataFolder', 'verifiedBackup', 'restoreBundle', 'lastKnownGoodRecovery', 'restorePreview', 'collectionDetails'] as const).map(key => ({ page: 'userdata' as const, text: [SHELL, `UserDataStoragePanel.${key}`] as const })),
]

/** The pages Reset page shows on: a page with at least one row it can reset. */
export function resettable(page: SettingsPageId): boolean {
  return SETTINGS_TABLE.some(r => r.page === page && r.reset !== undefined)
}

/** Put one page's settings back to what a fresh install has. */
export function resetPage(page: SettingsPageId): void {
  for (const row of SETTINGS_TABLE) if (row.page === page) row.reset?.()
}
