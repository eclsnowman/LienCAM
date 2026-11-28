/**
 * Shared application capture boundary. A capture script supplies only the
 * project/action/provenance that makes its evidence unique; this module owns
 * Vite, Chromium, app readiness, error collection, screenshots, and JSON.
 */
import { chromium } from 'playwright'
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import {
  captureProvenancedScreenshot,
  withViteCaptureServer,
} from './provenance.mjs'

export { captureProvenancedScreenshot, withViteCaptureServer } from './provenance.mjs'

export const CHROMIUM_CAPTURE_ARGS = [
  '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
  '--ignore-gpu-blocklist',
]

const shotRecord = ({ bytes, hash, sourceProvenance }) => ({
  ...sourceProvenance, screenshotBytes: bytes, screenshotSha256: hash,
})

/** Atomically persist the live source identity for one or more screenshots. */
export function persistCaptureProvenance({ provenancePath, shots }) {
  const absolutePath = path.resolve(provenancePath)
  const tempPath = `${absolutePath}.tmp`
  const entries = Object.entries(shots || {})
  if (!entries.length) throw new TypeError('CAPTURE PROVENANCE HARD-FAIL: at least one shot result is required')
  mkdirSync(path.dirname(absolutePath), { recursive: true })
  rmSync(absolutePath, { force: true })
  rmSync(tempPath, { force: true })
  try {
    writeFileSync(tempPath, `${JSON.stringify({
      schemaVersion: 1,
      shots: Object.fromEntries(entries.map(([name, result]) => [name, shotRecord(result)])),
    }, null, 2)}\n`)
    renameSync(tempPath, absolutePath)
  } catch (error) {
    rmSync(tempPath, { force: true })
    rmSync(absolutePath, { force: true })
    throw new Error(`CAPTURE PROVENANCE HARD-FAIL: could not persist provenance.json: ${errorText(error)}`)
  }
  return absolutePath
}

/** Leave startup Home before interacting with the New UI workspace. */
export async function closeHomeWindow(page) {
  const home = page.getByTestId('ui2-start-window')
  if (await home.isVisible()) {
    await home.getByRole('button', { name: 'Close', exact: true }).click()
    await home.waitFor({ state: 'detached' })
  }
}

/** Dismiss the forced-choice modal without leaving its dimming scrim behind. */
export async function dismissMachineModal(page) {
  const backdrop = page.locator('.modal-backdrop')
  let hadModal = false
  try {
    await backdrop.first().waitFor({ state: 'visible', timeout: 4000 })
    hadModal = true
  } catch { /* no modal */ }

  let viaButton = false
  if (hadModal) {
    const useBtn = page.getByRole('button', { name: /use this machine/i })
    try {
      if (await useBtn.count()) {
        await useBtn.first().click({ timeout: 2000 })
        viaButton = true
      }
    } catch { /* disabled: the store fallback below is authoritative */ }
    await page.evaluate(() => {
      const state = window.__camStore?.getState?.()
      if (!state?.machineChoiceRequired) return
      const library = state.machineLibrary || []
      const selected = library.find(machine => machine.id === state.appSettings?.defaultMachineId)
        || library[0]
      if (selected && state.setProjectMachine && state.addMachineToLibrary) {
        const bound = { ...selected, id: 'capture-machine', name: 'Capture Machine' }
        if (!library.some(machine => machine.id === bound.id)) state.addMachineToLibrary(bound)
        state.setProjectMachine({ ...bound })
      }
      window.__camStore.getState().setMachineChoiceRequired(false)
    })
    await backdrop.first().waitFor({ state: 'detached', timeout: 5000 }).catch(() => {})
  }
  return { dismissed: await backdrop.count() === 0, hadModal, viaButton }
}

function errorText(error) {
  return error instanceof Error ? error.message : String(error)
}

// P0-353: measured cold starts took 25.8 s warm and 72.0 s cold on Windows, so the store wait
// shares the 90 s server budget instead of a fixed 30 s window.
export const DEFAULT_STORE_STARTUP_TIMEOUT_MS = 90_000
const STORE_DIAGNOSTIC_TIMEOUT_MS = 1_000

/**
 * Wait for the live app store. Bounded; on expiry throw the actual startup state
 * (elapsed, url, readyState, browser errors, server output tail) instead of a bare timeout.
 */
export async function waitForCaptureStore(page, {
  timeoutMs = DEFAULT_STORE_STARTUP_TIMEOUT_MS,
  pageErrors = [],
  consoleErrors = [],
  serverOutput = () => '',
} = {}) {
  const startedAt = Date.now()
  try {
    await page.waitForFunction(() => Boolean(window.__camStore), null, { timeout: timeoutMs })
  } catch (error) {
    let state
    let probeTimer
    try {
      // A renderer that timed out may also stop answering evaluate. Diagnostics
      // must not prevent the HARD-FAIL from reaching browser/server cleanup.
      state = await Promise.race([
        Promise.resolve().then(() => page.evaluate(() => ({
          url: location.href, readyState: document.readyState, hasCanvas: Boolean(document.querySelector('canvas')),
        }))),
        new Promise((_, reject) => {
          probeTimer = setTimeout(() => reject(new Error(
            `page-state probe timed out after ${STORE_DIAGNOSTIC_TIMEOUT_MS} ms`,
          )), STORE_DIAGNOSTIC_TIMEOUT_MS)
        }),
      ])
    } catch (probe) {
      state = { unavailable: errorText(probe) }
    } finally {
      clearTimeout(probeTimer)
    }
    throw new Error(`CAPTURE HARNESS HARD-FAIL: window.__camStore absent after ${Date.now() - startedAt} ms (budget ${timeoutMs} ms): ${JSON.stringify({
      page: state, pageErrors, consoleErrors, waitError: errorText(error),
      serverOutputTail: String(serverOutput()).slice(-2_000),
    })}`, { cause: error })
  }
  return Date.now() - startedAt
}

