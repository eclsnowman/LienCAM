#!/usr/bin/env node
// Use the same store/Open/recompute/post boundary as Post Process Export.
// Chromium supplies the real worker, binary caches and stock-bounds viewport.
import { isMain } from '../lib/is-main.mjs';
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { launchExampleBrowser } from './browser.mjs'
import { refreshCompanionReceipts, refreshPostReceipts, writeHostPins } from './receipts.mjs'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
export const DIALECTS = ['uccnc', 'grbl', 'grblhal', 'linuxcnc', 'generic']
const version = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version

export function discoverExamples(root = ROOT) {
  const examples = [], designSources = []
  for (const folder of readdirSync(path.join(root, 'examples')).filter(f => /^\d\d-/.test(f)).sort()) {
    for (const file of readdirSync(path.join(root, 'examples', folder)).filter(f => f.endsWith('.camproject')).sort()) {
      const source = `examples/${folder}/${file}`
      const project = JSON.parse(readFileSync(path.join(root, source), 'utf8'))
      // Auxiliary modeling sources are not machining examples: there is nothing
      // for Export to emit. List them explicitly instead of fabricating motion.
      if (!project.setups.some(s => s.operations.some(o => o.enabled))) {
        designSources.push({ source, name: project.name })
        continue
      }
      assert.match(project.name, new RegExp(`^${folder.slice(0, 2)} .+`), `${source}: expected NN Title`)
      const stem = project.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-$/, '')
      examples.push({ folder, source, name: project.name, stem })
    }
  }
  assert.ok(examples.length, 'No machining examples found')
  assert.equal(new Set(examples.map(e => e.stem)).size, examples.length, 'Duplicate posted filenames')
  return { examples, designSources }
}

// Same WASM-only cross-drive rewrite as vite.config.mts; the isolated preview
// deliberately omits the desktop config and its controller broker.
export function crossDriveWasmUrl(url, root, installed) {
  if (root.slice(0, 2).toLowerCase() === installed.slice(0, 2).toLowerCase()) return url
  const prefix = ('/@fs/' + installed.replaceAll('\\', '/') + '/').toLowerCase()
  const pathname = url.split('?', 1)[0]
  return pathname.toLowerCase().startsWith(prefix) && pathname.toLowerCase().endsWith('.wasm')
    ? '/node_modules/' + url.slice(prefix.length) : url
}

// Refresh controller words from the production post while retaining the shipped
// motion. Saved paths and arc fitting can differ from the original export host.
// Refuse a changed tool sequence rather than splice words into a different job.
export function refreshToolLengths(previous, generated) {
  const load = /^T\d+(?: M6)?$/
  const code = line => line.replace(/\([^)]*\)/g, '').split(';')[0].trim()
  const fresh = generated.split(/\r?\n/).map(code)
  const selections = fresh.flatMap((line, i) => load.test(line)
    ? [{ line, length: /^G43 H\d+$/.test(fresh[i + 1]) ? fresh[i + 1] : undefined }] : [])
  const eol = previous.includes('\r\n') ? '\r\n' : '\n'
  const lines = previous.split(/\r?\n/)
  const oldSelections = lines.map(code).filter(line => load.test(line))
  assert.deepEqual(oldSelections, selections.map(s => s.line), 'Tool-length refresh requires the same tool sequence')
  let index = 0
  const output = []
  for (let i = 0; i < lines.length; i++) {
    output.push(lines[i])
    if (!load.test(code(lines[i]))) continue
    const selection = selections[index++]
    if (/^G43 H\d+$/.test(code(lines[i + 1] ?? ''))) i++
    if (selection.length) output.push(selection.length)
  }
  return output.join(eol)
}

