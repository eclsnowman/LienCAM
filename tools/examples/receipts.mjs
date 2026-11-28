#!/usr/bin/env node
import { fixturePath } from '../lib/evidence-paths.mjs'
// Example output receipts: post-all refreshes these itself after it writes the posts, so a
// regen never needs a hand re-pin (11-13 lock regen; was patches/regen-repin.py).
//   docs/evidence/examples-beta-refresh/posts.json, companion-posts.json
//   src/tests/evidence/SWEEP-2026-11-10/example-post-pins.json   (this host's arch only: hosts.x64 or hosts.arm64)
//   src/tests/evidence/WO-2382/import-readbacks.json, embedded-provenance.json
//   src/tests/evidence/WO-3432/knob-snapshot.json
// Standalone: `node tools/examples/receipts.mjs` refreshes the project-file receipts (no posting).
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isMain } from '../lib/is-main.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
export const RECEIPTS = {
  posts: 'docs/evidence/examples-beta-refresh/posts.json',
  companions: 'docs/evidence/examples-beta-refresh/companion-posts.json',
  pins: 'src/tests/fixtures/SWEEP-2026-11-10/example-post-pins.json',
  readbacks: 'src/tests/fixtures/WO-2382/import-readbacks.json',
  provenance: 'src/tests/fixtures/WO-2382/embedded-provenance.json',
  knob: 'src/tests/fixtures/WO-3432/knob-snapshot.json',
}

const abs = file => path.resolve(ROOT, file)
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
/** sha256 of the file with CRLF read as LF (the receipts' platform-neutral hash). */
export const lfSha = file => sha(Buffer.from(readFileSync(fixturePath(abs(file))).toString('latin1').replaceAll('\r\n', '\n'), 'latin1'))
const read = file => JSON.parse(readFileSync(fixturePath(abs(file)), 'utf8'))
/** Write only when the content changed, so an unchanged receipt keeps its bytes (number spelling included). */
const write = (file, data) => {
  if (JSON.stringify(read(file)) !== JSON.stringify(data)) writeFileSync(abs(file), JSON.stringify(data, null, 2) + '\n')
}
/** Replace rows by filename, keep rows this run did not post (an --only run), in the new order first. */
const mergeFiles = (old, fresh, full) => {
  const byName = new Map(fresh.map(f => [f.filename, f]))
  if (full) return fresh
  return [...old.map(f => byName.get(f.filename) ?? f), ...fresh.filter(f => !old.some(o => o.filename === f.filename))]
}
const addCause = (doc, cause) => { if (cause) { doc.causes ??= []; if (!doc.causes.includes(cause)) doc.causes.push(cause) } }

/** After a main post-all run: posts.json, this host's pins, and the project-file receipts. */
export function refreshPostReceipts(result, { cause, full, writeRecomputePins = true }) {
  const posts = read(RECEIPTS.posts)
  const was = JSON.stringify([posts.files, posts.inputs])
  const old = new Map(posts.files.map(f => [f.filename, f]))
  const fresh = result.files.map(f => {
    const publicPath = old.get(f.filename)?.publicPath ?? `examples/gcode/${f.filename}`
    return { ...old.get(f.filename), ...f, publishedMatches: existsSync(abs(publicPath)) && lfSha(publicPath) === f.sha256, publicPath }
  })
  posts.files = mergeFiles(posts.files, fresh, full)
  if (full) posts.differences = result.differences
  for (const input of posts.inputs ?? []) {
    const source = result.examples.find(e => e.folder === input.folder)?.source
    if (source && existsSync(abs(source))) input.projectSha256 = lfSha(source)
  }
  // A cause is recorded only when the pins moved; an identical re-post leaves the receipt as it was.
  if (JSON.stringify([posts.files, posts.inputs]) !== was) addCause(posts, cause)
  write(RECEIPTS.posts, posts)
  // A tool-length-only export retains shipped motion; it does not measure the
  // full CAM recompute used by the per-host regression pins.
  return [RECEIPTS.posts, ...(writeRecomputePins ? [writeHostPins(result, { full })] : []), ...refreshProjectReceipts()]
}

/** The pins row this machine can measure: posts differ by float/arch, so each host pins its own. */
export const hostArch = (arch = process.arch) => arch === 'arm64' ? 'arm64' : 'x64'

/** hosts.<arch> from one post-all result (files and differences); other hosts are left as they are. */
export function applyHostPins(pins, result, { arch = hostArch(), full = true } = {}) {
  const host = pins.hosts?.[arch] ?? { files: [], differences: [] }
  return { ...pins, hosts: { ...pins.hosts, [arch]: { files: mergeFiles(host.files, result.files, full), differences: full ? result.differences : host.differences } } }
}

/** post-all --write-host-pins: write this host's pins (and nothing else) from its own result. */
export function writeHostPins(result, { full, arch } = {}) {
  write(RECEIPTS.pins, applyHostPins(read(RECEIPTS.pins), result, { arch, full }))
  return RECEIPTS.pins
}

/** After a --companions-only run: companion-posts.json. */
export function refreshCompanionReceipts(result, { cause, full }) {
  const companions = read(RECEIPTS.companions)
  const was = JSON.stringify(companions.files)
  companions.files = mergeFiles(companions.files, result.files, full)
  if (JSON.stringify(companions.files) !== was) addCause(companions, cause)
  write(RECEIPTS.companions, companions)
  return [RECEIPTS.companions]
}

/** Receipts that pin the shipped project files themselves (regenerate-all output). */
export function refreshProjectReceipts() {
  const readbacks = read(RECEIPTS.readbacks)
  for (const row of readbacks) {
    if (!existsSync(abs(row.file))) continue
    const lf = lfSha(row.file)
    if (row.sha256LF !== lf) { row.sha256LF = lf; row.sha256 = sha(readFileSync(fixturePath(abs(row.file)))) }
  }
  write(RECEIPTS.readbacks, readbacks)
  const provenance = read(RECEIPTS.provenance)
  for (const project of provenance.projects) if (existsSync(abs(project.file))) project.sha256LF = lfSha(project.file)
  write(RECEIPTS.provenance, provenance)
  const knob = read(RECEIPTS.knob)
  knob.uncompressedSha256 = lfSha(knob.source)
  const ops = new Map(read(knob.source).setups.flatMap(s => s.operations).map(o => [o.name, o]))
  for (const applied of knob.appliedOperations) {
    const op = ops.get(applied.name)
    if (!op) throw new Error(`Knob snapshot: operation "${applied.name}" is not in ${knob.source}`)
    applied.moves = op.toolpathMoves?.length ?? 0
    applied.status = op.status
  }
  write(RECEIPTS.knob, knob)
  return [RECEIPTS.readbacks, RECEIPTS.provenance, RECEIPTS.knob]
}

if (isMain(import.meta.url)) {
  console.log(`Refreshed: ${refreshProjectReceipts().join(', ')}`)
}
