import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'
import { captureSourceProvenance } from './lib/provenance.mjs'
import { SOURCE_PATHS } from './ui-quality/catalog.mjs'
import { CONTROL_SCOPE } from './ui-quality/controls.mjs'
import { hash, json } from './ui-quality/report.mjs'
import { runSweep } from './ui-quality/run.mjs'

// #2460/7199553227 item 4: both nights must enter the production release path.
test('release startup imports discovery and resumes its checkpoint on a clean frozen source', async t => {
  const scratch = path.resolve('.test-scratch')
  fs.mkdirSync(scratch, { recursive: true })
  const root = fs.mkdtempSync(path.join(scratch, 'ui-quality-release-entry-'))
  const write = (relative, bytes) => {
    const file = path.join(root, relative)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, bytes)
  }
  const read = relative => JSON.parse(fs.readFileSync(path.join(root, relative), 'utf8'))
  const git = args => execFileSync('git', ['-c', 'core.autocrlf=false', ...args], { cwd: root, encoding: 'utf8', windowsHide: true }).trim()
  try {
    fs.mkdirSync(path.join(root, 'public'))
    write('src/ui2/Ui2Root.tsx', 'export const Ui2Root = () => <main />\n')
    for (const file of SOURCE_PATHS.filter(p => !['src', 'public'].includes(p))) write(file, '{}\n')
    const tooling = ['catalog', 'measure', 'report', 'run', 'edges', 'selection', 'controls', 'resume']
    const instrumentation = Object.fromEntries(tooling.map(name => {
      const relative = `tools/capture/ui-quality/${name}.mjs`
      const bytes = fs.readFileSync(new URL(`./ui-quality/${name}.mjs`, import.meta.url))
      write(relative, bytes)
      return [name, hash(bytes)]
    }))
    git(['init', '--quiet'])
    git(['add', '.'])
    git(['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false',
      'commit', '--quiet', '-m', 'Controlled release startup source'])
    const source = captureSourceProvenance({ repoRoot: root, sourcePaths: SOURCE_PATHS })
    assert.equal(source.workingTreeDirty, false)
    git(['update-ref', 'refs/remotes/origin/main', source.commit])
    const inventory = { version: 1, controlScope: CONTROL_SCOPE, discoveryComplete: true, review: 'fixture-review',
      entries: [{ id: 'startup', viewport: false, scenario: 'empty', steps: [], controls: [] }] }
    json(path.join(root, 'inventory.json'), inventory)
    fs.mkdirSync(path.join(root, 'discovery'))
    // Synthetic bytes exercise artifact retention only; this is not capture evidence.
    write('discovery/fixture.bin', 'synthetic startup artifact')
    write('discovery/facts.json', '{}\n')
    const artifact = file => ({ path: file, sha256: hash(fs.readFileSync(path.join(root, 'discovery', file))) })
    json(path.join(root, 'discovery/report.json'), {
      source, instrumentation, inventoryHash: hash(JSON.stringify({ ...inventory, review: null })),
      runId: 'startup-fixture', status: 'CAPTURED', discover: true, gaps: [], controlChecks: [],
      captures: [{ entry: 'startup', cell: 'startup-fixture', picture: artifact('fixture.bin'), computed: artifact('facts.json') }],
    })
    const out = path.join(root, 'release'), reportFile = path.join(out, 'report.json')
    const checkpointReached = new Error('test stopped after production startup checkpoint')
    const originalWrite = fs.writeFileSync
    t.mock.method(fs, 'writeFileSync', (file, ...args) => {
      originalWrite(file, ...args)
      // Stop at the real report checkpoint, before Vite or browser startup.
      if (file === reportFile) throw checkpointReached
    })
    syncBuiltinESMExports()
    for (const resume of [false, true]) {
      await assert.rejects(runSweep({ root, out, inventory: path.join(root, 'inventory.json'), mode: 'full',
        release: true, resume, discovery: resume ? undefined : path.join(root, 'discovery'),
        source: source.commit, deadline: Date.now() + 60000 }), error => error === checkpointReached)
      const report = read('release/report.json'), plan = read('release/release-plan.json')
      assert.equal(report.nights.length, resume ? 2 : 1)
      assert.equal(report.source.commit, source.commit)
      assert.equal(report.discovery.runId, 'startup-fixture')
      assert.equal(report.captures.length, 1)
      assert.equal(report.captures[0].phase, 'discovery')
      assert.equal(report.captures[0].picture.path, 'discovery/fixture.bin')
      assert.equal(hash(fs.readFileSync(path.join(out, 'discovery/fixture.bin'))), artifact('fixture.bin').sha256)
      assert.deepEqual(report.plannedCells, plan.cells)
      assert(plan.cells.length > 0)
      assert.equal(report.coverage.cells.completed, 0)
      assert.equal(report.coverage.cells.owed, plan.cells.length)
    }
  } finally {
    t.mock.restoreAll()
    syncBuiltinESMExports()
    assert(root.startsWith(scratch + path.sep))
    fs.rmSync(root, { recursive: true, force: true })
  }
})
