// @vitest-environment jsdom
// Owner 2026-10-28 F6 / WO-3463: the New UI is the only UI, including old profiles and links.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { PERSISTED_USER_DATA_REGISTRY } from '../../store/persistedKeys'
import { SettingsWindow } from '../../ui2/settings/SettingsWindow'
import { HelpMenu } from '../../ui2/home/HelpMenu'
import { useCamStore } from '../../store'

vi.mock('../../ui2/shell', async () => {
  const { typedMock } = await import('../support/typedMock')
  return typedMock<typeof import('../../ui2/shell')>({ Ui2Shell: () => <main data-testid="only-shell" /> })
})
const { default: App } = await import('../../App')

afterEach(() => { cleanup(); localStorage.clear(); window.history.replaceState(null, '', '/') })

describe('WO-3463 Classic deletion', () => {
  it.each(['/', '/?newui=0', '/?newui=false'])('renders the New UI for an old off profile at %s without migrating its obsolete key', (url) => {
    localStorage.setItem('liencam.ui2.newUi', '0')
    window.history.replaceState(null, '', url)
    render(<App />)
    expect(screen.getByTestId('ui2-root')).toBeTruthy()
    expect(screen.getByTestId('only-shell')).toBeTruthy()
    expect(document.querySelector('.app-shell')).toBeNull()
    expect(localStorage.getItem('liencam.ui2.newUi')).toBe('0')
    expect(Object.keys(PERSISTED_USER_DATA_REGISTRY)).not.toContain('newUiSwitch')
  })

  it('offers no Classic entry in Help or Settings, including settings search', () => {
    useCamStore.setState({ activeModal: 'settings' })
    render(<><SettingsWindow /><HelpMenu /></>)
    fireEvent.click(screen.getByTestId('ui2-help-menu'))
    expect(screen.queryByTestId('ui2-help-classic')).toBeNull()
    expect(screen.queryByTestId('settings2-new-ui')).toBeNull()
    expect(document.body.textContent).not.toMatch(/Classic UI|New UI/)
  })

  it('has no legacy shell or gate in the production entry point', () => {
    const app = readFileSync(resolve('src/App.tsx'), 'utf8')
    expect(app).toContain('return <Ui2Root />')
    expect(app).not.toMatch(/LegacyApp|CamApp|NewUiGate/)
    expect(existsSync(resolve('src/ui2/NewUiGate.tsx'))).toBe(false)
  })
})
