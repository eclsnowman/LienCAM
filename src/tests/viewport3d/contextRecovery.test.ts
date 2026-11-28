import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createWriteStream, mkdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, it } from 'vitest'

it('restores the application views after forced WebGL loss with the session intact', async () => {
  const out = path.resolve('.test-scratch/p11-4/regression')
  mkdirSync(out, { recursive: true })
  const logPath = path.join(out, 'browser.log')
  const log = createWriteStream(logPath)
  const child = spawn(process.execPath, ['src/tests/viewport3d/contextRecovery.browser.mjs'], {
    cwd: process.cwd(), env: { ...process.env, P11_4_OUT: out }, stdio: ['ignore', 'pipe', 'pipe'],
  })
  child.stdout.pipe(log, { end: false })
  child.stderr.pipe(log, { end: false })
  const deadline = setTimeout(() => child.kill('SIGTERM'), 240_000)
  try {
    const [code] = await once(child, 'close')
    await new Promise<void>(resolve => log.end(resolve))
    expect(code, readFileSync(logPath, 'utf8').slice(-5000)).toBe(0)
  } finally {
    clearTimeout(deadline)
    child.kill('SIGTERM')
    log.end()
  }
}, 250_000)
