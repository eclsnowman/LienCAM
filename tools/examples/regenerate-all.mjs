// Refresh shipped recipes through the production Open/Generate/Save boundary.
import { mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { createServer } from 'vite'
import { launchExampleBrowser } from './browser.mjs'
import { rankedFileVerdict, rankedVerdictFails } from './ranked-verdict.mjs'
import { spawnSync } from 'node:child_process'
import { crossDriveWasmUrl } from './post-all.mjs'
import { HELP_SAMPLE_PROJECT } from '../lib/samples.mjs' // the allow list main's regeneration is checked against

const root = process.cwd()
const out = path.resolve(process.env.EXAMPLE_REGEN_OUT ?? '.planning/examples-regen')
mkdirSync(out, { recursive: true })
const walk = dir => readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory()
  ? walk(path.join(dir, e.name)) : e.name.endsWith('.camproject') ? [path.join(dir, e.name)] : [])
const allFiles = [...walk('examples'), ...walk('public/help').filter(f => HELP_SAMPLE_PROJECT.test(f.replaceAll('\\', '/'))),
  'Example Projects/Full Suite.camproject', 'Example Projects/Feature Tour v0.31 (2026-07-25).camproject']
const measuring = process.argv.includes('--quality')
const part = process.argv.indexOf('--part')
// Setup walkthroughs are preview lessons, outside the cutting-quality corpus.
// An explicitly requested part still reports its actual scoring limitation below.
const files = part < 0
  ? allFiles.filter(file => !measuring || !file.replaceAll('\\', '/').includes('/setup-wcs/'))
  : allFiles.filter(file => file.replaceAll('\\', '/') === process.argv[part + 1])
