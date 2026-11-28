// @vitest-environment jsdom
//
// Design tree gaps (11-01): what the new Design workspace lost against the old Model tree, put back
// without new clutter. The Inspect ribbon group (Measure, Section, Mass, Appearance, Parameters) is
// wired to the runtime and opens its panel in an Inspect card; the open part's tree heads with a
// Origin folder (open, with the X/Y/Z axes since 11-02) whose rows carry an eye each; a hidden row keeps its crossed eye in sight.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { waitForLoadedModel3d as waitFor } from '../model3d/loadTolerantWaitFor'
import { ModelSceneRuntime, registerModelToolCommands } from '../../components/model3d/runtime'
import { closeInspect, inspectState, toggleInspectTool } from '../../components/model3d/runtime/inspectSlot'
import { createCommandRegistry, type CommandContext } from '../../commands'
import { createLocalGeomService } from '../../geom'
import { fakeCreateSceneRuntime } from '../model3d/fakeSceneRuntime'
import { createDefaultRegistry } from '../../ui2/registry'
import { registration as modelRegistration } from '../../ui2/model/registration'
import { FeatureCard } from '../../ui2/model/FeatureCard'
import { OriginSection } from '../../ui2/model/originSection'
import { BodiesSection } from '../../ui2/model/sections'
import { EMPTY_SNAPSHOT, setModelPort, type FeatureRow, type ModelActions, type ModelSnapshot } from '../../ui2/model/modelPort'
import { useUiPrefs } from '../../store/uiPrefs'

const row = (id: string, kind: FeatureRow['kind'], over: Partial<FeatureRow> = {}): FeatureRow =>
  ({ id, kind, name: id, suppressed: false, inheritedSuppressed: false, rolledBack: false, hidden: false, degraded: false, genesis: false, ...over })

const SNAP: ModelSnapshot = {
  ...EMPTY_SNAPSHOT,
  features: [
    row('origin', 'datum', { genesis: true, name: 'Origin' }), row('XY', 'datum', { genesis: true }),
    row('XZ', 'datum', { genesis: true }), row('YZ', 'datum', { genesis: true }), row('S1', 'sketch'),
  ],
  bodies: [{ id: 'B1', name: 'Body 1', visible: true }, { id: 'B2', name: 'Body 2', visible: false }],
}

function fakePort(snap: ModelSnapshot, actions: ModelActions = {}): void {
  setModelPort({ snapshot: () => snap, subscribe: () => () => {}, actions })
}

const genesisBefore = useUiPrefs.getState().workbenchHiddenGenesisIds
beforeEach(() => { useUiPrefs.setState({ workbenchHiddenGenesisIds: [] }) })
afterEach(() => { cleanup(); closeInspect(); setModelPort(undefined); useUiPrefs.setState({ workbenchHiddenGenesisIds: genesisBefore }) })

