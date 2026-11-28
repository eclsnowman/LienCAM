// DEV ONLY (11-14): the dev server hands the app the machine profiles placed in the
// gitignored .local/restore-machines/ folder, and the app adds any whose id its library
// lacks (src/lib/machine/restoreJobMachines.ts). apply: 'serve' keeps the route out of
// every build, so the packaged and desktop apps have no such route.
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Plugin } from 'vite'

export const RESTORE_MACHINES_ROUTE = '/__liencam/restore-machines'

/** Every *.machine.json in `dir` that parses, as JSON values. A missing folder reads as none. */
export function readRestoreMachines(dir: string): unknown[] {
  let names: string[]
  try { names = readdirSync(dir).filter(n => n.toLowerCase().endsWith('.machine.json')).sort() } catch { return [] }
  const machines: unknown[] = []
  for (const name of names) {
    try { machines.push(JSON.parse(readFileSync(join(dir, name), 'utf8'))) } catch { /* unreadable: skipped */ }
  }
  return machines
}

export function restoreMachinesSource(dir = resolve('.local/restore-machines')): Plugin {
  return {
    name: 'liencam-restore-machines-dev-source',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(RESTORE_MACHINES_ROUTE, (req, res) => {
        if (req.method !== 'GET') { res.statusCode = 405; res.end(); return }
        res.setHeader('Content-Type', 'application/json')
        res.setHeader('Cache-Control', 'no-store')
        res.end(JSON.stringify(readRestoreMachines(dir)))
      })
    },
  }
}
