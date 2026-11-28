// DEV ONLY, G19 step 2 (ADR-0061): the dev server reads and writes the user-data folder on
// this PC's disk for the dev tab, through the same node module the desktop app will use
// (electron/userDataFs.cjs). apply: 'serve' keeps the route out of every build.
//
// The folder: LIENCAM_DATA_DIR when set, else the "folder" in .local/data-folder.json, else
// for the shop checkout (H:\dev\LienCAM on port 5173) the folder the desktop app was moved to
// (its data-folder.json, Settings > User data > Change) or Documents\LienCAM in the home folder,
// and .local/user-data inside the checkout for any other checkout or port. An automated browser (navigator.webdriver) only
// uses the folder when LIENCAM_DATA_DIR names one, so a test run never touches the shop.
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Plugin } from 'vite'

export const USER_DATA_ROUTE = '/__liencam/user-data'

interface NodeFolder {
  read(path: string): Promise<Uint8Array | null>
  write(path: string, bytes: Uint8Array): Promise<void>
  list(): Promise<string[]>
  modifiedAt(path: string): Promise<number | null>
}
const { createNodeFolderTransport } = createRequire(import.meta.url)('../../electron/userDataFs.cjs') as {
  createNodeFolderTransport(root: string): NodeFolder
}

export interface UserDataRoot {
  root: string
  /** how the console names it */
  label: string
  /** an automated browser may use it (only a folder named for this run) */
  automation: boolean
}

/** The shop's own checkout on the dev box: only its dev server, on its own port, uses the
 *  shop folder by default. Any other checkout (a worktree) or port gets its own folder, so
 *  two dev servers never share Documents\LienCAM (two browser stores on one folder). */
export const SHOP_CHECKOUT = 'H:\\dev\\LienCAM'
export const SHOP_PORT = 5173

/** The desktop app's pointer (electron/userDataIpc.cjs), so the shop's dev tab follows a move. */
function desktopPointer(env: NodeJS.ProcessEnv): string | null {
  if (!env.APPDATA) return null
  try {
    const folder = (JSON.parse(readFileSync(join(env.APPDATA, 'liencam', 'data-folder.json'), 'utf8')) as { folder?: unknown }).folder
    return typeof folder === 'string' && folder !== '' ? resolve(folder) : null
  } catch { return null }
}

function isShopCheckout(cwd: string, port: number | undefined): boolean {
  return resolve(cwd).replace(/[\\/]+$/, '').toLowerCase() === SHOP_CHECKOUT.toLowerCase() && (port ?? SHOP_PORT) === SHOP_PORT
}

export function userDataRoot(
  env: NodeJS.ProcessEnv = process.env,
  cwd = process.cwd(),
  home = homedir(),
  port: number | undefined = SHOP_PORT,
): UserDataRoot {
  if (env.LIENCAM_DATA_DIR) return { root: resolve(env.LIENCAM_DATA_DIR), label: resolve(env.LIENCAM_DATA_DIR), automation: true }
  try {
    const folder = (JSON.parse(readFileSync(join(cwd, '.local', 'data-folder.json'), 'utf8')) as { folder?: unknown }).folder
    if (typeof folder === 'string' && folder !== '') return { root: resolve(folder), label: resolve(folder), automation: false }
  } catch { /* none chosen: the default */ }
  if (!isShopCheckout(cwd, port)) {
    const own = join(cwd, '.local', 'user-data')
    return { root: own, label: own, automation: false }
  }
  const moved = desktopPointer(env)
  if (moved !== null) return { root: moved, label: moved, automation: false }
  return { root: join(home, 'Documents', 'LienCAM'), label: 'Documents\\LienCAM', automation: false }
}

function body(req: IncomingMessage): Promise<Uint8Array> {
  return new Promise((done, fail) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => done(new Uint8Array(Buffer.concat(chunks))))
    req.on('error', fail)
  })
}

/** The route's handler, separate from the plugin so a test can drive it. */
export function userDataFolderHandler(where: UserDataRoot = userDataRoot()) {
  const folder = createNodeFolderTransport(where.root)
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    res.setHeader('Cache-Control', 'no-store')
    const url = new URL(req.url ?? '/', 'http://dev')
    try {
      if (url.pathname === '/info' && req.method === 'GET') {
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify({ folder: where.label, automation: where.automation }))
      } else if (url.pathname === '/open' && req.method === 'POST') {
        // the dev box shows the folder in Explorer (the dev server runs on the operator's PC)
        const [command, args] = process.platform === 'win32' ? ['explorer.exe', [where.root]] : process.platform === 'darwin' ? ['open', [where.root]] : ['xdg-open', [where.root]]
        spawn(command, args, { detached: true, stdio: 'ignore' }).on('error', () => {}).unref()
        res.statusCode = 204
        res.end()
      } else if (url.pathname === '/list' && req.method === 'GET') {
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify(await folder.list()))
      } else if (url.pathname === '/modified' && req.method === 'GET') {
        const time = await folder.modifiedAt(url.searchParams.get('path') ?? '')
        if (time === null) { res.statusCode = 404; res.end(); return }
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify(time))
      } else if (url.pathname === '/file' && req.method === 'GET') {
        const bytes = await folder.read(url.searchParams.get('path') ?? '')
        if (bytes === null) { res.statusCode = 404; res.end(); return }
        res.setHeader('Content-Type', 'application/octet-stream')
        res.end(Buffer.from(bytes))
      } else if (url.pathname === '/file' && req.method === 'PUT') {
        await folder.write(url.searchParams.get('path') ?? '', await body(req))
        res.statusCode = 204
        res.end()
      } else {
        res.statusCode = 405
        res.end()
      }
    } catch (error) {
      res.statusCode = /Refused/.test(String(error)) ? 400 : 500
      res.end(error instanceof Error ? error.message : String(error))
    }
  }
}

export function userDataFolderSource(): Plugin {
  return {
    name: 'liencam-user-data-folder-dev-source',
    apply: 'serve',
    configureServer(server) {
      // the port the server really listens on (vite moves off a busy 5173), known at the first request
      let handle: ReturnType<typeof userDataFolderHandler> | null = null
      server.middlewares.use(USER_DATA_ROUTE, (req, res) => {
        handle ??= userDataFolderHandler(userDataRoot(process.env, process.cwd(), homedir(), req.socket.localPort))
        void handle(req, res)
      })
    },
  }
}
