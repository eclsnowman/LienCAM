// The IPC channel closes even when the owning Vitest worker receives SIGKILL.
// Install teardown before loading Vite so interrupted startup is covered too.
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { appWatchIgnored } from '../../dev/watchInputs.mjs'

const { root, host, port, watch } = JSON.parse(process.argv[2])
let server
let stopping = false
async function stop() {
  if (stopping) return
  stopping = true
  setTimeout(() => process.exit(1), 5_000).unref()
  try { await server?.close() } finally { process.exit(0) }
}
process.once('disconnect', stop)
process.once('SIGTERM', stop)
process.once('SIGINT', stop)

const { createServer } = await import(pathToFileURL(path.join(root, 'node_modules/vite/dist/node/index.js')).href)
server = await createServer({
  root,
  server: { host, port, strictPort: true, ...(!watch ? { hmr: false } : {}) },
  plugins: [{
    name: 'capture-app-inputs', enforce: 'post',
    config(config) {
      config.server ??= {}
      // Set the merged value: Vite ignores null inline overrides.
      config.server.watch = watch
        ? { ...config.server.watch, ignored: appWatchIgnored(root) }
        : null
    },
    configureServer(vite) {
      vite.middlewares.use('/__liencam_capture_server', (request, response) => {
        response.setHeader('Content-Type', 'application/json')
        response.end(JSON.stringify({ kind: 'liencam-capture-server', root }))
        if (request.method === 'DELETE') setImmediate(stop)
      })
    },
  }],
})
await server.listen()
const client = server.environments.client
const optimizer = client.depsOptimizer
await optimizer?.scanProcessing
await client.waitForRequestsIdle()
while (optimizer && Object.keys(optimizer.metadata.discovered).length) {
  await Promise.all(Object.values(optimizer.metadata.discovered).map(dep => dep.processing))
}
console.log('CAPTURE_DEPENDENCIES_SETTLED')
