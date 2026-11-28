// WO-3304 (UI M2 W2-11): the Settings window of the New UI (spec 6.8, MISFIT-HOMES M17 and M30).
// A kit Window with app pages only, grouped Input / Work / More (M3 Settings R2), with Search
// settings above the page. Machine facts live in the Machine window.
import { useState } from 'react'
import { Button, TextField, Window } from '../../components/kit'
import { useText } from '../../i18n'
import { useCamStore } from '../../store'
import { openMachineDefinition } from '../machine/windowState'
import { openHelpTopic } from '../../help/helpOpen'
import { useAboutWindow } from '../home/aboutWindow'
import { SETTINGS_GROUP, SETTINGS_PAGES, SettingsPage, type SettingsPageId } from './pages'
import { searchSettings, useSettingsIndex } from './search'
import { takeSettingsStartPage } from './openSettings'
import { useSettingsModel } from './useSettingsModel'
import { resetPage, resettable } from './table'
import './settings.css'

/** The Help topic the title bar's ? opens. */
const SETTINGS_HELP_TOPIC = 'settings-tour'
const MOVED_CONTROLLER = 'moved-controller'
const MOVED_ABOUT = 'moved-about'
/** Each page's icon in the page list (R2 plan: grouped pages with icons). */
const PAGE_ICON: Readonly<Record<SettingsPageId, string>> = {
  general: 'settings', appearance: 'eye', navigation: 'pointer', shortcuts: 'keyboard', import: 'file-import',
  nesting: 'boxes', performance: 'gauge', machine: 'machine', assistant: 'assistant', userdata: 'storage',
}

function OpenSettingsWindow() {
  const t = useText('ui2-settings-home.wo3304')
  const shell = useText('app-shell-settings-menus')
  const closeModal = useCamStore(s => s.closeModal)
  const model = useSettingsModel()
  const [page, setPage] = useState<SettingsPageId>(takeSettingsStartPage)
  const [query, setQuery] = useState('')
  const index = useSettingsIndex()
  const hits = searchSettings(index, query)
  const searching = query.trim() !== ''
  return (
    <>
      <Window
        open
        testId="settings2-window"
        title={t('settingsTitle')}
        closeLabel={t('close')}
        onClose={closeModal}
        icon="settings"
        help={{ label: t('help'), onPress: () => openHelpTopic(SETTINGS_HELP_TOPIC) }}
        panels
        nav={[
          ...SETTINGS_PAGES.map(id => {
            const group = SETTINGS_GROUP[id]
            return { id, label: t(`page_${id}`), icon: PAGE_ICON[id], group: group === undefined ? undefined : t(`group_${group}`) }
          }),
          // pages that moved out of Settings: the row opens where the page lives now
          { id: MOVED_CONTROLLER, label: shell('SettingsModal.gRBLControllerSettings'), group: t('moved'), icon: 'machine', trailing: t('machineWord') },
          { id: MOVED_ABOUT, label: shell('SettingsModal.about'), icon: 'info', trailing: t('help') },
        ]}
        activeNav={page}
        onNav={id => {
          if (id === MOVED_CONTROLLER) { closeModal(); openMachineDefinition('controller'); return }
          if (id === MOVED_ABOUT) { closeModal(); useAboutWindow.getState().show(); return }
          setQuery('')
          setPage(id as SettingsPageId)
        }}
        footer={{
          ...(resettable(page)
            ? { ghost: { label: t('resetPage'), onPress: () => resetPage(page) } }
            : {}),
          primary: { label: t('done'), onPress: closeModal },
        }}
      >
        <div className="ui2-settings-search">
          <TextField testId="settings2-search" ariaLabel={t('searchSettings')} placeholder={t('searchSettings')} value={query} onChange={setQuery} />
        </div>
        {searching ? (
          <div className="ui2-settings-results" data-testid="settings2-results">
            {hits.length === 0
              ? <p className="ui2-settings-hint" data-testid="settings2-search-none">{t('searchNone')}</p>
              : hits.map(h => (
                <Button
                  key={`${h.page}|${h.label}`}
                  kind="momentary"
                  form="text"
                  emphasis="ghost"
                  testId={`settings2-hit-${h.page}`}
                  label={t('searchIn', { label: h.label, page: t(`page_${h.page}`) })}
                  onPress={() => { setQuery(''); setPage(h.page) }}
                />
              ))}
          </div>
        ) : (
          <div data-testid={`settings2-page-${page}`}>
            <SettingsPage id={page} model={model} />
          </div>
        )}
      </Window>
    </>
  )
}

/** The Settings window, open while Settings is the active window (the same store flag the classic
 *  window reads, so every opener keeps working). */
export function SettingsWindow() {
  const open = useCamStore(s => s.activeModal === 'settings')
  return open ? <OpenSettingsWindow /> : null
}
