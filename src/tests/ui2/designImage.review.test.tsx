// @vitest-environment jsdom
//
// Zoom-audit side findings (11-04), Design:
//   1. The Design ribbon's Image button was declared but never drawn: no model.image command was
//      registered. It now runs the same picker and insert as Sketch > Image; with no sketch open the
//      picture goes on the selected plane, else on XY.
//   2. The Reference image panel docked under the view, where the view cube covered it at 1920 and
//      its bottom was cut off at 3840. Under the New UI it now draws in the Properties card, the
//      way Form and Relief do.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { waitForLoadedModel3d as waitFor } from '../model3d/loadTolerantWaitFor'

vi.mock('../../components/model3d/referenceImage/referenceImageScene', async importOriginal => {
  const { typedMock } = await import('../support/typedMock')
  return typedMock<typeof import('../../components/model3d/referenceImage/referenceImageScene')>({
    ...(await importOriginal<typeof import('../../components/model3d/referenceImage/referenceImageScene')>()),
    // jsdom decodes no pictures: a 200 x 100 one
    decodeReferenceImage: async () => ({ naturalWidth: 200, naturalHeight: 100 }) as HTMLImageElement,
  })
})

const { ModelSceneRuntime, registerModelToolCommands } = await import('../../components/model3d/runtime')
const { getModelRuntimeState } = await import('../../components/model3d/runtime/modelRuntimeTools')
const { ModeCardHost } = await import('../../components/model3d/runtime/modeSlot')
const { createLocalGeomService } = await import('../../geom')
const { fakeCreateSceneRuntime } = await import('../model3d/fakeSceneRuntime')
const { FeatureCard } = await import('../../ui2/model/FeatureCard')
const { modelPort, setModelPort } = await import('../../ui2/model/modelPort')
const { createCommandRegistry } = await import('../../commands/registry')

afterEach(() => { cleanup(); setModelPort(undefined) })

const png = () => new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], 'trace.png', { type: 'image/png' })

describe('Design Image button and Reference image panel', () => {
  it('model.image picks a picture, places it with no sketch open, and its panel draws in the Properties card', async () => {
    const registry = createCommandRegistry()
    const undo = registerModelToolCommands(registry)
    try {
      // before: no such command, so the ribbon never drew Design's Image button
      const image = registry.get('model.image')
      expect(image, 'a model.image command').toBeDefined()

      render(
        <>
          <div data-testid="view-box"><ModeCardHost><ModelSceneRuntime createClient={createLocalGeomService} createSceneRuntime={fakeCreateSceneRuntime} /></ModeCardHost></div>
          <aside data-testid="properties-box"><FeatureCard /></aside>
        </>,
      )
      await waitFor(() => expect(getModelRuntimeState().status).toBe('Ready'))
      await waitFor(() => expect(image!.availability({ workspace: 'model' } as never).ready).toBe(true))

      act(() => { void image!.run({ workspace: 'model' } as never) })
      const input = document.querySelector<HTMLInputElement>('[data-testid="sketch-insert-image-file"]')
      expect(input, 'the same picker as Sketch > Image').not.toBeNull()
      expect(input!.accept).toBe('.png,.jpg,.jpeg')
      Object.defineProperty(input!, 'files', { value: [png()] })
      await act(async () => { fireEvent.change(input!) })

      // Repinned 11-05 (owner: "Insert > Image asks WHERE before dropping it"): with no sketch open
      // and no plane selected, the pick asks where; XY on its bar is the default. Before, the
      // picture dropped on XY straight away. designImagePlace.review.test.tsx covers the pick itself.
      fireEvent.click(await waitFor(() => screen.getByTestId('workbench-plane-target-xy')))
      // the picture is in the part, selected, and its card is open (the tree's Edit still opens it)
      await waitFor(() => expect(modelPort().snapshot().features.map(f => f.id)).toContain('reference-image:1'))
      expect(modelPort().snapshot().selectedId).toBe('reference-image:1')
      act(() => { modelPort().actions.editFeature?.('reference-image:1') })
      const palette = await waitFor(() => screen.getByTestId('reference-image-palette'))
      // before: the panel docked in the view's box, under the view
      expect(screen.getByTestId('properties-box').contains(palette), 'the panel in the Properties card').toBe(true)
      expect(screen.getByTestId('view-box').contains(palette)).toBe(false)
      expect(screen.getByTestId('model-mode-slot').getAttribute('data-mode')).toBe('reference-image')
      // in the card it is one kit card, as Form and Relief: sections with summaries, kit fields and
      // toggles; before: the old palette's slider, bare inputs and native checkboxes
      expect(palette.getAttribute('data-kit'), 'a kit card').toBe('Card')
      const sections = palette.querySelectorAll('.kit-section')
      expect(sections.length).toBe(3)
      for (const sec of sections) expect(sec.querySelector('.kit-section-summary')?.textContent, sec.textContent ?? '').toBeTruthy()
      expect(palette.querySelector('input[type="range"], input[type="checkbox"]:not(.kit-toggle input), .relief-row')).toBeNull()
      for (const id of ['reference-image-name', 'reference-image-opacity', 'reference-image-x', 'reference-image-y', 'reference-image-angle', 'reference-image-width', 'reference-image-flip-horizontal', 'reference-image-lock-scale']) {
        expect(screen.getByTestId(id).getAttribute('data-kit'), id).toMatch(/^(TextField|NumberField|Toggle)$/)
      }
      // a typed angle reaches the picture
      const angle = within(screen.getByTestId('reference-image-angle')).getByRole('textbox')
      fireEvent.change(angle, { target: { value: '30' } })
      fireEvent.keyDown(angle, { key: 'Enter' })
      await waitFor(() => expect((screen.getByTestId('reference-image-group-place').textContent ?? '')).toContain('30'))

      // closing it gives the card back to Properties
      fireEvent.click(within(palette).getByRole('button', { name: 'Close reference image' }))
      await waitFor(() => expect(screen.queryByTestId('reference-image-palette')).toBeNull())
      await waitFor(() => expect(screen.queryByTestId('model-mode-slot')).toBeNull())
    } finally { undo() }
  }, 120_000)
})
