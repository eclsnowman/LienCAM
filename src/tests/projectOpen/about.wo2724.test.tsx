// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { AboutModal } from '../support/newUiSurfaces'
import { TopToolbar } from '../support/newUiSurfaces'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })
it('WO-2724 exposes About in the app bar Help menu', async () => {
  const { useAboutWindow } = await import('../../ui2/home/aboutWindow')
  const shown = vi.spyOn(useAboutWindow.getState(), 'show')
  render(<TopToolbar />)
  fireEvent.click(screen.getByTestId('ui2-help-menu'))
  fireEvent.click(screen.getByTestId('ui2-help-about'))
  expect(shown).toHaveBeenCalledOnce()
  expect(screen.getByTestId('ui2-help-menu')).toBeTruthy()
  shown.mockRestore()
})
it('WO-2724 supplies new-tab web links and routes desktop clicks to the system browser', () => {
  render(<AboutModal isOpen onClose={() => {}} />)
  const repo = screen.getByRole('link', { name: 'GitHub project' })
  expect(repo.getAttribute('href')).toBe('https://github.com/eclsnowman/LienCAM')
  expect(repo.getAttribute('target')).toBe('_blank')
  expect(screen.getByRole('link', { name: 'Releases' }).getAttribute('href')).toBe('https://github.com/eclsnowman/LienCAM/releases')
  const openProjectLink = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('liencamHost', { openProjectLink })
  fireEvent.click(repo)
  expect(openProjectLink).toHaveBeenCalledWith('https://github.com/eclsnowman/LienCAM')
})
