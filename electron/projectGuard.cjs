'use strict'
// WO-3371: a project open in another LienCAM window, or changed on disk since this
// window read it. Two PCs and two windows can edit one project file; Save never
// overwrites what the other one wrote without saying so.
//
// Every LienCAM process on this computer writes the project it holds into one small
// file in the shared user-data folder: { "<pid>": "<path key>" }. A process that has
// gone is dropped the next time anyone reads the file. "Switch to it" leaves a
// focus-<pid> file for the window that holds the project; that window watches the
// folder, brings itself to the front and deletes the file.
//
// What this window last read from or wrote to each project path is kept in memory, so
// Save can tell "the file changed since I opened it" from "I am saving over my own
// file" by comparing the bytes, not a timestamp a network share may round.

const { readFile, writeFile, mkdir, rename, unlink } = require('node:fs/promises')
const { watch, writeFileSync, readFileSync } = require('node:fs')
const path = require('node:path')

const REGISTRY = 'open-projects.json'

function defaultAlive(pid) {
  try { process.kill(pid, 0); return true } catch (error) { return error && error.code === 'EPERM' }
}

function createProjectGuard({ dir, keyOf, pid = process.pid, alive = defaultAlive }) {
  const registryPath = path.join(dir, REGISTRY)
  const known = new Map()
  let writes = Promise.resolve()

  async function readRegistry() {
    try {
      const parsed = JSON.parse(await readFile(registryPath, 'utf8'))
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
    } catch { return {} }
  }
  function updateRegistry(update) {
    const next = writes.catch(() => {}).then(async () => {
      const entries = update(await readRegistry())
      await mkdir(dir, { recursive: true })
      const temp = `${registryPath}.${pid}.tmp`
      await writeFile(temp, JSON.stringify(entries), 'utf8')
      await rename(temp, registryPath)
    })
    writes = next
    return next
  }
  function living(entries) {
    return Object.fromEntries(Object.entries(entries).filter(([holder, key]) =>
      typeof key === 'string' && Number(holder) !== pid && alive(Number(holder))))
  }

  return {
    /** Other LienCAM processes that hold this project now (their pids). */
    async holders(filePath) {
      await writes.catch(() => {})
      const key = keyOf(filePath)
      return Object.entries(living(await readRegistry())).filter(([, held]) => held === key).map(([holder]) => Number(holder))
    },
    /** This process now holds this project (or nothing, with null). */
    claim(filePath) {
      return updateRegistry((entries) => {
        const next = { ...living(entries) }
        if (filePath !== null) next[String(pid)] = keyOf(filePath)
        return next
      })
    },
    /** Quitting: drop this process's entry at once (no awaiting on the way out). */
    releaseNow() {
      try {
        const entries = JSON.parse(readFileSync(registryPath, 'utf8'))
        if (!entries || typeof entries !== 'object' || !(String(pid) in entries)) return
        delete entries[String(pid)]
        writeFileSync(registryPath, JSON.stringify(entries), 'utf8')
      } catch { /* nothing recorded */ }
    },
    /** What this window read or wrote at this path, and whether it opened it read-only. */
    remember(filePath, text, readOnly = false) { known.set(keyOf(filePath), { text, readOnly }) },
    readOnly(filePath) { return known.get(keyOf(filePath))?.readOnly === true },
    /** Why saving to this path needs the operator: 'changed' (on disk since this window
     *  read it), 'read-only' (opened that way), or null (save as always). */
    async conflict(filePath) {
      const seen = known.get(keyOf(filePath))
      if (seen === undefined) return null
      let now
      try { now = await readFile(filePath, 'utf8') } catch { return null }
      if (now !== seen.text) return 'changed'
      return seen.readOnly ? 'read-only' : null
    },
    /** Ask the window in process `holder` to come to the front. */
    async requestFocus(holder) {
      await mkdir(dir, { recursive: true })
      await writeFile(path.join(dir, `focus-${holder}`), String(pid), 'utf8')
    },
    /** Come to the front when another window asks; returns a stop function. */
    watchFocusRequests(onFocus) {
      const mine = `focus-${pid}`
      const take = () => { unlink(path.join(dir, mine)).then(() => onFocus(), () => {}) }
      let watcher = null
      try {
        watcher = watch(dir, (_kind, name) => { if (String(name) === mine) take() })
        watcher.on('error', () => {})
      } catch { /* no folder watching here: Switch to it leaves the other window where it is */ }
      take()
      return () => { if (watcher) watcher.close() }
    },
  }
}

/** "plate (copy).camproject", "plate (copy 2).camproject", ... the first free name beside it. */
function copyPath(filePath, exists) {
  const extension = path.extname(filePath)
  const stem = filePath.slice(0, filePath.length - extension.length)
  for (let n = 1; ; n++) {
    const candidate = `${stem} (copy${n === 1 ? '' : ` ${n}`})${extension}`
    if (!exists(candidate)) return candidate
  }
}

module.exports = { createProjectGuard, copyPath }
