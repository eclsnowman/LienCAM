// M3 Settings R2: what Search settings finds: every row of the Settings table (./table.ts) in the
// words its page shows, plus each page's own name, so a search for "units" or "zoom" leads to the
// page that holds it. The settingsR2 test holds it: every labelled control a page draws (outside
// the classic panels it hosts) is in the table under that page.
import { useText } from '../../i18n'
import { SETTINGS_PAGES, type SettingsPageId } from './pages'
import { SETTINGS_TABLE, type SettingsTextArea } from './table'
import { GAMEPAD_JOG_AXES, GAMEPAD_JOG_DIRECTIONS } from '../../lib/machine/gamepadJogInput'

export interface SettingsEntry {
  readonly page: SettingsPageId
  readonly label: string
}

export function useSettingsIndex(): readonly SettingsEntry[] {
  // one lookup per area the table names; each re-renders the window when the language changes
  const words: Record<SettingsTextArea, (key: string) => string> = {
    'ui2-settings-home.wo3304': useText('ui2-settings-home.wo3304') as (key: string) => string,
    'app-shell-settings-menus': useText('app-shell-settings-menus') as (key: string) => string,
    language: useText('language') as (key: string) => string,
    'guided-setup.wo3256': useText('guided-setup.wo3256') as (key: string) => string,
    'ui2-colour-safe.wo3374': useText('ui2-colour-safe.wo3374') as (key: string) => string,
    'navigation-mapping.wo3368': useText('navigation-mapping.wo3368') as (key: string) => string,
    'gamepad-jog.wo3259': useText('gamepad-jog.wo3259') as (key: string) => string,
  }
  const gamepad = useText('gamepad-jog.wo3259')
  const page = words['ui2-settings-home.wo3304']
  return [
    // every page is found by its own name too
    ...SETTINGS_PAGES.map(id => ({ page: id, label: page(`page_${id}`) })),
    ...SETTINGS_TABLE.map(row => ({ page: row.page, label: lookUp(words, row.text[0], row.text[1]) })),
    // WO-3391: the Gamepad step's direction rows and its Invert X/Y/Z (words the app fills in)
    ...GAMEPAD_JOG_DIRECTIONS.map(d => ({ page: 'machine' as const, label: d })),
    ...GAMEPAD_JOG_AXES.map(axis => ({ page: 'machine' as const, label: gamepad('invert', { axis }) })),
  ]
}

/** One table row's words, in the area that holds them. */
function lookUp(words: Readonly<Record<SettingsTextArea, (key: string) => string>>, area: SettingsTextArea, key: string): string {
  const text = words[area]
  return text(key)
}

/** The rows whose words hold every word of the query (any order, any case). */
export function searchSettings(index: readonly SettingsEntry[], query: string): readonly SettingsEntry[] {
  const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return []
  const seen = new Set<string>()
  return index.filter(e => {
    const text = e.label.toLocaleLowerCase()
    if (!words.every(w => text.includes(w))) return false
    const key = `${e.page}|${e.label}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}
