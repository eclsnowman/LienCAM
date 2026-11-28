// P11-17: the New UI sweep found About -> Licences covered by the dev server's error
// overlay: it fetched /LICENSE, which the dev server parsed as a JS module. The legal
// files must reach the page as text in dev, exactly as the build serves them from dist/.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import type { Plugin } from 'vite'

import viteConfig from '../../../vite.config.mts'

it('the dev server answers the Licences page fetch of /LICENSE with the licence text', () => {
  const root = dirname(fileURLToPath(new URL('../../../vite.config.mts', import.meta.url)))
  const plugin = (('plugins' in viteConfig ? viteConfig.plugins : undefined) ?? []).flat()
    .find(p => (p as Plugin)?.name === 'liencam-release-legal-files') as Plugin
  type Handler = (req: { url: string, method: string }, res: unknown, next: () => void) => void
  let handler: Handler | undefined
  const hook = plugin.configureServer
  const configure = typeof hook === 'function' ? hook : hook?.handler
  configure?.call({} as never, { middlewares: { use: (h: Handler) => { handler = h } } } as never)
  expect(handler).toBeTypeOf('function')

  const headers: Record<string, string> = {}
  let body: Buffer | undefined
  let passed = false
  handler!({ url: '/LICENSE', method: 'GET' }, { setHeader: (k: string, v: string) => { headers[k] = v }, end: (b: Buffer) => { body = b } }, () => { passed = true })
  expect(passed).toBe(false)
  expect(headers['Content-Type']).toMatch(/^text\/plain/)
  expect(body?.toString('utf8')).toBe(readFileSync(join(root, 'LICENSE'), 'utf8'))

  handler!({ url: '/src/main.tsx', method: 'GET' }, {}, () => { passed = true })
  expect(passed).toBe(true)
})
