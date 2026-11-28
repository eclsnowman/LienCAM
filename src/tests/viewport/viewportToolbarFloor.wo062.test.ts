// WO-062: real-layout regression for the supported 960px viewport floor.
// jsdom cannot prove bounding boxes or collision freedom, so this test drives
// the real app in Chromium and exercises no-selection -> selection -> deselect.

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import http from 'node:http'
import { chromium, type Browser, type Page } from 'playwright'

const PORT = 4364
const BASE = `http://localhost:${PORT}/`
// Owner 2026-10-28 F6 / WO-3463: measure the visible New UI toolbar.
// Camera/Show controls replace Classic visibility buttons. The centre/bottom dock
// stays fixed as selection adds six part tools; wrapping in the clear lane is allowed.
const NEW_UI_BASE = BASE
const WIDTH = 960
const HEIGHT = 900
const WIDE_MACHINE_NAME = 'Haas VF-2SS with TRT160 trunnion'

interface ToolbarMeasurement {
  left: number
  top: number
  bottom: number
  center: number
  right: number
  machineLeft: number
  machineWidth: number
  machineName: string
  overlapArea: number
  presetControls: string[]
  visibilityControls: number
  manipulationControls: number
}

function waitForServer(url: string, timeoutMs = 90_000): Promise<void> {
  const started = Date.now()
  return new Promise((resolve, reject) => {
    const poll = () => {
      http.get(url, (response) => {
        response.resume()
        resolve()
      }).on('error', () => {
        if (Date.now() - started >= timeoutMs) reject(new Error(`Vite did not start at ${url}`))
        else setTimeout(poll, 250)
      })
    }
    poll()
  })
}

function stopProcessTree(child: ChildProcess | undefined): void {
  if (!child?.pid) return
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
  } else {
    child.kill('SIGTERM')
  }
}

async function dismissMachineChoice(page: Page): Promise<void> {
  const backdrop = page.locator('.modal-backdrop').first()
  try {
    await backdrop.waitFor({ state: 'visible', timeout: 4_000 })
  } catch {
    return
  }
  await page.getByRole('button', { name: /use this machine/i }).first().click()
  await backdrop.waitFor({ state: 'detached', timeout: 5_000 })
}

async function setSelected(page: Page, selectedGeometryId: string | null): Promise<void> {
  await page.evaluate((id) => {
    const store = Reflect.get(window, '__camStore')
    if (!store?.setState) throw new Error('live CAM store hook missing')
    store.setState((state: { viewer: Record<string, unknown> }) => ({
      viewer: { ...state.viewer, selectedGeometryId: id },
    }))
  }, selectedGeometryId)
  if (selectedGeometryId) {
    await page.waitForSelector('[data-testid="ui2-vtool-part-move"]')
  } else {
    await page.waitForSelector('[data-testid="viewport-manipulation-tools"]', { state: 'detached' })
  }
}

async function setMachineName(page: Page, name: string): Promise<void> {
  await page.evaluate((machineName) => {
    const store = Reflect.get(window, '__camStore')
    if (!store?.setState) throw new Error('live CAM store hook missing')
    store.setState((state: { project: { machine: Record<string, unknown> } }) => ({
      project: {
        ...state.project,
        machine: { ...state.project.machine, name: machineName },
      },
    }))
  }, name)
  await page.waitForFunction(
    (machineName) => document.querySelector('.machine-name')?.textContent === machineName,
    name,
  )
}

