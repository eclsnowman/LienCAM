import { fixturePath } from '../../../tools/lib/evidence-paths.mjs'
// @vitest-environment node
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Project } from '../../types'
// Production browser driver also used to build the shipped examples.
// @ts-expect-error - the shared capture driver is plain JavaScript (.mjs)
import { withExampleDriver } from '../../../tools/examples/lib/drive.mjs'

const folder = path.resolve('examples/08-gear-pair')
const evidence = path.resolve('src/tests/fixtures/WO-2549')
const file = process.env.LIENCAM_WO2549_PROJECT ?? path.join(folder, 'gear-pair.camproject')
const project = JSON.parse(readFileSync(fixturePath(file), 'utf8')) as Project

function checkOutlines(p: Project) {
  expect(p.setups).toHaveLength(2)
  const stock = p.sceneStock!.fixedStocks[0]
  expect(stock).toMatchObject({ width: 200, height: 120, depth: 6 })
  for (const setup of p.setups) {
    expect(setup.holdingMethod).toBe('tape_glue')
    const outline = setup.operations.find(op => op.type === 'contour_2d')!
    expect(outline.params).toMatchObject({ tabs: false })
    expect(outline.passes.stepdown).toBe(0.5)
    const bottom = stock.position.z
    const cuts = outline.toolpathMoves!.filter(m => m.role === 'cut' && Math.abs(m.z - (bottom - 0.5)) < 1e-6)
    expect(cuts.length).toBeGreaterThan(100)
    expect(Math.min(...outline.toolpathMoves!.map(m => m.z))).toBeCloseTo(bottom - 0.5, 6)
    // A lone plunge is insufficient: the final pass traverses every tooth.
    const geometry = p.geometry.find(g => g.id === (outline.params as { geometryId: string }).geometryId)!
    for (const point of geometry.loops![0].points) {
      const x = point.x + geometry.position.x
      const y = point.y + geometry.position.y
      expect(cuts.some(m => Math.hypot(m.x - x, m.y - y) < 3.01)).toBe(true)
    }
  }
}

