// @vitest-environment jsdom
// Beta saved-data protection: the New UI console pill offers Save a copy (an icon, hover text) on the
// warning that says a refused alpha session is kept, and pressing it saves the kept project as a file.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, within } from '@testing-library/react'
import { useCamStore } from '../../store'
import { keepRefusedSessionProject } from '../../store/refusedSessionProject'
import { ConsolePill } from '../../ui2/home/ConsolePill'

const saveFile = vi.hoisted(() => vi.fn(async (_name: string, _text: string | Blob, _type?: string): Promise<string | null> => 'saved'))
vi.mock('../../lib/saveFile', async importOriginal => {
  const { typedMock } = await import('../support/typedMock')
  return typedMock<typeof import('../../lib/saveFile')>({ ...(await importOriginal<typeof import('../../lib/saveFile')>()), saveFile })
})

afterEach(() => { cleanup(); localStorage.clear() })

describe('console pill Save a copy', () => {
  it('shows an icon-only button on the kept-session warning and saves the kept project', async () => {
    keepRefusedSessionProject({ name: 'Old sketch' })
    act(() => useCamStore.getState().addConsoleEvent({ source: 'app', severity: 'warning', message: 'Kept.', action: { kind: 'save-kept-project', label: 'Save a copy' } }))
    const { getByTestId } = render(<ConsolePill />)
    fireEvent.click(getByTestId('ui2-console-pill'))
    const btn = within(getByTestId('ui2-console-card')).getByLabelText('Save a copy')
    expect(btn.textContent).toBe('')
    fireEvent.click(btn)
    await vi.waitFor(() => expect(saveFile).toHaveBeenCalledWith('Old sketch (older version).camproject', '{"name":"Old sketch"}', 'application/json'))
  })
})
