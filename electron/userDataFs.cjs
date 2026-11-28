// G19 (ADR-0061): the user-data folder on a real disk. One module for the two node hosts:
// the desktop main process and the dev server (tools/dev). Every path is relative to the
// folder root; an absolute path or one that climbs out of the root is refused. A write goes
// to a temp file beside its target and is renamed over it, so a crash never leaves half a file.
'use strict'
const fs = require('node:fs/promises')
const path = require('node:path')
const { randomUUID } = require('node:crypto')

const SAVE_CHUNK_BYTES = 1024 * 1024

function abortError() {
  const error = new Error('Save cancelled.')
  error.name = 'AbortError'
  return error
}

// Shared by desktop saves/exports, settings, and the shop-data transport. Never
// truncate the destination: publish only after all bytes are flushed and closed.
// P7-4: a save with `onProgress` / `signal` writes in chunks, reports the bytes written
// and stops between chunks when the signal aborts. The rename is the only step that
// touches the target, so a cancelled save leaves the old file byte-identical.
async function writeFileAtomic(target, bytes, options = {}) {
  const { onProgress, signal } = options
  const temp = `${target}.${process.pid}.${randomUUID()}.tmp`
  const handle = await fs.open(temp, 'wx')
  try {
    try {
      if (onProgress === undefined && signal === undefined) {
        await handle.writeFile(bytes)
      } else {
        const data = typeof bytes === 'string' ? Buffer.from(bytes, 'utf8') : bytes
        const total = data.byteLength
        let written = 0
        onProgress?.(0, total)
        while (written < total) {
          if (signal?.aborted) throw abortError()
          const { bytesWritten } = await handle.write(data, written, Math.min(SAVE_CHUNK_BYTES, total - written), null)
          written += bytesWritten
          onProgress?.(written, total)
        }
      }
      if (signal?.aborted) throw abortError()
      await handle.sync()
    } finally {
      await handle.close()
    }
    if (signal?.aborted) throw abortError()
    await fs.rename(temp, target)
  } catch (error) {
    await fs.rm(temp, { force: true }).catch(() => {})
    throw error
  }
}

function resolveInside(root, relative) {
  if (typeof relative !== 'string' || relative === '' || path.isAbsolute(relative) || /^[A-Za-z]:/.test(relative)) {
    throw new Error(`Refused user-data path "${relative}".`)
  }
  const parts = relative.split(/[\\/]+/)
  if (parts.some((part) => part === '..' || part === '.' || part === '')) throw new Error(`Refused user-data path "${relative}".`)
  const target = path.resolve(root, ...parts)
  const base = path.resolve(root)
  if (target !== base && !target.startsWith(base + path.sep)) throw new Error(`Refused user-data path "${relative}".`)
  return target
}

function createNodeFolderTransport(root) {
  return {
    async read(relative) {
      try { return new Uint8Array(await fs.readFile(resolveInside(root, relative))) } catch (error) {
        if (error && error.code === 'ENOENT') return null
        throw error
      }
    },
    async write(relative, bytes) {
      const target = resolveInside(root, relative)
      await fs.mkdir(path.dirname(target), { recursive: true })
      await writeFileAtomic(target, bytes)
    },
    async modifiedAt(relative) {
      try { return (await fs.stat(resolveInside(root, relative))).mtimeMs } catch (error) {
        if (error && error.code === 'ENOENT') return null
        throw error
      }
    },
    async list() {
      const out = []
      async function walk(dir, prefix) {
        let items
        try { items = await fs.readdir(dir, { withFileTypes: true }) } catch (error) {
          if (error && error.code === 'ENOENT') return
          throw error
        }
        for (const item of items) {
          if (item.isDirectory()) await walk(path.join(dir, item.name), `${prefix}${item.name}/`)
          else if (item.isFile() && !item.name.endsWith('.tmp')) out.push(`${prefix}${item.name}`)
        }
      }
      await walk(path.resolve(root), '')
      return out.sort()
    },
  }
}

module.exports = { createNodeFolderTransport, resolveInside, writeFileAtomic }
