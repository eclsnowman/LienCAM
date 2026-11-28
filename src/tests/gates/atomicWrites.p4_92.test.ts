import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { expect, it } from 'vitest'

function scratch() {
  mkdirSync('.test-scratch', { recursive: true })
  return mkdtempSync(path.resolve('.test-scratch/p4-92-'))
}

// Execute the production Save/Export handler and writer with real disk I/O.
// Only the Electron shell and the timing of the disk write are substituted.
const desktopChild = String.raw`
const fs = require('node:fs/promises')
const disk = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { createRequire } = require('node:module')
const hostRequire = createRequire(path.resolve('electron/main.cjs'))
const target = process.argv[1]
const data = disk.readFileSync(process.argv[2], 'utf8')
const trace = []
const realOpen = fs.open.bind(fs)
const realWrite = fs.writeFile.bind(fs)
const realRename = fs.rename.bind(fs)
async function observedOpen(file, flags) {
  const handle = await realOpen(file, flags)
  if (file !== target && !file.startsWith(target + '.')) return handle
  trace.push('open')
  const write = handle.writeFile.bind(handle)
  const sync = handle.sync.bind(handle)
  const close = handle.close.bind(handle)
  handle.writeFile = async bytes => {
    bytes = Buffer.from(bytes)
    const half = Math.floor(bytes.length / 2)
    await write(bytes.subarray(0, half))
    trace.push('partial')
    process.send({ phase: 'partial', file, length: bytes.length })
    await onceContinue()
    await write(bytes.subarray(half))
    trace.push('complete')
  }
  handle.sync = async () => { await sync(); trace.push('flush') }
  handle.close = async () => { await close(); trace.push('close') }
  return handle
}
function onceContinue() {
  return new Promise(resolve => process.once('message', () => resolve()))
}
fs.open = observedOpen
// Instrument the old direct-write route too: it must fail by truncating the
// destination, not by a missing import or broken fixture in the negative control.
fs.writeFile = async (file, bytes, ...args) => {
  if (file !== target) return realWrite(file, bytes, ...args)
  const handle = await observedOpen(file, 'w')
  try { await handle.writeFile(bytes) } finally { await handle.close() }
}
fs.rename = async (from, to) => {
  await realRename(from, to)
  if (to === target) trace.push('rename')
}
const main = disk.readFileSync('electron/main.cjs', 'utf8')
const block = main.slice(main.indexOf('// WO-2725 desktop recent projects.'), main.indexOf("ipcMain.on('liencam:set-job-wake-lock'"))
const handlers = new Map()
const sender = {}
const guard = hostRequire('./projectGuard.cjs')
vm.runInNewContext(block, {
  app: { getPath: () => path.dirname(target) }, path, process, console, Buffer, Uint8Array,
  readFile: fs.readFile, writeFile: fs.writeFile, mkdir: fs.mkdir, rename: fs.rename,
  statSync: disk.statSync, existsSync: disk.existsSync,
  writeFileAtomic: hostRequire('./userDataFs.cjs').writeFileAtomic,
  createProjectGuard: guard.createProjectGuard, projectCopyPath: guard.copyPath,
  mainWindow: { webContents: sender },
  dialog: { showSaveDialog: async () => ({ canceled: false, filePath: target }) },
  ipcMain: { handle: (name, handler) => handlers.set(name, handler) },
})
handlers.get('liencam:save-file')({ sender }, path.basename(target), data).then(saved => {
  process.send({ phase: 'saved', saved, trace }, () => process.disconnect())
}).catch(error => { console.error(error); process.exit(1) })
`

function message(child: ChildProcess): Promise<any> {
  return new Promise((resolve, reject) => {
    const received = (value: unknown) => { cleanup(); resolve(value) }
    const exited = (code: number | null) => { cleanup(); reject(new Error(`Writer exited before its checkpoint (${code})`)) }
    const cleanup = () => { child.off('message', received); child.off('exit', exited) }
    child.once('message', received)
    child.once('exit', exited)
  })
}

async function kill(child: ChildProcess) {
  if (child.exitCode !== null || child.signalCode !== null) return
  const closed = once(child, 'close')
  child.kill('SIGKILL')
  await closed
}