if (!files.length) throw new Error('No matching shipped project for --part')
const installed = realpathSync('node_modules')
const server = await createServer({ root, configFile: false, cacheDir: path.join(out, 'vite'),
  plugins: [{ name: 'example-wasm', configureServer(s) { s.middlewares.use((req, _res, next) => {
    req.url = crossDriveWasmUrl(req.url ?? '', root, installed); next()
  }) } }], server: { host: '127.0.0.1', port: 0, watch: null, fs: { allow: [root, installed] } },
  define: { __APP_GIT_COMMIT__: JSON.stringify('examples'), __APP_GIT_BRANCH__: JSON.stringify('examples'), __APP_BUILD_DATE__: JSON.stringify('examples') },
  optimizeDeps: { entries: ['index.html'] },
})
const rows = []
let browser
try {
  await server.listen()
  browser = await launchExampleBrowser()
  for (const file of files) {
    const json = readFileSync(file, 'utf8'), original = JSON.parse(json)
    const ops = original.setups.flatMap(s => s.operations)
    const row = { file: file.replaceAll('\\', '/'), operations: ops.length,
      movesBefore: ops.reduce((n, o) => n + (o.toolpathMoves?.length ?? 0), 0), status: 'pending' }
    rows.push(row)
    if (measuring && !ops.length) { row.status = 'model-only'; continue }
    console.log(`${measuring ? 'Measuring' : 'Generating'} ${row.file} (${row.operations} operations)`)
    const backup = path.join(out, 'before', file)
    if (!measuring) { mkdirSync(path.dirname(backup), { recursive: true }); writeFileSync(backup, json) }
    const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } })
    try {
      const page = await context.newPage()
      await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/`, { waitUntil: 'domcontentloaded', timeout: 300_000 })
      await page.getByTestId('ui2-new-project').waitFor({ timeout: 120_000 })
      if (measuring) {
        const before = readFileSync(backup, 'utf8')
        const scores = await page.evaluate(async ({ before, after, fixture }) => {
          const { useCamStore, partBasePlacement, setupDisplayPartTurn } = await import('/src/store/index.ts')
          const { setupQualityPart } = await import('/src/lib/analysis/toolpathQualityTarget.ts')
          const { captureToolpathQuality } = await import('/src/lib/analysis/toolpathQualityCapture.ts')
          const { setupNeedsMachiningFrame } = await import('/src/lib/cam/setupMachiningFrame.ts')
          const { setupStock, stockBox } = await import('/src/lib/workholding/stockSeat.ts')
          const { createLienCncMachine } = await import('/src/lib/machine/liencncSeed.ts')
          const { transformLoopPoints } = await import('/src/store/dispatchGeo.ts')
          const { prepareExampleProject } = await import('/src/components/modals/DemoExamplePickerModal.tsx')
          await useCamStore.getState().loadProjectFromFile(prepareExampleProject(after, JSON.parse(after).name))
          const state = useCamStore.getState()
          const stale = state.project.setups.flatMap(s => s.operations).filter(o => o.status !== 'ready')
          if (stale.length) throw new Error(`Examples menu open left non-current operations: ${stale.map(o => o.name + ':' + o.status).join(', ')}`)
          // Match toolpath-quality's reference machine for the score only.
          // Neither the saved recipe nor Generate's machine is replaced.
          const machine = createLienCncMachine()
          const pairs = [JSON.parse(before), JSON.parse(after)]
          const results = [[], []]
          for (const [side, project] of pairs.entries()) for (const setup of project.setups) {
            const stock = setupStock(state.project, setup.id)
            const meshGeos = state.project.geometry.filter(g => g.stockId === setup.wcs.stockId)
            const parts = []
            const arrays = meshGeos.map(g => {
              const local = window.__cncViewport.collectLocalPositions(g.id)
              if (!local?.length) return null
              const placement = partBasePlacement(state.project, g)
              if (!placement) throw new Error('No production part placement for ' + g.id)
              const turn = setupDisplayPartTurn(state.project, setup, g)
              parts.push({ geometryId: g.id, turn })
              return setupQualityPart(local, placement, turn)
            }).filter(a => a?.length)
            const positions = Float32Array.from(arrays.flatMap(a => Array.from(a)))
            const prior = []
            for (const operation of setup.operations) {
              const entry = { fixture, type: `${setup.id}/${operation.id}`, status: 'unmeasured' }
              results[side].push(entry)
              try {
                if (setupNeedsMachiningFrame(setup.wcs)) throw new Error('Quality scoring cannot follow a tilted setup Z yet; preview moves are retained.')
                if (!stock) throw new Error('No setup-bound stock')
                const { min, max } = stockBox(stock)
                const tool = state.toolLibrary.find(t => t.id === operation.toolId)
                const geometry = state.project.geometry.find(g => g.id === operation.params.geometryId)
                entry.score = await captureToolpathQuality({ operation, tool, machine,
                  stockBounds: { minX: min.x, minY: min.y, minZ: min.z, maxX: max.x, maxY: max.y, maxZ: max.z },
                  positions, fixture, family: operation.type, cellMm: .25, retainPerMove: false,
                  targetSetup: { id: setup.id, parts },
                  // A 2D-only setup has no viewport mesh: score it on its authored profiles,
                  // as toolpath-spec-table does, instead of refusing the measurement.
                  authoredProfile: !positions.length && (!geometry || !['mesh', 'brep', 'model'].includes(geometry.type)),
                  // An all-parts ('__all__') 2D op selects loops across every geometry, each in its own placement.
                  targetLoops: (operation.params.geometryId === '__all__' ? state.project.geometry : geometry ? [geometry] : [])
                    .flatMap(g => (g.loops ?? []).filter(l => operation.params.loopIds?.includes(l.id))
                      .map(l => ({ ...l, points: transformLoopPoints(l.points, g) }))), prior })
                entry.status = 'measured'
              } catch (error) { entry.error = error.message }
              prior.push({ moves: operation.toolpathMoves ?? [], tool: state.toolLibrary.find(t => t.id === operation.toolId) })
            }
          }
          return results
        }, { before, after: json, fixture: row.file })
        // Moves identity (Owner 11-12: same count and types, every coordinate within 0.01 mm), so an
        // operation the scorer cannot measure still says whether its motion changed.
        const movesOf = text => new Map(JSON.parse(text).setups.flatMap(s => s.operations.map(o => [`${s.id}/${o.id}`, o.toolpathMoves ?? []])))
        const [beforeMoves, afterMoves] = [movesOf(before), movesOf(json)]
        const sameMoves = (a, b) => !!a && !!b && a.length === b.length && a.every((m, i) => m.type === b[i].type &&
          ['x', 'y', 'z'].every(k => Math.abs((m[k] ?? 0) - (b[i][k] ?? 0)) <= 0.01))
        for (const entry of scores[1]) entry.movesVsBefore = sameMoves(beforeMoves.get(entry.type), afterMoves.get(entry.type)) ? 'identical' : 'changed'
        const dir = path.join(out, 'quality', String(allFiles.indexOf(file) + 1))
        mkdirSync(dir, { recursive: true })
        for (const [index, name] of ['before', 'after'].entries()) writeFileSync(path.join(dir, name + '.json'), JSON.stringify({ results: scores[index] }, null, 2))
        const comparison = spawnSync(process.execPath, ['tools/bench/toolpath-quality.mjs', '--compare', path.join(dir, 'before.json'), path.join(dir, 'after.json'), '--out', path.join(dir, 'compare.json')], { encoding: 'utf8' })
        row.comparisonExit = comparison.status
        row.comparison = JSON.parse(readFileSync(path.join(dir, 'compare.json'), 'utf8'))
        row.measurementErrors = scores.flatMap((side, index) => side.filter(e => e.error).map(e => ({ side: index ? 'after' : 'before', operation: e.type, error: e.error })))
        row.status = row.measurementErrors.length ? 'unmeasured' : 'measured'
        // The file is judged by the spec's ranked order (Q1), not by its single worst row.
        const ranked = rankedFileVerdict(row.comparison)
        row.verdict = ranked.verdict
        row.ranked = ranked.operations.map(o => ({ operation: o.operation, cli: o.verdict, ranked: o.rankedVerdict,
          decidingRank: o.decidingRank, better: o.better, worse: o.worse, ...(o.note ? { note: o.note } : {}), ...(o.error ? { error: o.error } : {}) }))
        console.log(`${row.file}: ${row.status}, ${row.verdict} (CLI ${row.comparison.verdict})`)
        for (const o of row.ranked) if (o.ranked !== 'EQUAL-OR-BETTER' || o.note)
          console.log(`  ${o.operation.split(':').pop()}: ${o.ranked}${o.decidingRank ? ` (rank ${o.decidingRank})` : ''}${o.worse?.length ? `; look into ${o.worse.join(', ')}` : ''}${o.note ? `; ${o.note}` : ''}${o.error ? `; ${o.error}` : ''}`)
        continue
      }
      const result = await page.evaluate(async json => {
        const { useCamStore } = await import('/src/store/index.ts')
        await useCamStore.getState().loadProjectFromFile(json)
        if (useCamStore.getState().project.id !== JSON.parse(json).id) throw new Error('Open did not load project')
        await useCamStore.getState().verifyModelReferences()
        await useCamStore.getState().computeAllToolpaths()
        const operations = useCamStore.getState().project.setups.flatMap(s => s.operations)
        const summary = operations.map(o => ({ name: o.name, type: o.type, enabled: o.enabled,
          status: o.status, moves: o.toolpathMoves?.length ?? 0, error: o.errorMessage ?? null }))
        if (summary.some(o => o.enabled && o.status !== 'ready')) return { operations: summary }
        let saved
        window.liencamHost = { saveFile: async (_name, text) => { saved = text; return 'regenerated.camproject' } }
        if (await useCamStore.getState().saveProjectToFile() !== 'saved' || typeof saved !== 'string') throw new Error('Save failed')
        // Keep the shipped preview; this task refreshes motion, not pictures.
        const snapshot = JSON.parse(saved), source = JSON.parse(json)
        if (source.thumbnail === undefined) delete snapshot.thumbnail
        else snapshot.thumbnail = source.thumbnail
        saved = JSON.stringify(snapshot, null, 2)
        await useCamStore.getState().loadProjectFromFile(saved)
        const reopened = useCamStore.getState().project.setups.flatMap(s => s.operations).map(o => ({ name: o.name, enabled: o.enabled, status: o.status }))
        return { operations: summary, reopened, saved }
      }, json)
      row.generated = result.operations
      row.movesAfter = result.operations.reduce((n, o) => n + o.moves, 0)
      row.reopened = result.reopened
      if (!result.saved || result.reopened.some(o => o.enabled && o.status !== 'ready')) {
        row.status = 'failed'
        throw new Error(JSON.stringify(row))
      }
      if (ops.length) writeFileSync(file, result.saved)
      row.status = ops.length ? 'regenerated' : 'model-only-opened'
      console.log(`Saved/reopened: ${row.movesBefore} -> ${row.movesAfter} moves`)
    } catch (error) { row.status = 'failed'; row.error = error.message; throw error }
    finally {
      writeFileSync(path.join(out, measuring ? 'quality.json' : 'generation.json'), JSON.stringify(rows, null, 2) + '\n')
      await context.close()
    }
  }
  // An unmeasured part passes only when every unmeasured operation's moves are identical.
  if (measuring && rows.some(r => r.status !== 'model-only' && rankedVerdictFails(r.verdict ?? 'WORSE'))) process.exitCode = 1
} finally { await browser?.close(); await server.close() }
