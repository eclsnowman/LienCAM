// @vitest-environment jsdom
//
// B-07 (review 11-03): Form in the New UI. Its palette was docked as a column of the Model view's
// own box; the New UI's view is a column, so the palette stacked under the view and squeezed the
// view to a strip (the cage a tiny clipped square at the top edge, Fit view no help). The Form
// ribbon button also opened the session straight, so a new part's pending sketch-plane pick stayed
// armed with its prompt over the Form view. Now the palette draws in the Properties card (the
// view keeps its size), and entering Form runs the Model's own Form button, which ends the pick.
import { afterEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { waitForLoadedModel3d as waitFor } from '../model3d/loadTolerantWaitFor'
import { ModelSceneRuntime } from '../../components/model3d/runtime'
import { getModelRuntimeState, runModelRuntimeTool } from '../../components/model3d/runtime/modelRuntimeTools'
import { createLocalGeomService } from '../../geom'
import { fakeCreateSceneRuntime } from '../model3d/fakeSceneRuntime'
import { FeatureCard } from '../../ui2/model/FeatureCard'
import { MODE_COMMANDS } from '../../ui2/model-modes/commands'
import { setModelPort } from '../../ui2/model/modelPort'
import { useCamStore } from '../../store'

afterEach(() => { cleanup(); setModelPort(undefined) })

describe('B-07: Form opens in the Properties card, not in the view', () => {
  it('draws the Form palette in the card, keeps it out of the view, and ends the new part\'s plane pick', async () => {
    render(
      <>
        <div data-testid="view-box"><ModelSceneRuntime createClient={createLocalGeomService} createSceneRuntime={fakeCreateSceneRuntime} /></div>
        <aside data-testid="properties-box"><FeatureCard /></aside>
      </>,
    )
    await waitFor(() => expect(screen.getByTestId('solids-workbench-canvas')).toBeTruthy())
    await waitFor(() => expect(getModelRuntimeState().status).toBe('Ready'))
    // a new part opens on its sketch-plane pick
    act(() => { expect(runModelRuntimeTool('new-sketch')).toBe(true) })
    await waitFor(() => expect(screen.getByTestId('solids-workbench-plane-pick-hint')).toBeTruthy())

    // the ribbon's Form button
    const enterForm = MODE_COMMANDS.find(c => c.id === 'model.enterMode.form')!
    act(() => { enterForm.run({ workspace: 'model' } as never) })

    const palette = await waitFor(() => screen.getByTestId('form-palette-shell'))
    expect(screen.getByTestId('properties-box').contains(palette)).toBe(true)
    expect(screen.getByTestId('view-box').contains(palette)).toBe(false)
    const slot = within(screen.getByTestId('model-mode-slot'))
    expect(slot.getByRole('button', { name: 'Finish Form' })).toBeTruthy()
    // Order A (repinned from B-07's docked palette in the card): the settings are one kit card, never a
    // docked palette, so no fixed docked width and no fold to the side
    expect(palette.getAttribute('data-kit')).toBe('Card')
    expect(palette.style.width).toBe('')
    expect(screen.queryByTestId('form-palette-shell-fold')).toBeNull()
    // spec v1.1 rows: sections with summaries; a row is a label and one kit control, the unit in the field;
    // no bare X/Y/Z inputs, no trailing unit words, no bare slider (every number is a field)
    const sections = palette.querySelectorAll('.kit-section')
    expect(sections.length).toBeGreaterThanOrEqual(5)
    for (const sec of sections) expect(sec.querySelector('.kit-section-summary')?.textContent, sec.textContent ?? '').toBeTruthy()
    for (const row of palette.querySelectorAll('.kit-proprow-value')) expect(row.querySelectorAll(':scope > [data-kit]').length, row.parentElement?.textContent ?? '').toBe(1)
    expect(palette.querySelector('.form-seg, .form-seg-label, .form-row, input[type="number"]')).toBeNull()
    expect(palette.querySelector('input[type="range"]')).toBeNull()
    expect(within(screen.getByTestId('form-segments-x')).getByRole('textbox', { name: 'X segments' })).toBeTruthy()
    // the pending plane pick ended with Form's start
    await waitFor(() => expect(screen.queryByTestId('solids-workbench-plane-pick-hint')).toBeNull())
    // and the console's latest line says what is armed now, not the ended pick's prompt
    // (repinned 11-05, clean-UI rule: the line was clipped, now fewer words; formCardTextFit pins it)
    expect(useCamStore.getState().consoleEvents.at(-1)?.message).toBe('Form: drag points, then Finish Form.')

    // Cancel leaves Form; the card goes back to Properties
    fireEvent.click(slot.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByTestId('form-palette-shell')).toBeNull())
    await waitFor(() => expect(screen.queryByTestId('model-mode-slot')).toBeNull())
  }, 120_000)
})
