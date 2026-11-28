// @vitest-environment jsdom
// Owner 2026-10-28 F6 / WO-3463: exercise the live surfaces after Classic deletion.
import { afterEach, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { createElement as h } from 'react'
import { i18n } from '../../i18n'
import { useCamStore } from '../../store'
import { SettingsWindow } from '../../ui2/settings/SettingsWindow'
import { ConsoleLog } from '../../ui2/home/ConsoleLog'
import { useConsoleCard } from '../../ui2/home/consoleCard'
import { ContextMenuHost } from '../../ui2/context-menu/ContextMenuHost'
import { contextMenu } from '../../ui2/context-menu/menuState'
import type { ImportedGeometry } from '../../types'
const makeGeometry = (): ImportedGeometry => ({ id: 'g', name: 'Part', filename: 'part.stl', type: 'mesh', format: 'stl', loaded: true, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 10, z: 10 }, size: { x: 10, y: 10, z: 10 }, center: { x: 5, y: 5, z: 5 } } })

afterEach(async () => {
  cleanup()
  contextMenu.close()
  useConsoleCard.getState().setOpen(false)
  await i18n.changeLanguage('en')
})

it('WO-2320 audit: the New UI language picker uses the language catalog label', async () => {
  i18n.addResourceBundle('de', 'language', { label: 'Oberflaechensprache' }, true, true)
  try {
    await act(async () => { await i18n.changeLanguage('de') })
    useCamStore.setState({ activeModal: 'settings' })
    render(h(SettingsWindow))
    expect(within(screen.getByTestId('settings2-language')).getByRole('combobox').getAttribute('aria-label')).toBe('Oberflaechensprache')
  } finally { i18n.removeResourceBundle('de', 'language') }
})

it('WO-2320 audit: New UI menu translates Show Hide Lock and Unlock at the rendering boundary', async () => {
  i18n.addResourceBundle('de', 'ui2-context-menu.m3b3', { show: 'Anzeigen', hide: 'Verbergen', lock: 'Sperren', unlock: 'Entsperren' }, true, true)
  try {
    await act(async () => { await i18n.changeLanguage('de') })
    for (const [visible, locked, showHide, lockUnlock] of [[true, false, 'Verbergen', 'Sperren'], [false, true, 'Anzeigen', 'Entsperren']] as const) {
      cleanup()
      useCamStore.setState(s => ({ workspace: 'cam', viewer: { ...s.viewer, mode: 'setup' }, project: { ...s.project, geometry: [{ ...makeGeometry(), id: 'g', visible, hidden: !visible, locked }] } }))
      contextMenu.open({ kind: 'part', partId: 'g', partKind: 'geometry' }, { x: 10, y: 10 })
      render(h(ContextMenuHost))
      expect(screen.getByRole('menuitem', { name: showHide }).textContent).toContain(showHide)
      expect(screen.getByRole('menuitem', { name: lockUnlock }).textContent).toContain(lockUnlock)
    }
  } finally { i18n.removeResourceBundle('de', 'ui2-context-menu.m3b3') }
})

it('WO-2320 audit: New UI console log translates chips while preserving severity filters', async () => {
  useCamStore.setState({ consoleEvents: [
    { id: 1, at: 0, severity: 'error', source: 'fixture', message: 'Error event' },
    { id: 2, at: 0, severity: 'info', source: 'fixture', message: 'Info event' },
  ], consoleReadThroughId: 0 })
  i18n.addResourceBundle('de', 'app-shell-settings-menus', { BottomConsole: { all: 'alle', info: 'hinweis', success: 'erfolg', warning: 'warnung', error: 'fehler' } }, true, true)
  try {
    await act(async () => { await i18n.changeLanguage('de') })
    render(h(ConsoleLog))
    for (const [id, label] of [['all', 'alle'], ['info', 'hinweis'], ['success', 'erfolg'], ['warning', 'warnung'], ['error', 'fehler']]) {
      expect(screen.getByTestId(`ui2-console-filter-${id}`).textContent).toBe(label)
    }
    fireEvent.click(screen.getByTestId('ui2-console-filter-error'))
    expect(screen.queryByTestId('ui2-console-event-1')).not.toBeNull()
    expect(screen.queryByTestId('ui2-console-event-2')).toBeNull()
  } finally { i18n.removeResourceBundle('de', 'app-shell-settings-menus') }
})