it('a killed desktop Save keeps the old project whole; completion flushes before publishing', async () => {
  const root = scratch()
  const target = path.join(root, 'part.camproject')
  const old = '{"name":"previous complete project"}'
  const next = JSON.stringify({ name: 'replacement', payload: 'new data '.repeat(8192) })
  const input = path.join(root, 'input.json')
  writeFileSync(input, next)
  const start = () => spawn(process.execPath, ['-e', desktopChild, target, input], {
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'], windowsHide: true,
  })
  writeFileSync(target, old)
  let child = start()
  try {
    const partial = await message(child)
    expect(partial.phase).toBe('partial')
    expect(statSync(partial.file).size).toBeGreaterThan(0)
    expect(statSync(partial.file).size).toBeLessThan(partial.length)
    await kill(child)
    expect(readFileSync(target, 'utf8')).toBe(old)
    expect(partial.file).not.toBe(target)

    child = start()
    await message(child)
    const saved = message(child)
    const closed = once(child, 'close')
    child.send('continue')
    const result = await saved
    await closed
    expect(child.exitCode).toBe(0)
    expect(result.saved).toBe(target)
    expect(result.trace).toEqual(['open', 'partial', 'complete', 'flush', 'close', 'rename'])
    expect(readFileSync(target, 'utf8')).toBe(next)
  } finally {
    await kill(child)
    rmSync(root, { recursive: true, force: true })
  }
// P4-98: process/IPC completion guard, not an elapsed-time acceptance check.
}, 60_000)

const csc = path.join(process.env.WINDIR ?? 'C:\\Windows', 'Microsoft.NET/Framework64/v4.0.30319/csc.exe')

it.skipIf(process.platform !== 'win32' || !existsSync(csc))('a killed bridge settings write preserves the old settings until flush and replace', async () => {
  const root = scratch()
  const target = path.join(root, 'settings.json')
  const old = '{"setting":"previous"}'
  const machine = readFileSync('pendant/uccnc-bridge/Machine.cs', 'utf8')
  const start = machine.indexOf('    static class AtomicFile')
  const end = machine.indexOf('    // BEGIN WO-2842', start)
  // Compile only the production file writer: no bridge listener, machine, or
  // canonical desk executable. FileStream below only inserts a write checkpoint.
  const source = `using System; using System.IO; namespace LienCAM {
${machine.slice(start, end)}
class FileStream : IDisposable {
  System.IO.FileStream disk;
  public FileStream(string p, FileMode m, FileAccess a, FileShare s) { disk = new System.IO.FileStream(p, m, a, s); }
  public void Write(byte[] b, int o, int n) {
    int half = n / 2; disk.Write(b, o, half); disk.Flush(true);
    Console.WriteLine("partial|" + disk.Name); Console.ReadLine();
    disk.Write(b, o + half, n - half);
  }
  public void Flush(bool flush) { disk.Flush(flush); Console.WriteLine("flush"); }
  public void Dispose() { disk.Dispose(); Console.WriteLine("close"); }
}
class Harness {
  static void Main(string[] a) { AtomicFile.WriteAllText(a[0], new string('x', 65536)); Console.WriteLine("saved"); }
}}
`
  const cs = path.join(root, 'Harness.cs')
  const exe = path.join(root, 'Harness.exe')
  writeFileSync(cs, source)
  const build = spawnSync(csc, ['/nologo', `/out:${exe}`, cs], { encoding: 'utf8', windowsHide: true })
  expect(build.stdout + build.stderr).toBe('')
  expect(build.status).toBe(0)
  writeFileSync(target, old)
  let child = spawn(exe, [target], { windowsHide: true })
  const checkpoint = async (writer: ChildProcess) => {
    const [chunk] = await once(writer.stdout!, 'data')
    return String(chunk).trim().split('|')[1]
  }
  try {
    const temp = await checkpoint(child)
    expect(statSync(temp).size).toBe(32768)
    await kill(child)
    expect(readFileSync(target, 'utf8')).toBe(old)

    child = spawn(exe, [target], { windowsHide: true })
    await checkpoint(child)
    let output = ''
    child.stdout!.on('data', chunk => { output += String(chunk) })
    const closed = once(child, 'close')
    child.stdin!.end('\n')
    await closed
    expect(child.exitCode).toBe(0)
    expect(output.trim().split(/\r?\n/)).toEqual(['flush', 'close', 'saved'])
    expect(readFileSync(target, 'utf8')).toBe('x'.repeat(65536))
    expect(machine.match(/AtomicFile\.WriteAllText\(/g)).toHaveLength(3)
    expect(machine).not.toMatch(/\bFile\.WriteAllText\((?:DefinitionCachePath|DllPin\.PathBesideBridge)/)
  } finally {
    await kill(child)
    rmSync(root, { recursive: true, force: true })
  }
}, 60_000)