export async function postAll({ check = false, overrides = {}, only, companionsOnly = false, toolLengthOnly = false } = {}) {
  const discovery = discoverExamples()
  // A private ephemeral Vite host avoids the desktop config's controller broker.
  // It serves this worktree's actual source; no dist or copied post engine.
  const cacheDir = path.join(tmpdir(), `liencam-examples-vite-${process.pid}`)
  const server = await createServer({ root: ROOT, configFile: false, cacheDir,
    plugins: [{ name: 'liencam-examples-cross-drive-wasm', configureServer(server) {
      const installed = realpathSync(path.join(ROOT, 'node_modules'))
      server.middlewares.use((req, _res, next) => {
        req.url = crossDriveWasmUrl(req.url ?? '', ROOT, installed)
        next()
      })
    } }],
    // A one-shot post needs no file watcher; watching the checkout root also walks
    // every lane worktree under archive/ and ran Node out of heap (10-22).
    server: { host: '127.0.0.1', port: 0, watch: null,
      fs: { allow: [ROOT, realpathSync(path.join(ROOT, 'node_modules'))] } },
    define: { __APP_GIT_COMMIT__: JSON.stringify('examples'),
      __APP_GIT_BRANCH__: JSON.stringify('examples'), __APP_BUILD_DATE__: JSON.stringify('examples') },
    optimizeDeps: { entries: ['index.html'] },
  })
  let browser
  const files = [], differences = []
  try {
    await server.listen()
    const address = server.httpServer.address()
    browser = await launchExampleBrowser()
    for (const example of discovery.examples.filter(e => !only || only.includes(e.folder))) {
      if (companionsOnly && !['01-fixture-plate', '03-soft-jaws'].includes(example.folder)) continue
      console.log(`Posting ${example.name}`)
      const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } })
      try {
        const page = await context.newPage()
        // The first navigation waits for Vite's cold dependency scan (fresh cacheDir per run).
        await page.goto(`http://127.0.0.1:${address.port}/`, { waitUntil: 'domcontentloaded', timeout: 300_000 })
        await page.getByTestId('ui2-new-project').waitFor({ timeout: 120_000 })
        const json = readFileSync(overrides[example.folder] ?? path.join(ROOT, example.source), 'utf8')
        const posted = await page.evaluate(async ({ json, dialects, version, title, folder, companionsOnly }) => {
          const { useCamStore } = await import('/src/store/index.ts')
          const post = await import('/src/lib/post/index.ts')
          await useCamStore.getState().loadProjectFromFile(json)
          if (useCamStore.getState().project.id !== JSON.parse(json).id) throw new Error('File Open did not load the example')
          await useCamStore.getState().verifyModelReferences()
          // Release kits must exercise today's generators even when a saved
          // operation still has a current input fingerprint and cached moves.
          if (!companionsOnly) await useCamStore.getState().computeAllToolpaths()
          for (const setup of useCamStore.getState().project.setups) {
            for (const op of setup.operations.filter(op => op.enabled)) {
              if (op.status !== 'ready') throw new Error(`${title}: ${op.name}: ${op.status}: ${op.errorMessage ?? ''}`)
            }
          }
          const restores = []
          try {
            for (const setup of useCamStore.getState().project.setups) {
              const staged = await useCamStore.getState().stageOperationsForEmission(setup.id, undefined)
              restores.push(staged.restore)
            }
            const state = useCamStore.getState()
            const project = { ...state.project, toolLibrary: state.toolLibrary }
            const configs = { uccnc: post.UCCNC_CONFIG, grbl: post.GRBL_CONFIG,
              grblhal: post.GRBLHAL_CONFIG, linuxcnc: post.LINUXCNC_CONFIG, generic: post.GENERIC_CONFIG }
            if (companionsOnly) {
              const jobs = folder === '01-fixture-plate'
                ? ['linuxcnc', 'uccnc', 'grbl', 'grblhal', 'generic'].map(id => ({ id, name: id === 'linuxcnc' ? 'fixture-plate' : id, setups: project.setups }))
                : [{ id: 'uccnc', name: 'soft-jaws', setups: project.setups },
                  ...project.setups.map((s, i) => ({ id: 'uccnc', name: `jaw-${i + 1}`, setups: [s] }))]
              return jobs.map(job => {
                const result = post.postProject(project, job.setups, configs[job.id], {
                  mode: 'combined', pauseBetweenSetups: true, baseName: job.name, ext: 'nc',
                  modelRefsVerifiedSinceLoad: state.modelRefsVerifiedSinceLoad,
                })
                if (!result.ok) throw new Error(`${job.name}: ${JSON.stringify(result.diagnostics)}`)
                return { relativePath: `examples/${folder}/${job.name}.nc`, gcode: result.combined.gcode,
                  operations: job.setups.reduce((n, s) => n + s.operations.filter(o => o.enabled).length, 0) }
              })
            }
            return dialects.map(id => {
              const original = configs[id]
              const header = `LienCAM ${version} - ${title} - ${id}`
              const comment = original.capabilities.comment === 'semicolon' ? `; ${header}` : `(${header})`
              const config = { ...original, framing: { ...original.framing,
                programStart: [comment, ...original.framing.programStart] } }
              const result = post.postProject(project, project.setups, config, {
                mode: 'combined', pauseBetweenSetups: true, baseName: title, ext: 'nc',
                modelRefsVerifiedSinceLoad: state.modelRefsVerifiedSinceLoad,
              })
              if (!result.ok) throw new Error(`${title}-${id}.nc: ${JSON.stringify(result.diagnostics)}`)
              const expected = project.setups.flatMap(s => s.operations.filter(o => o.enabled).map(o => o.id))
              const emitted = [...new Set(result.combined.operationSpans.map(s => s.opId))]
              if (JSON.stringify(emitted) !== JSON.stringify(expected)) throw new Error(`${title}-${id}.nc: omitted operations`)
              if (!result.combined.gcode.trim()) throw new Error(`${title}-${id}.nc: empty output`)
              return { dialect: id, gcode: result.combined.gcode, operations: expected.length }
            })
          } finally { restores.reverse().forEach(restore => restore()) }
        }, { json, dialects: DIALECTS, version, title: example.name, folder: example.folder, companionsOnly })
        for (const output of posted) {
          const filename = output.relativePath ?? `${example.stem}-${output.dialect}.nc`
          const file = output.relativePath ? path.join(ROOT, output.relativePath) : path.join(ROOT, 'examples/gcode', filename)
          const bytes = Buffer.from(toolLengthOnly
            ? refreshToolLengths(readFileSync(file, 'utf8'), output.gcode) : output.gcode, 'utf8')
          if (check) {
            if (!existsSync(file) || !readFileSync(file).equals(bytes)) differences.push(filename)
          } else {
            mkdirSync(path.dirname(file), { recursive: true })
            writeFileSync(file, bytes)
          }
          files.push({ filename, operations: output.operations, bytes: bytes.length,
            sha256: createHash('sha256').update(bytes).digest('hex') })
        }
      } finally { await context.close() }
    }
    const expected = files.map(f => f.filename).sort()
    const actual = readdirSync(path.join(ROOT, 'examples/gcode')).filter(f => f.endsWith('.nc')).sort()
    if (!only && !companionsOnly && JSON.stringify(actual) !== JSON.stringify(expected)) differences.push('examples/gcode/: unexpected or missing files')
    return { ...discovery, version, files, differences }
  } finally {
    await browser?.close(); await server.close()
    // The per-run Vite cache is scratch: 147 were left in the Spark's /tmp on 10-23.
    rmSync(cacheDir, { recursive: true, force: true })
  }
}

