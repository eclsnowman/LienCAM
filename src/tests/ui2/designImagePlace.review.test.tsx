// @vitest-environment jsdom
//
// Owner 11-05 (reference images): "Adding an image just drops it on the XY plane. How could I add
// it to a model face or plane? How can I scale and resize? ... Selecting the image gives me no
// options for that currently."
//   - Insert > Image asks where: the plane-and-face pick New sketch uses, XY one click on its bar.
//   - The card opens as soon as the picture is in.
//   - Selecting the picture (its row) opens its card; selecting anything else closes it.
//   - Width is typed; the height follows the picture's proportions.
//   - Move to... puts the picture on another plane through the same pick.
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
const { planeTargetArmed, takePlaneTarget } = await import('../../components/model3d/runtime/planeTarget')
const { basePlaneFrame } = await import('../../components/model3d/workbench/basePlanes')
const { sizedToWidth } = await import('../../components/model3d/referenceImage/ReferenceImageCard')
const { imageCardAfterSelect } = await import('../../referenceImage/selection')
const { createLocalGeomService } = await import('../../geom')
const { fakeCreateSceneRuntime } = await import('../model3d/fakeSceneRuntime')
const { FeatureCard } = await import('../../ui2/model/FeatureCard')
const { modelPort, setModelPort } = await import('../../ui2/model/modelPort')
const { createCommandRegistry } = await import('../../commands/registry')

afterEach(() => { cleanup(); setModelPort(undefined) })

const png = () => new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], 'trace.png', { type: 'image/png' })
const image1 = () => window.__solidsWorkbenchHooks!.dag.getNode('reference-image:1')?.payload as { planeNodeId: string; widthMm: number; heightMm: number } | undefined

describe('reference image: where it goes, its card, its size', () => {
  it('sizedToWidth keeps the proportions', () => {
    expect(sizedToWidth({ image: { widthPx: 200, heightPx: 100 } }, 50)).toEqual({ widthMm: 50, heightMm: 25 })
    expect(sizedToWidth({ image: { widthPx: 640, heightPx: 480 } }, 100).heightMm).toBeCloseTo(75, 9)
  })

  it('selecting an image opens its card; anything else closes it; a running tool keeps its own', () => {
    const image = { payload: { datumType: 'reference-image', planeNodeId: 'datum:XY', image: {}, widthMm: 1, heightMm: 1, opacity: 1, name: 'a' } }
    const dag = { getNode: (id: string) => id === 'img' ? image as never : id === 'other' ? { payload: {} } as never : undefined }
    expect(imageCardAfterSelect(dag, 'img', { kind: 'none' })).toEqual({ kind: 'reference-image', mode: 'edit', featureId: 'img' })
    expect(imageCardAfterSelect(dag, 'other', { kind: 'reference-image', featureId: 'img' })).toEqual({ kind: 'none' })
    expect(imageCardAfterSelect(dag, null, { kind: 'reference-image', featureId: 'img' })).toEqual({ kind: 'none' })
    const fillet = { kind: 'fillet', featureId: 'f' }
    expect(imageCardAfterSelect(dag, 'img', fillet)).toBe(fillet)
  })

  it('Insert > Image asks where, the card opens at once, a typed width sizes it, a row selects it, Move re-places it', async () => {
    const registry = createCommandRegistry()
    const undo = registerModelToolCommands(registry)
    try {
      render(
        <>
          <div data-testid="view-box"><ModeCardHost><ModelSceneRuntime createClient={createLocalGeomService} createSceneRuntime={fakeCreateSceneRuntime} /></ModeCardHost></div>
          <aside data-testid="properties-box"><FeatureCard /></aside>
        </>,
      )
      await waitFor(() => expect(getModelRuntimeState().status).toBe('Ready'))
      const image = registry.get('model.image')!
      await waitFor(() => expect(image.availability({ workspace: 'model' } as never).ready).toBe(true))
      act(() => { void image.run({ workspace: 'model' } as never) })
      const input = document.querySelector<HTMLInputElement>('[data-testid="sketch-insert-image-file"]')!
      Object.defineProperty(input, 'files', { value: [png()] })
      await act(async () => { fireEvent.change(input) })

      // asks where: nothing placed yet, the pick bar names the picture and offers XY
      const bar = await waitFor(() => screen.getByTestId('solids-workbench-plane-pick-hint'))
      expect(bar.textContent).toContain('Pick where the picture goes')
      expect(planeTargetArmed()).toBe(true)
      expect(image1()).toBeUndefined()
      fireEvent.click(within(bar).getByTestId('workbench-plane-target-xy'))

      // placed on XY and its card is open straight away, in Properties
      const palette = await waitFor(() => screen.getByTestId('reference-image-palette'))
      expect(screen.getByTestId('properties-box').contains(palette)).toBe(true)
      expect(screen.queryByTestId('solids-workbench-plane-pick-hint')).toBeNull()
      expect(planeTargetArmed()).toBe(false)
      expect(image1()?.planeNodeId).toBe('datum:XY')

      // a typed width: the height follows (200 x 100 picture)
      const width = within(screen.getByTestId('reference-image-width')).getByRole('textbox')
      fireEvent.change(width, { target: { value: '50' } })
      fireEvent.keyDown(width, { key: 'Enter' })
      await waitFor(() => expect(image1()?.widthMm).toBe(50))
      expect(image1()?.heightMm).toBe(25)

      // selecting something else closes the card; selecting the picture's row opens it again
      act(() => { modelPort().actions.select?.('datum:XZ') })
      await waitFor(() => expect(screen.queryByTestId('reference-image-palette')).toBeNull())
      act(() => { modelPort().actions.select?.('reference-image:1') })
      await waitFor(() => screen.getByTestId('reference-image-palette'))

      // Move to...: the card gives way to the same pick; a picked plane takes the picture there
      fireEvent.click(screen.getByTestId('reference-image-move'))
      await waitFor(() => screen.getByTestId('solids-workbench-plane-pick-hint'))
      expect(screen.queryByTestId('reference-image-palette')).toBeNull()
      act(() => { takePlaneTarget({ planeNodeId: 'datum:XZ', frame: basePlaneFrame('datum:XZ')! }) })
      await waitFor(() => screen.getByTestId('reference-image-palette'))
      expect(screen.queryByTestId('solids-workbench-plane-pick-hint')).toBeNull()
      expect(image1()?.planeNodeId).toBe('datum:XZ')
      expect(image1()?.widthMm, 'its size stays').toBe(50)
    } finally { undo() }
  }, 120_000)
})