describe('Design tree gaps: the Inspect group', () => {
  it('draws Measure, Section, Mass, Appearance and Parameters, each a registered model.* command that opens its panel', () => {
    const inspect = (modelRegistration.ribbonGroups ?? []).find(g => g.id === 'model-inspect')
    expect(inspect?.actions.map(a => a.commandId)).toEqual(['model.measure', 'model.section', 'model.mass', 'model.appearance', 'model.parameters'])
    const registry = createCommandRegistry()
    const undo = registerModelToolCommands(registry)
    const ctx: CommandContext = { workspace: 'model' }
    const app = createDefaultRegistry()
    for (const id of ['model.measure', 'model.section', 'model.mass', 'model.appearance', 'model.parameters']) {
      expect(registry.get(id as never), id).toBeDefined()
      // declared in the app's registry too, or the ribbon does not draw the button
      expect(app.commandRegistry.get(id as never)?.place, id).toBe('model')
    }
    // nothing mounted: the button says what makes it available
    expect(registry.availability('model.measure', ctx)).toEqual({ ready: false, reason: 'model-runtime.wo3300:reason.openModel' })
    // the press opens the tool, a second press shuts it
    toggleInspectTool('section')
    expect(inspectState().tool).toBe('section')
    toggleInspectTool('section')
    expect(inspectState().tool).toBeNull()
    undo()
  })

  it('shows an Inspect card where the idle Properties card stands; Close shuts it; a running feature wins', () => {
    fakePort(SNAP)
    render(<FeatureCard />)
    expect(screen.getByTestId('model-properties-idle')).toBeTruthy()
    act(() => toggleInspectTool('mass'))
    const card = screen.getByTestId('model-inspect-card')
    expect(card.getAttribute('data-tool')).toBe('mass')
    expect(within(card).getByText('Mass')).toBeTruthy()
    expect(within(card).getByTestId('model-inspect-slot')).toBe(inspectState().slot)
    fireEvent.click(within(card).getByRole('button', { name: 'Close' }))
    expect(inspectState().tool).toBeNull()
    expect(screen.queryByTestId('model-inspect-card')).toBeNull()
    expect(inspectState().slot).toBeNull()
  })

  it("the runtime draws the tool's own panel in the card and arms Measure on the canvas", async () => {
    fakePort(SNAP)
    render(
      <>
        <ModelSceneRuntime createClient={createLocalGeomService} createSceneRuntime={fakeCreateSceneRuntime} />
        <FeatureCard />
      </>,
    )
    await waitFor(() => expect(screen.getByTestId('solids-workbench-canvas')).toBeTruthy())
    act(() => toggleInspectTool('measure'))
    const slot = await waitFor(() => screen.getByTestId('model-inspect-slot'))
    await waitFor(() => expect(within(slot).getByTestId('model-inspect-measure')).toBeTruthy())
    expect(within(slot).getByTestId('measure-panel')).toBeTruthy()
    act(() => toggleInspectTool('section'))
    await waitFor(() => expect(within(screen.getByTestId('model-inspect-slot')).getByTestId('model-inspect-section')).toBeTruthy())
    act(() => toggleInspectTool('parameters'))
    await waitFor(() => expect(within(screen.getByTestId('model-inspect-slot')).getByTestId('model-inspect-parameters')).toBeTruthy())
  })
})

describe('Design tree gaps: the Origin folder and hidden eyes', () => {
  it('heads the part tree with the Origin folder, folded: origin, the three planes and the three axes, each with an eye', () => {
    expect((modelRegistration.browserSections ?? []).map(s => s.id).indexOf('model-origin'))
      .toBeLessThan((modelRegistration.browserSections ?? []).map(s => s.id).indexOf('model-bodies'))
    fakePort(SNAP)
    render(<OriginSection />)
    const group = screen.getByTestId('model-section-origin')
    // option C (the owner 11-05, rule 7 repin): Origin starts folded (it started open from 11-02);
    // one click opens it
    expect(group.getAttribute('data-open')).toBe('false')
    expect(within(group).getByTestId('model-group-origin').textContent).toMatch(/Origin.*7/)
    fireEvent.click(within(group).getByTestId('model-group-origin'))
    expect(group.getAttribute('data-open')).toBe('true')
    expect(['origin', 'XY', 'XZ', 'YZ'].map(id => screen.getByTestId(`model-origin-${id}`).textContent)).toEqual(['Origin', 'XY', 'XZ', 'YZ'])
    expect(['X', 'Y', 'Z'].map(a => screen.getByTestId(`model-origin-axis:${a}`).textContent)).toEqual(['X axis', 'Y axis', 'Z axis'])
    expect(screen.getByTestId('model-origin-eye-axis:Z')).not.toBeNull()
    // the eye turns one plane only, the runtime's own preference
    fireEvent.click(screen.getByTestId('model-origin-eye-XZ'))
    expect(useUiPrefs.getState().workbenchHiddenGenesisIds).toEqual(['XZ'])
    expect(screen.getByTestId('model-origin-eye-XZ').getAttribute('aria-label')).toBe('Show XZ')
    expect(screen.getByTestId('model-origin-eye-XZ').closest('.ui2-model-eye-off')).not.toBeNull()
    expect(screen.getByTestId('model-origin-eye-XY').closest('.ui2-model-eye-off')).toBeNull()
    fireEvent.click(screen.getByTestId('model-origin-eye-XZ'))
    expect(useUiPrefs.getState().workbenchHiddenGenesisIds).toEqual([])
  })

  it("a hidden body keeps its crossed eye in sight; a shown body's eye waits for hover", () => {
    fakePort(SNAP, { toggleBodyVisible: () => {} })
    render(<BodiesSection />)
    expect(screen.getByTestId('model-body-visible-B2').closest('.ui2-model-eye-off')).not.toBeNull()
    expect(screen.getByTestId('model-body-visible-B1').closest('.ui2-model-eye-off')).toBeNull()
  })
})