describe('WO-2549: release both gears through their complete outlines', () => {
  it('opens the shipped project and freshly generates full breakthrough on both outlines', { timeout: 300_000 }, async () => {
    const scratch = path.resolve('.test-scratch/wo2549')
    mkdirSync(scratch, { recursive: true })
    const outDir = mkdtempSync(path.join(scratch, 'gear-'))
    await withExampleDriver({ outDir }, async (d: any) => {
      await d.step('Open shipped gear pair', async (page: any) => {
        await page.getByTestId('ui2-home').click()
        const chooser = page.waitForEvent('filechooser')
        await page.getByTestId('ui2-home-open').click()
        await (await chooser).setFiles(file)
      }, (s: any) => s.project.id === project.id)
      await d.page.getByTestId('ui2-tab-toolpath').click()
      // Generate all intentionally skips current operations. Generate each one
      // explicitly, observing its worker transition before accepting ready.
      for (const setup of project.setups) for (const op of setup.operations) {
        await d.step(`Regenerate ${setup.name} / ${op.name}`, async (page: any) => {
          await page.getByTestId(`ui2-op-${op.id}`).click()
          await page.evaluate((id: string) => {
            const row = document.querySelector(`[data-testid="ui2-op-${id}"]`)!
            row.setAttribute('data-wo2549-ran', 'false')
            const observer = new MutationObserver(() => {
              if (row.getAttribute('data-status') !== 'ok') {
                row.setAttribute('data-wo2549-ran', 'true')
                observer.disconnect()
              }
            })
            observer.observe(row, { attributes: true, attributeFilter: ['data-status'] })
          }, op.id)
          await page.getByTestId('ui2-ribbon-generate').click()
          await page.locator(`[data-testid="ui2-op-${op.id}"][data-wo2549-ran="true"][data-status="ok"]`).waitFor({ timeout: 120_000 })
        }, (s: any) => {
          const generated = s.project.setups.find((item: any) => item.id === setup.id).operations.find((item: any) => item.id === op.id)
          if (generated.status === 'error') throw new Error(generated.errorMessage)
          return generated.status === 'ready'
        }, { timeoutMs: 120_000 })
      }
      // OPFS autosave omits runtime moves; Save packages the real generated
      // paths. Read that download rather than treating an autosave as motion.
      const generatedFile = d.output('generated.camproject')
      const download = d.page.waitForEvent('download', { timeout: 120_000 })
      await d.page.getByTestId('ui2-save').click()
      await (await download).saveAs(generatedFile)
      const generated = JSON.parse(readFileSync(fixturePath(generatedFile), 'utf8'))
      const operations = (generated as Project).setups.flatMap(setup => setup.operations)
      expect(operations).toHaveLength(6)
      for (const op of operations) {
        expect(op.status, op.name).toBe('ready')
        expect(op.errorMessage, op.name).toBeFalsy()
      }
      checkOutlines(generated)
      const depths = (p: Project) => p.setups.map(setup => {
        const outline = setup.operations.find(op => op.type === 'contour_2d')!
        const bottom = p.sceneStock!.fixedStocks[0].position.z
        const cuts = outline.toolpathMoves!.filter(m => m.role === 'cut' && Math.abs(m.z - (bottom - 0.5)) < 1e-6)
        return { setup: setup.name, moves: outline.toolpathMoves!.length, finalDepthCuts: cuts.length,
          bottom, minZ: Math.min(...outline.toolpathMoves!.map(m => m.z)) }
      })
      writeFileSync(d.output('breakthrough.json'), JSON.stringify({ before: depths(project), after: depths(generated) }, null, 2) + '\n')
    })
  })

  it('ships the same generated depths and documents glue retention without tooth-flank tabs', () => {
    checkOutlines(project)
    for (const setup of project.setups) {
      expect(setup.notes).toContain('0.5 mm below the stock bottom')
      expect(setup.notes).toContain('sacrificial spoilboard')
      expect(setup.notes).toContain('Both gears stay glued in place')
    }
    for (const dialect of ['generic', 'grbl', 'grblhal', 'linuxcnc', 'uccnc']) {
      const nc = readFileSync(fixturePath(path.resolve(`examples/gcode/08-gear-pair-${dialect}.nc`)), 'utf8')
      for (const section of nc.split(/\bG55\b/)) expect(section).toContain('Z-6.5')
    }
    expect(readFileSync(fixturePath(path.join(folder, 'gear-pair.setup.txt')), 'utf8')).toContain('0.5 mm below the stock bottom')
    const pdf = readFileSync(fixturePath(path.join(folder, 'gear-pair.setup.pdf')), 'utf8')
    expect(pdf.startsWith('%PDF-')).toBe(true)
    const logical = Array.from(pdf.matchAll(/\/ActualText <feff([0-9a-f]*)>/g), m =>
      Array.from(m[1].matchAll(/.{4}/g), c => String.fromCharCode(parseInt(c[0], 16))).join('')).join('\n')
    expect(logical).toContain('0.5 mm below the stock bottom')
  })

  it('reads a fully open perimeter and retained interiors in both production simulation end states', () => {
    const simulations = JSON.parse(readFileSync(fixturePath(path.join(evidence, 'simulation.json')), 'utf8'))
    expect(simulations).toHaveLength(2)
    for (const sim of simulations) {
      expect(sim.gaps.length).toBeGreaterThan(100)
      expect(sim.gaps.every((sample: { topZ: number }) => sample.topZ <= sim.bottom + 0.001)).toBe(true)
      expect(sim.retained.topZ).toBeGreaterThan(sim.bottom + 5.9)
      expect(sim.removedVolumeMm3).toBeGreaterThan(0)
    }
    for (const name of ['simulation-end-setup-1.png', 'simulation-end-setup-2.png', 'reopened.png']) {
      const png = readFileSync(fixturePath(path.join(evidence, name)))
      expect(png.readUInt32BE(16)).toBe(1920)
      expect(png.readUInt32BE(20)).toBe(1080)
      expect(png.length).toBeGreaterThan(50_000)
    }
  })
})
