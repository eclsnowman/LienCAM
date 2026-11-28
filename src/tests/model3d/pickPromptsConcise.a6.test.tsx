// @vitest-environment jsdom
//
// Part editor audit A6 (11-03): two pick prompts in the part editor's prompt bar.
// - Hole read "Click faces on the body to hole...". That is a sentence built for every dress-up tool,
//   now used only by Hole, and its "..." made it look cut off.
// - New sketch on a part with a body read "Click a base plane, visible construction plane, or flat
//   face to start the sketch". That is long for one line (spec 1: concise).
import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { waitForLoadedModel3d as waitFor } from './loadTolerantWaitFor'
import { SolidsWorkbenchPage } from '../../components/model3d'
import { createLocalGeomService } from '../../geom'
import { createFakeSceneRuntime } from './fakeSceneRuntime'
import { mintRectangleSketch } from './mintRectangleSketch'

afterEach(cleanup)

async function box(): Promise<void> {
  const runtime = createFakeSceneRuntime()
  render(<SolidsWorkbenchPage createClient={createLocalGeomService} createSceneRuntime={() => runtime} />)
  await waitFor(() => expect(screen.getByTestId('solids-workbench-status').textContent).toMatch(/ready/i), { timeout: 20_000 })
  await mintRectangleSketch({ width: '40', height: '20', offset: '10' })
  await waitFor(() => expect(screen.getByTestId('feature-row-SK1')).toBeTruthy())
  fireEvent.click(screen.getByTestId('workbench-extrude'))
  const input = screen.getByTestId('extrude-distance').querySelector('input') as HTMLInputElement
  fireEvent.change(input, { target: { value: '20' } }); fireEvent.blur(input)
  fireEvent.click(screen.getByTestId('dialog-shell-apply'))
  await waitFor(() => expect(window.__solidsWorkbenchHooks?.getBodyHandle('F1')).not.toBeUndefined(), { timeout: 20_000 })
}

describe('part editor pick prompts are short and whole (audit A6)', () => {
  it('Hole asks for a face in plain words, with nothing that reads as cut off', async () => {
    await box()
    fireEvent.click(screen.getByTestId('workbench-hole'))
    const hint = screen.getByTestId('solids-workbench-dressup-hint').textContent ?? ''
    expect(hint).toContain('Click a face to place the hole')
    expect(hint).not.toContain('...')
    expect(hint).not.toMatch(/to hole/)
  }, 60_000)

  it('New sketch on a part with a body asks for a plane or a flat face in one short line', async () => {
    await box()
    fireEvent.click(screen.getByTestId('workbench-new-sketch'))
    const hint = screen.getByTestId('solids-workbench-plane-pick-hint').textContent ?? ''
    expect(hint).toContain('Click a plane or a flat face to start the sketch.')
    expect(hint).not.toMatch(/base plane, visible construction plane/)
  }, 60_000)
})

// Architect condition 1 (11-04): both prompts, and the status-pill line that repeats the sketch one, come
// from the catalogs in en, de, es and fr; none is hard-coded English.
import de from '../../i18n/locales/de/sketch-and-model-workbench'
import es from '../../i18n/locales/es/sketch-and-model-workbench'
import fr from '../../i18n/locales/fr/sketch-and-model-workbench'
import { resolveMessage } from '../../notices'

describe('the A6 prompts are in every catalog (audit A6)', () => {
  const keys = ['clickABasePlaneVisibleConstructionPlaneOrFlat', 'holeClickAFace', 'pickAPlaneOrAFlatFaceForThe'] as const
  it('English', () => {
    expect(resolveMessage('sketch-and-model-workbench:SolidsWorkbenchPage.clickABasePlaneVisibleConstructionPlaneOrFlat')).toBe('Click a plane or a flat face to start the sketch.')
    expect(resolveMessage('sketch-and-model-workbench:SolidsWorkbenchPage.holeClickAFace')).toBe('Click a face to place the hole')
    expect(resolveMessage('sketch-and-model-workbench:SolidsWorkbenchPage.pickAPlaneOrAFlatFaceForThe')).toBe('Click a plane or a flat face to start the sketch.')
  })
  it.each([['de', de], ['es', es], ['fr', fr]] as const)('%s', (_lang, catalog) => {
    const page = (catalog as unknown as Record<string, Record<string, string>>).SolidsWorkbenchPage
    for (const key of keys) expect(page?.[key], key).toMatch(/\S/)
  })
})