async function measure(page: Page): Promise<ToolbarMeasurement> {
  return page.evaluate(() => {
    const toolbar = document.querySelector<HTMLElement>('[data-testid="ui2-viewtoolbar"]')
    const machine = document.querySelector<HTMLElement>('.viewport-machine-info')
    if (!toolbar || !machine) throw new Error('WO-062 layout targets missing')
    const toolbarRect = toolbar.getBoundingClientRect()
    const machineRect = machine.getBoundingClientRect()
    const overlapX = Math.max(0, Math.min(toolbarRect.right, machineRect.right) - Math.max(toolbarRect.left, machineRect.left))
    const overlapY = Math.max(0, Math.min(toolbarRect.bottom, machineRect.bottom) - Math.max(toolbarRect.top, machineRect.top))
    const presetControls = Array.from(toolbar.querySelectorAll<HTMLElement>('[data-testid="ui2-vtool-iso"]'))
      .map(button => button.dataset.testid ?? '')
    return {
      left: toolbarRect.left,
      top: toolbarRect.top,
      bottom: toolbarRect.bottom,
      center: (toolbarRect.left + toolbarRect.right) / 2,
      right: toolbarRect.right,
      machineLeft: machineRect.left,
      machineWidth: machineRect.width,
      machineName: machine.querySelector('.machine-name')?.textContent ?? '',
      overlapArea: overlapX * overlapY,
      presetControls,
      visibilityControls: toolbar.querySelectorAll('[data-testid="ui2-vtool-fit"], [data-testid="ui2-vtool-iso"], [data-testid="ui2-vtool-toolpath"], [data-testid="ui2-vtool-look"]').length,
      manipulationControls: toolbar.querySelectorAll('[data-testid^="ui2-vtool-part-"]').length,
    }
  })
}

describe('WO-062 toolbar 960px dock', () => {
  let server: ChildProcess | undefined
  let browser: Browser | undefined
  let page: Page | undefined

  beforeAll(async () => {
    server = spawn(process.execPath, [
      'node_modules/vite/bin/vite.js',
      '--port', String(PORT),
      '--strictPort',
    ], {
      cwd: process.cwd(),
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    await waitForServer(BASE)
    browser = await chromium.launch()
    page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT } })
    await page.goto(NEW_UI_BASE, { waitUntil: 'domcontentloaded' })
    await dismissMachineChoice(page)
    const home = page.getByTestId('ui2-start-window')
    if (await home.count()) await home.getByRole('button', { name: 'Close', exact: true }).click()
    await page.waitForSelector('[data-testid="ui2-viewtoolbar"]', { timeout: 30_000 })
    await setMachineName(page, WIDE_MACHINE_NAME)
  }, 120_000)

  afterAll(async () => {
    await browser?.close()
    stopProcessTree(server)
  })

  it('keeps the machine card clear and the New UI toolbar docked through selection lifecycle', async () => {
    if (!page) throw new Error('browser page not initialized')

    const withoutSelection = await measure(page)
    await setSelected(page, 'wo062-selected-part')
    const withSelection = await measure(page)
    await setSelected(page, null)
    const afterDeselect = await measure(page)

    for (const [state, result] of Object.entries({ withoutSelection, withSelection, afterDeselect })) {
      expect(result.overlapArea, `${state}: toolbar overlaps machine card`).toBe(0)
      expect(result.left, `${state}: toolbar leaves viewport`).toBeGreaterThanOrEqual(0)
      expect(result.right, `${state}: toolbar leaves viewport`).toBeLessThanOrEqual(WIDTH)
      expect(result.machineName, `${state}: wider machine fixture was not rendered`).toBe(WIDE_MACHINE_NAME)
      expect(result.machineWidth, `${state}: wider machine fixture did not exercise the card width`).toBeGreaterThan(200)
      expect(result.presetControls, `${state}: camera preset remains`).toEqual(['ui2-vtool-iso'])
      expect(result.visibilityControls, `${state}: visibility cluster changed`).toBe(4)
    }
    expect(withSelection.manipulationControls).toBe(6)
    expect(withoutSelection.manipulationControls).toBe(0)
    expect(afterDeselect.manipulationControls).toBe(0)
    expect(withSelection.center).toBe(withoutSelection.center)
    expect(afterDeselect.center).toBe(withoutSelection.center)
    expect(withSelection.bottom).toBe(withoutSelection.bottom)
    expect(afterDeselect.bottom).toBe(withoutSelection.bottom)
  }, 60_000)
})