if (isMain(import.meta.url)) {
  const result = await postAll({ check: process.argv.includes('--check'),
    toolLengthOnly: process.argv.includes('--tool-length-only'),
    companionsOnly: process.argv.includes('--companions-only'),
    overrides: JSON.parse(process.env.LIENCAM_EXAMPLE_OVERRIDES || '{}'),
    only: process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1].split(',') : undefined })
  console.log(`WO2383_RESULT=${JSON.stringify(result)}`)
  // A writing run re-pins its own receipts (posts, this host's pins, project-file pins; or the companions).
  // --write-host-pins writes only hosts.<arch> of the post pins (an arm64 host adds its own row this way).
  if (!process.argv.includes('--check') && !process.argv.includes('--no-receipts')) {
    const at = process.argv.indexOf('--cause')
    const commit = execFileSync('git', ['rev-parse', '--short=10', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim()
    const cause = at > 0 ? process.argv[at + 1] : `Example regen on ${commit}`
    const full = !process.argv.includes('--only')
    const refreshed = process.argv.includes('--write-host-pins') ? [writeHostPins(result, { full })]
      : process.argv.includes('--companions-only') ? refreshCompanionReceipts(result, { cause, full })
      : refreshPostReceipts(result, { cause, full, writeRecomputePins: !process.argv.includes('--tool-length-only') })
    console.log(`Receipts refreshed: ${refreshed.join(', ')}`)
  }
  if (result.differences.length) {
    console.error(`Posted examples differ: ${result.differences.join(', ')}`)
    process.exitCode = 1
  }
}
