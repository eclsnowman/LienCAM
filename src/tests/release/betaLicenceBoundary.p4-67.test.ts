import { existsSync, readFileSync, readdirSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { execFileSync } from 'node:child_process'
import { build } from 'vite'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const root = resolve(import.meta.dirname, '../../..')
const read = (file: string) => readFileSync(join(root, file), 'utf8')
const engine = 'src/lib/cam/adaptiveClearing2d/engine'
const linking = 'src/kernel/linking/adaptive'
const sources = [engine, linking].flatMap(dir => readdirSync(join(root, dir))
  .filter(name => name.endsWith('.ts')).map(name => `${dir}/${name}`))

describe('P4-67 beta licence findings', () => {
  it('keeps all engine/linker runtime imports in the replaceable module on renderer and worker routes', async () => {
    const scratch = join(root, '.test-scratch/p4-67-import-routes')
    mkdirSync(scratch, { recursive: true })
    try {
      const runtime = sources.filter(file => ts.transpileModule(read(file), {
        compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, removeComments: true },
      }).outputText.replace(/export\s*\{\s*\};?/, '').trim())
      const imports = runtime.map((file, i) => `import * as m${i} from ${JSON.stringify('./' + relative(scratch, join(root, file)).replaceAll('\\', '/'))};`)
      const probe = imports.join('\n') + `\nself.postMessage([${runtime.map((_, i) => `Object.keys(m${i})`).join(',')}]);\n`
      writeFileSync(join(scratch, 'worker.ts'), probe)
      writeFileSync(join(scratch, 'entry.ts'), probe + "new Worker(new URL('./worker.ts', import.meta.url), {type:'module'});\n")
      await build({ configFile: join(root, 'vite.config.mts'), root, logLevel: 'silent',
        build: { outDir: join(scratch, 'dist'), rollupOptions: { input: { licenceProbe: join(scratch, 'entry.ts') } } } })
      const manifest = JSON.parse(readFileSync(join(scratch, 'dist/lgpl-modules.json'), 'utf8')) as {
        adaptiveEngine: string; chunks: Record<string, string[]>
      }
      for (const file of runtime) {
        const owners = Object.entries(manifest.chunks).filter(([, modules]) => modules.some(id => id.replaceAll('\\', '/').endsWith('/' + file))).map(([chunk]) => chunk)
        expect(owners, file).toEqual([manifest.adaptiveEngine])
      }
      const entries = Object.keys(manifest.chunks).filter(name => /(?:^|\/)(?:licenceProbe|worker)-/.test(name))
      expect(entries.length).toBeGreaterThanOrEqual(2)
      for (const name of entries) expect(readFileSync(join(scratch, 'dist', name), 'utf8'), name).toContain('adaptive2d-engine.js')
      expect(existsSync(join(scratch, 'dist/NOTICE')), 'root NOTICE must ship with the web build').toBe(true)
      expect(readFileSync(join(scratch, 'dist/NOTICE'), 'utf8')).toBe(read('NOTICE'))
      expect(read('electron-builder.yml')).toMatch(/from: NOTICE\r?\n +to: NOTICE/)
      // Execute the emitted worker facade as an ES module: ownership alone
      // would miss a barrel whose export-star declarations were discarded.
      writeFileSync(join(scratch, 'dist/package.json'), '{"type":"module"}')
      const workerFile = entries.find(name => /(?:^|\/)worker-/.test(name))!
      const names = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e',
        `globalThis.self={postMessage:values=>process.stdout.write(JSON.stringify(values))}; await import(${JSON.stringify(pathToFileURL(join(scratch, 'dist', workerFile)).href)});`,
      ], { encoding: 'utf8' })) as string[][]
      for (const [file, symbol] of [
        [`${linking}/index.ts`, 'ADAPTIVE_LINK_SETTINGS'],
        [`${engine}/wallCleanLoop.ts`, 'buildLoopback'],
        [`${engine}/loopbackFillet.ts`, 'buildAcceptedLoopback'],
      ]) expect(names[runtime.indexOf(file)], file).toContain(symbol)

    } finally { rmSync(scratch, { recursive: true, force: true }) }
  }, 120_000)

  it('classifies every engine and linking sibling and preserves upstream attribution', () => {
    for (const file of sources) {
      const source = read(file)
      expect(source, file).toMatch(/^\/\/ SPDX-License-Identifier: (LGPL-2\.1-or-later|Apache-2\.0)/m)
      expect(read(file.slice(0, file.lastIndexOf('/')) + '/README.md'), file).toContain(file.split('/').at(-1))
      if (source.includes('SPDX-License-Identifier: LGPL-')) {
        expect(source.replace(/\n\/\/\s*/g, ' '), file).toContain('Copyright (c) 2018 Kresimir Tusek')
      }
    }
    for (const notice of ['NOTICE', 'THIRD_PARTY_LICENSES.md']) expect(read(notice)).toContain(linking + '/')
  })

  it('retains the MIT attribution on every SVGnest port', () => {
    for (const name of ['ga', 'geometry', 'nfp', 'placement']) {
      const source = read(`src/lib/cam/nesting/${name}.ts`)
      expect(source).toContain('SPDX-License-Identifier: MIT')
      expect(source).toContain('Copyright (c) 2015 Jack Qiao')
    }
  })

  it('records SPDX without replacing the existing adaptation notices', () => {
    for (const file of ['src/lib/cam/engagement2d.ts', 'src/lib/sketch/printDrawing.ts', 'src/lib/sketch/tools/gearTool.ts']) {
      expect(read(file)).toContain('SPDX-License-Identifier: Apache-2.0')
      expect(read(file)).toContain('Copyright 2026 Franja (Frank) Povazanj')
    }
    for (const file of ['src/components/model3d/modelStlExport.ts', 'src/lib/agent/model/checkParameters.ts', 'src/lib/agent/model/closestCommand.ts', 'src/lib/agent/model/expect.ts', 'src/lib/import/standUpOffer.ts']) {
      expect(read(file)).toContain('SPDX-License-Identifier: MIT OR Apache-2.0')
      expect(read(file)).toContain('29acaf8642e987f02679ead4c3bde7f57e4cb514')
    }
  })

})
