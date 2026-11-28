// P5-3 (owner 11-24): the Machine window, every page, as the capture sweep and the type check open it.
// tools/capture/workspaces.mjs takes each picture and runs tools/lib/type-census.mjs over it.

/** The window's pages in nav order (src/ui2/machine/windowState.ts), "kit" being On the table. */
export const MACHINE_WINDOW_PAGES = ['overview', 'machine', 'spindle', 'outputs', 'probing', 'controller', 'allSettings', 'kit']
export const machineWindowScreen = page => `machine-window-${page}`
export const MACHINE_WINDOW_SCREENS = MACHINE_WINDOW_PAGES.map(machineWindowScreen)

/** Where each tier is measured: the window is a desk window; Control's Machine tab is the Control tier. */
export const MACHINE_WINDOW_TYPE = { root: '[data-testid="machine-window"]', tier: 'desk' }
export const CONTROL_MACHINE_TYPE = { root: '[data-testid="control-machine-definition"]', tier: 'control' }

/** Offline LienCNC machine, dark theme, startup windows closed; the window opens over the New UI. */
export async function prepareMachineWindow(page) {
  const { dismissMachineModal, closeHomeWindow } = await import('./harness.mjs')
  await page.waitForFunction(() => Boolean(window.__camStore), null, { timeout: 180_000 })
  await dismissMachineModal(page)
  await closeHomeWindow(page)
  await page.evaluate(async () => {
    const { useCamStore } = await import('/src/store/index.ts')
    const { createLienCncMachine } = await import('/src/lib/machine/liencncSeed.ts')
    const { useUiPrefs } = await import('/src/store/uiPrefs.ts')
    const machine = createLienCncMachine()
    useCamStore.setState({ machineLibrary: [machine], machineChoiceRequired: false })
    useCamStore.getState().setProjectMachine(machine)
    useUiPrefs.getState().setUiColorMode('dark')
  })
}

/** Opens one page of the window and waits for it to draw. */
export async function openMachineWindowPage(page, pageId) {
  await page.evaluate(async id => {
    const w = await import('/src/ui2/machine/windowState.ts')
    w.openMachineDefinition(id === 'kit' ? 'overview' : id)
    if (id === 'kit') w.setMachinePage('kit')
  }, pageId)
  await page.getByTestId('machine-window-body').waitFor({ timeout: 30_000 })
  await page.evaluate(() => document.fonts.ready)
}

/** Every page of the window, one shot each; `shot(screen, typeSpec)` takes the picture and the census. */
export async function machineWindowJourney(page, shot, wanted = () => true) {
  await prepareMachineWindow(page)
  for (const pageId of MACHINE_WINDOW_PAGES) {
    const id = machineWindowScreen(pageId)
    if (!wanted(id)) continue
    await openMachineWindowPage(page, pageId)
    await shot(id, MACHINE_WINDOW_TYPE)
  }
}

/** Control's Machine tab on the LienCNC definition: one screen per definition area (the tab's own area row). */
export const CONTROL_MACHINE_AREAS = ['overview', 'machine', 'spindle', 'outputs', 'probing', 'controller', 'allSettings']
export const controlMachineScreen = area => `control-machine-${area}`
export const CONTROL_MACHINE_SCREENS = CONTROL_MACHINE_AREAS.map(controlMachineScreen)

export async function controlMachineJourney(page, shot, wanted = () => true) {
  await prepareMachineWindow(page)
  await page.evaluate(async () => (await import('/src/ui2/machine/windowState.ts')).closeMachineWindow())
  await page.getByTestId('machine-window').waitFor({ state: 'detached' }).catch(() => {})
  await page.getByTestId('ui2-tab-control').click()
  await page.getByTestId('control-view-machine').click()
  for (const area of CONTROL_MACHINE_AREAS) {
    const id = controlMachineScreen(area)
    if (!wanted(id)) continue
    await page.getByTestId(`machine-def-tab-${area}`).click()
    await page.evaluate(() => document.fonts.ready)
    await shot(id, CONTROL_MACHINE_TYPE)
  }
}