/**
 * Run one evidence script against the production app and fail closed on any
 * page or console error. `run` receives { page, capture, loadProject }.
 */
export async function runCaptureHarness({
  port,
  outDir,
  repoRoot = process.cwd(),
  viewport = { width: 1680, height: 900 },
  deviceScaleFactor = 1,
  projectFile,
  resultName = 'capture-result.json',
  timeoutMs = 90_000,
  storeTimeoutMs = DEFAULT_STORE_STARTUP_TIMEOUT_MS,
}, run) {
  if (typeof run !== 'function') throw new TypeError('CAPTURE HARNESS HARD-FAIL: run callback is required')
  const { ownedScratchPath } = await import('../../lib/owned-scratch.mjs')
  const outputDirectory = ownedScratchPath(outDir || 'tools/capture/out', repoRoot)
  const resultPath = path.join(outputDirectory, resultName)
  mkdirSync(outputDirectory, { recursive: true })
  rmSync(resultPath, { force: true })

  return withViteCaptureServer({ port, repoRoot, timeoutMs }, async ({ baseUrl, output }) => {
    const browser = await chromium.launch({ headless: true, args: CHROMIUM_CAPTURE_ARGS, ...(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {}) })
    const context = await browser.newContext({ viewport, deviceScaleFactor })
    const page = await context.newPage()
    const pageErrors = []
    const consoleErrors = []
    const shots = {}
    page.on('pageerror', error => pageErrors.push(errorText(error)))
    page.on('console', message => {
      if (message.type() === 'error') consoleErrors.push(message.text())
    })

    const loadProject = async (file = projectFile) => {
      if (!file) throw new Error('CAPTURE HARNESS HARD-FAIL: no .camproject path supplied')
      if (await page.getByTestId('ui2-home').isVisible()) {
        // New UI creates a detached input on File > Open, so it must be
        // supplied through the chooser rather than a document selector.
        await page.getByTestId('ui2-home').click()
        const [chooser] = await Promise.all([
          page.waitForEvent('filechooser'),
          page.getByTestId('ui2-home-open').click(),
        ])
        const previousProject = await page.evaluateHandle(() => window.__camStore.getState().project)
        try {
          await chooser.setFiles(file)
          // FileReader runs before beginProjectOpen; an absent progress
          // indicator alone does not prove that the file has been loaded.
          await page.waitForFunction(previous => window.__camStore.getState().project !== previous,
            previousProject, { timeout: 300_000 })
        } finally {
          await previousProject.dispose()
        }
      } else {
        await page.setInputFiles('input[type="file"][accept=".camproject"]', file)
      }
      await page.waitForSelector('[data-testid="project-open-indicator"]', {
        state: 'detached', timeout: 300_000,
      })
      await dismissMachineModal(page)
    }
    const capture = async (name, options = {}) => {
      if (!name || path.basename(name) !== name) {
        throw new Error('CAPTURE HARNESS HARD-FAIL: capture name must be a filename')
      }
      if (options.size) await page.setViewportSize(options.size)
      const shot = await captureProvenancedScreenshot({
        page,
        target: options.target || page,
        outputPath: path.join(outputDirectory, name),
        repoRoot,
        provenance: options.provenance,
        minimumBytes: options.minimumBytes,
        sourcePaths: options.sourcePaths,
        sourceExcludePaths: options.sourceExcludePaths,
        screenshotOptions: options.screenshotOptions,
      })
      shots[name] = shot
      return shot
    }

    let value
    let failure
    try {
      await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 60_000 })
      await waitForCaptureStore(page, { timeoutMs: storeTimeoutMs, pageErrors, consoleErrors, serverOutput: output })
      await page.waitForSelector('canvas', { state: 'attached', timeout: 60_000 })
      await dismissMachineModal(page)
      await closeHomeWindow(page)
      if (projectFile) await loadProject()
      value = await run({ page, capture, loadProject, baseUrl })
      if (pageErrors.length || consoleErrors.length) {
        throw new Error(`CAPTURE HARNESS HARD-FAIL: browser errors: ${JSON.stringify({ pageErrors, consoleErrors })}`)
      }
    } catch (error) {
      failure = error
    } finally {
      if (failure && (pageErrors.length || consoleErrors.length)) {
        for (const shot of Object.values(shots)) rmSync(shot.outputPath, { force: true })
      }
      const result = { value: value ?? null, shots, pageErrors, consoleErrors }
      if (failure) result.failure = errorText(failure)
      writeFileSync(resultPath, `${JSON.stringify(result, null, 2)}\n`)
      await context.close()
      await browser.close()
    }
    if (failure) throw failure
    return { value, shots, pageErrors, consoleErrors, resultPath }
  })
}
