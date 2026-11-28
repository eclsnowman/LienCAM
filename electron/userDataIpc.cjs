// G19 step 3 (ADR-0061): the desktop app's data folder. The renderer reaches the folder
// only through these handlers; every path is resolved inside the folder root by
// userDataFs.cjs, which refuses absolute paths and anything that climbs out.
//
// The folder: LIENCAM_DATA_DIR when set, else the "folder" in userData data-folder.json
// (the pointer, chosen in Settings > User data in step 5), else Documents\LienCAM. A test
// process (LIENCAM_TEST_HIDDEN_WINDOW) or a rehearsal profile only uses a folder that
// LIENCAM_DATA_DIR names, so no automated run ever touches the operator's shop.
'use strict'
const path = require('node:path')
const { readFileSync } = require('node:fs')
const fs = require('node:fs/promises')
const { createNodeFolderTransport, writeFileAtomic } = require('./userDataFs.cjs')

const DATA_FOLDER_POINTER = 'data-folder.json'

/** Where the folder is, how the console names it, and whether this process may use it. */
function userDataFolderRoot({ env, userDataDir, documentsDir, automated }) {
  if (env.LIENCAM_DATA_DIR) {
    const root = path.resolve(env.LIENCAM_DATA_DIR)
    // named for this run: Settings cannot move it
    return { root, label: root, enabled: true, pinned: true }
  }
  if (automated) return { root: null, label: '', enabled: false }
  try {
    const folder = JSON.parse(readFileSync(path.join(userDataDir, DATA_FOLDER_POINTER), 'utf8')).folder
    if (typeof folder === 'string' && path.isAbsolute(folder)) return { root: folder, label: folder, enabled: true }
  } catch { /* none chosen: the default */ }
  return { root: path.join(documentsDir, 'LienCAM'), label: 'Documents\\LienCAM', enabled: true }
}

const INVENTORY = 'liencam-data.json'

/**
 * Settings > User data > Change (ADR-0061 rule 7): the data moves to `to`. A folder that
 * already holds LienCAM data is used as it is; an empty one gets a copy of every file, each
 * read back and matched. The old folder is left as it was. Anything else is refused.
 */
async function moveDataFolder(from, to) {
  const source = path.resolve(from)
  const target = path.resolve(to)
  const inside = (a, b) => a.toLowerCase().startsWith(b.toLowerCase() + path.sep)
  if (target.toLowerCase() === source.toLowerCase()) return { outcome: 'same', files: 0 }
  if (inside(target, source) || inside(source, target)) throw new Error('Refused: choose a folder that is not inside the data folder, and does not hold it.')
  const there = createNodeFolderTransport(target)
  const present = await there.list()
  if (present.includes(INVENTORY)) return { outcome: 'existing', files: present.length }
  if (present.length > 0) throw new Error('Refused: that folder holds other files. Choose an empty folder, or one that holds LienCAM data.')
  const here = createNodeFolderTransport(source)
  const files = (await here.list()).filter((p) => p !== INVENTORY)
  // the inventory last, as every write does: a copy stopped part way is never taken for LienCAM data
  if ((await here.read(INVENTORY)) !== null) files.push(INVENTORY)
  for (const p of files) {
    const bytes = await here.read(p)
    if (bytes === null) continue
    await there.write(p, bytes)
    const back = await there.read(p)
    if (back === null || Buffer.compare(Buffer.from(back), Buffer.from(bytes)) !== 0) throw new Error(`Refused: ${p} did not copy whole; the data folder is unchanged.`)
  }
  return { outcome: 'copied', files: files.length }
}

/** The pointer the next start reads; written whole, then renamed over the old one. */
async function writeDataFolderPointer(userDataDir, folder) {
  const target = path.join(userDataDir, DATA_FOLDER_POINTER)
  await fs.mkdir(userDataDir, { recursive: true })
  await writeFileAtomic(target, JSON.stringify({ folder }, null, 2))
}

/**
 * `where` is the folder, or a function that finds it on first use (after app paths exist).
 * `desk` is the desktop around it: chooseFolder() -> path | null, openFolder(path),
 * userDataDir(), relaunch().
 */
function registerUserDataIpc({ ipcMain, isTrustedSender, where, desk }) {
  let resolved = null
  const place = () => {
    if (resolved === null) {
      const found = typeof where === 'function' ? where() : where
      resolved = { label: found.label, root: found.root, pinned: found.pinned === true, folder: found.enabled ? createNodeFolderTransport(found.root) : null }
    }
    return resolved
  }
  const guarded = (handler) => async (event, ...args) => {
    if (!isTrustedSender(event.sender)) throw new Error('Refused: not the LienCAM window.')
    const { folder } = place()
    if (folder === null) throw new Error('Refused: no data folder in this process.')
    return handler(folder, ...args)
  }
  const relative = (value) => {
    if (typeof value !== 'string') throw new Error('Refused user-data path.')
    return value
  }
  ipcMain.handle('liencam:user-data:info', (event) => {
    if (!isTrustedSender(event.sender)) return null
    const { folder, label, pinned } = place()
    return folder === null ? null : { folder: label, movable: !pinned && desk !== undefined }
  })
  ipcMain.handle('liencam:user-data:read', guarded((folder, p) => folder.read(relative(p))))
  ipcMain.handle('liencam:user-data:write', guarded((folder, p, bytes) => {
    if (!(bytes instanceof Uint8Array)) throw new Error('Refused: user data is written as bytes.')
    return folder.write(relative(p), bytes)
  }))
  ipcMain.handle('liencam:user-data:list', guarded((folder) => folder.list()))
  ipcMain.handle('liencam:user-data:modified', guarded((folder, p) => folder.modifiedAt(relative(p))))
  if (desk === undefined) return
  ipcMain.handle('liencam:user-data:open', guarded(async () => { await desk.openFolder(place().root) }))
  // null when the operator cancels; otherwise the folder LienCAM restarts into
  ipcMain.handle('liencam:user-data:change', guarded(async () => {
    const here = place()
    if (here.pinned) throw new Error('Refused: this run names its data folder (LIENCAM_DATA_DIR).')
    const chosen = await desk.chooseFolder()
    if (chosen === null) return null
    const moved = await moveDataFolder(here.root, chosen)
    if (moved.outcome === 'same') return { folder: here.label, outcome: 'same', files: 0 }
    await writeDataFolderPointer(desk.userDataDir(), path.resolve(chosen))
    setTimeout(() => desk.relaunch(), 1500)
    return { folder: path.resolve(chosen), ...moved }
  }))
}

module.exports = { registerUserDataIpc, userDataFolderRoot, moveDataFolder, writeDataFolderPointer, DATA_FOLDER_POINTER }
