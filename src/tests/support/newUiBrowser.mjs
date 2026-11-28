/** The production Control navigation has the same action in its wide and compact presentations. */
export async function chooseBrowserControlView(page, view) {
  const tab = page.getByTestId(`control-view-${view}`)
  if (await tab.count()) await tab.click()
  else await page.getByTestId('control-view-select').locator('select').selectOption(view)
}

/** Leave the startup Home window through its real Close button before testing the workspace. */
export async function closeBrowserHome(page) {
  const home = page.getByTestId('ui2-start-window')
  await home.waitFor({ state: 'visible' })
  await home.getByRole('button', { name: 'Close', exact: true }).click()
  await home.waitFor({ state: 'detached' })
}

/** Reveal the production Post card's fields and preview before exercising them. */
export async function revealBrowserPost(page, mode = 'combined') {
  await page.getByTestId('post-card').waitFor()
  for (let pass = 0; pass < 3; pass++) {
    const closed = page.locator('[data-testid="post-card"] .kit-section-header[aria-expanded="false"]')
    while (await closed.count()) await closed.first().click()
  }
  if (!await page.getByTestId('post-view').evaluate(el => el.open)) await page.getByTestId('post-view-toggle').click()
  const output = page.getByTestId(`post-output-${mode}`)
  if (await output.count()) await output.click()
}
