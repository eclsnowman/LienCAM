// @vitest-environment jsdom
//
// P11-1: one sweep feeds bad input to every importer and every post-processor
// and asks the same three questions of each answer:
//   1. it finishes (no hang, no out-of-memory);
//   2. a refusal reads as plain words - never a raw program error such as
//      "Offset is outside the bounds of the DataView", "Unexpected end of JSON
//      input" or "Cannot read properties of undefined";
//   3. what it accepts carries no NaN or Infinity, and posted G-code carries no
//      F0, F-1, S-1 or T-1.
// Operations are swept the same way in hostileOperationSweep.test.ts.
//
// Coverage is not a hand list: every file picker in the app (each `accept=`
// list and file-type constant under src/components and src/ui2) is read from
// the source, and every extension it offers must belong to an importer below.
// A new picker fails this test until its importer joins the sweep. Every
// dialect in BUILT_IN_DIALECTS, plus a converted vendor post, is posted.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { describe, expect, it, vi } from 'vitest'
import { typedMock } from '../support/typedMock'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  value: {
    get length() { return mem.size }, clear: () => mem.clear(), getItem: (k: string) => mem.get(k) ?? null,
    key: (i: number) => [...mem.keys()][i] ?? null, removeItem: (k: string) => { mem.delete(k) }, setItem: (k: string, v: string) => { mem.set(k, String(v)) },
  },
  configurable: true,
})
// jsdom has no picture decoder; a browser's createImageBitmap rejects bytes it
// cannot decode with this DOMException, so the stand-in does the same.
Object.defineProperty(globalThis, 'createImageBitmap', {
  value: async () => { throw new DOMException('The source image could not be decoded.', 'InvalidStateError') },
  configurable: true,
})
// IndexedDB caches only (none in jsdom); every parser and refusal is the real one.
vi.mock('../../lib/geometry2dCache', async (orig) => typedMock<typeof import('../../lib/geometry2dCache')>({
  ...await orig<typeof import('../../lib/geometry2dCache')>(), cache2DGeometry: async () => {},
}))
vi.mock('../../lib/stlCache', async (orig) => typedMock<typeof import('../../lib/stlCache')>({
  ...await orig<typeof import('../../lib/stlCache')>(), cacheSTL: async () => {},
}))

const { STLLoader } = await import('three/examples/jsm/loaders/STLLoader.js')
const { useCamStore } = await import('../../store')
const { importGeometryFile } = await import('../../lib/import/importGeometryFile')
const { importDrawingIntoSketch } = await import('../../lib/sketch/import')
const { importToolBytes } = await import('../../ui2/tool-library/importTools')
const { parseCsv, guessMapping, detectCsvUnits, buildToolsFromCsv } = await import('../../ui2/tool-library/toolCsvImport')
const { addShopItemFromText } = await import('../../ui2/shop-library/library')
const { useProbeRoutineStore } = await import('../../store/probeRoutineStore')
const { previewShopDataRestore } = await import('../../store/userSpaceStorage')
const { importFontFile } = await import('../../lib/sketch/fontImport')
const { decodeRaster } = await import('../../lib/import/rasterTrace')
const { decodePicture } = await import('../../relief/picture')
const { readStepExporterUp } = await import('../../lib/import/stepAttributes')
const { readStepPresentationColors } = await import('../../lib/import/stepPresentationColors')
const { igesEndSectionPresent } = await import('../../lib/import/igesImporter')
const { stlBytesAsStep } = await import('../../components/model3d/runtime/pickModes')
const { readGcodeProgram } = await import('../../lib/gcode/reader')
const { parseGcode } = await import('../../lib/gcode/parse')
const { importProgramContextFromGcode } = await import('../../lib/post/programContextEnvelope')
const { importUccncProfile } = await import('../../lib/machine/uccncProfileImport')
const { exportRoutines } = await import('../../lib/machine/probeRoutineFile')
const { FACTORY_PROBE_ROUTINES } = await import('../../lib/machine/probeRoutineFactory')
const post = await import('../../lib/post')
const { resolveFeedrates, resolveMoveFeedrate } = await import('../../lib/cam/feedrates')
const { makeMachine, makeOp, makeTool, makeWcs, move } = await import('../post/helpers')
type PostInput = import('../../lib/post/types').PostInput
type PostOperation = import('../../lib/post/types').PostOperation
type PostConfig = import('../../lib/post/types').PostConfig
type ToolpathMove = import('../../types').ToolpathMove

// The viewport's STL reader is three's STLLoader; the drawn part's bounds are its bounding box.
;(window as unknown as Record<string, unknown>).__cncViewport = {
  addSTL: async (buffer: ArrayBuffer) => {
    const g = new STLLoader().parse(buffer)
    g.computeBoundingBox()
    return { min: g.boundingBox!.min, max: g.boundingBox!.max }
  },
  add2DGeometry: () => {},
}

// ─── the questions ──────────────────────────────────────────────────────────

/** Words that only a program error says; none may reach the operator. */
export const RAW_ERROR = /Cannot read|reading '|is not a function|is not iterable|is not defined|\bundefined\b|Maximum call stack|Invalid array length|Invalid typed array|allocation failed|out of memory|Unexpected token|Unexpected end|Unterminated|in JSON|is not valid JSON|Offset is outside|outside the bounds|RangeError|TypeError|SyntaxError|ReferenceError|\bNaN\b|\[object |Aborted\(\)|-sASSERTIONS|unexpected EOF|invalid (?:zip|block|distance|stored)/i

function nonFinitePath(v: unknown, path = '', seen = new Set<unknown>(), depth = 0): string | null {
  if (typeof v === 'number') return Number.isFinite(v) ? null : path || '(value)'
  if (!v || typeof v !== 'object' || seen.has(v) || depth > 10) return null
  seen.add(v)
  if (v instanceof Float32Array || v instanceof Float64Array) {
    for (let i = 0; i < v.length; i++) if (!Number.isFinite(v[i])) return `${path}[${i}]`
    return null
  }
  if (ArrayBuffer.isView(v)) return null
  for (const [k, x] of Object.entries(v as object).slice(0, 5000)) {
    const r = nonFinitePath(x, `${path}.${k}`, seen, depth + 1)
    if (r) return r
  }
  return null
}

// A hang guard, not a speed requirement: shared CI hosts run several suites at once.
const BUDGET_MS = 60_000

interface Answer { value?: unknown; error?: unknown; ms: number; console: string[] }

async function answer(run: () => unknown): Promise<Answer> {
  const before = useCamStore.getState().consoleEvents.length
  const t0 = performance.now()
  let value: unknown, error: unknown
  try { value = await run() } catch (e) { error = e ?? new Error('(nothing)') }
  const said = useCamStore.getState().consoleEvents.slice(before).map(e => e.message)
  return { value, error, ms: performance.now() - t0, console: said }
}

/** The plain-words check: everything said, thrown or returned as a message. */
function problems(a: Answer, accepted: (value: unknown) => string | null = v => nonFinitePath(v)): string[] {
  const out: string[] = []
  if (a.ms > BUDGET_MS) out.push(`took ${Math.round(a.ms)} ms`)
  if (a.error !== undefined) {
    const message = a.error instanceof Error ? a.error.message : String(a.error)
    if (!(a.error instanceof Error)) out.push(`threw a non-error: ${message}`)
    else if (RAW_ERROR.test(message)) out.push(`refused with a raw error: ${message}`)
  } else {
    const nf = accepted(a.value)
    if (nf) out.push(`accepted a value that is not a number at ${nf}`)
    const text = JSON.stringify(a.value ?? null, (_k, v) => ArrayBuffer.isView(v) ? undefined : v)?.slice(0, 20_000) ?? ''
    for (const m of text.matchAll(/"(?:errors?|message|reason|text)":\s*(\[[^\]]*\]|"(?:[^"\\]|\\.)*")/g)) {
      if (RAW_ERROR.test(m[1])) out.push(`said a raw error: ${m[1].slice(0, 200)}`)
    }
  }
  for (const line of a.console) if (RAW_ERROR.test(line)) out.push(`console: ${line.slice(0, 200)}`)
  return out
}

// ─── bad input ──────────────────────────────────────────────────────────────

const enc = (s: string) => new TextEncoder().encode(s)
const latin1 = (s: string) => Uint8Array.from(s, c => c.charCodeAt(0) & 255)
const NUMBERS = ['NaN', 'Infinity', '-Infinity', '1e309', '-1e309', '1e15', '-5', '0', '99999999999999999999']
/** JSON can carry only these of the bad numbers. */
// eslint-disable-next-line no-loss-of-precision -- deliberate overflow and subnormal values
const JSON_NUMBERS = [1e309, -1e309, 1e15, -5, 0, 1e-320]

/** Every junk shape, then the seed cut short, its numbers replaced, and repeated. */
function textCases(seed: string, json: boolean): Array<[string, Uint8Array]> {
  const cases: Array<[string, string]> = [
    ['empty', ''], ['blank', '   \n\t '], ['nul bytes', '\0\0\0\0'],
    ['garbage', 'ÿØÿà\u0001\u0002 garbage }{][)(<>'.repeat(50)], ['2 MB of one letter', 'A'.repeat(2_000_000)],
    ['json null', 'null'], ['json array', '[]'], ['json object', '{}'], ['json number', '1e309'],
    ['20000 open brackets', '['.repeat(20_000)], ['5000 nested objects', '{"a":'.repeat(5000) + '1' + '}'.repeat(5000)],
  ]
  for (const f of [0.1, 0.33, 0.5, 0.77, 0.95]) cases.push([`cut at ${Math.round(f * 100)}%`, seed.slice(0, Math.floor(seed.length * f))])
  if (json) {
    const parsed = JSON.parse(seed) as unknown
    for (const n of JSON_NUMBERS) {
      const swap = (v: unknown): unknown => typeof v === 'number' ? n : Array.isArray(v) ? v.map(swap)
        : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, swap(x)])) : v
      cases.push([`every number ${n}`, JSON.stringify(swap(parsed)).replace(/null/g, String(n))])
    }
  } else {
    for (const n of NUMBERS) cases.push([`every number ${n}`, seed.replace(/(?<![A-Za-z_$#"])-?\d+(\.\d+)?(e-?\d+)?/gi, n)])
  }
  cases.push(['seed x50', seed.repeat(50)])
  return cases.map(([k, v]) => [k, k === 'garbage' ? latin1(v) : enc(v)])
}

function bytesCases(seed: Uint8Array): Array<[string, Uint8Array]> {
  const random = new Uint8Array(4096)
  let s = 1
  for (let i = 0; i < random.length; i++) { s = (s * 1103515245 + 12345) & 0x7fffffff; random[i] = s & 255 }
  const cases: Array<[string, Uint8Array]> = [['empty', new Uint8Array(0)], ['one byte', new Uint8Array([0])], ['random bytes', random]]
  for (const f of [0.1, 0.5, 0.9]) cases.push([`cut at ${Math.round(f * 100)}%`, seed.slice(0, Math.floor(seed.length * f))])
  return cases
}

function binaryStl(count: number, corner: number | null): Uint8Array {
  const buf = new ArrayBuffer(84 + 50)
  const view = new DataView(buf)
  view.setUint32(80, count, true)
  for (let k = 0; k < 12; k++) view.setFloat32(84 + k * 4, corner ?? k, true)
  return new Uint8Array(buf)
}

function png(w: number, h: number): Uint8Array {
  const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
  const crc = (b: Uint8Array) => { let c = 0xffffffff; for (const x of b) c = table[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length)
    const v = new DataView(out.buffer)
    v.setUint32(0, data.length)
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i)
    out.set(data, 8)
    v.setUint32(8 + data.length, crc(out.subarray(4, 8 + data.length)))
    return out
  }
  const ihdr = new Uint8Array(13)
  const iv = new DataView(ihdr.buffer)
  iv.setUint32(0, w); iv.setUint32(4, h); ihdr[8] = 8; ihdr[9] = 0
  const raw = new Uint8Array(h * (w + 1))
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw[y * (w + 1) + 1 + x] = x > 4 && x < 12 && y > 4 && y < 12 ? 0 : 255
  const parts = [Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', new Uint8Array(0))]
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of parts) { out.set(p, o); o += p.length }
  return out
}

const SEEDS = {
  dxf: `0\nSECTION\n2\nHEADER\n9\n$INSUNITS\n70\n4\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n0\nLINE\n8\n0\n10\n0\n20\n0\n11\n10\n21\n0\n0\nCIRCLE\n8\n0\n10\n5\n20\n5\n40\n2\n0\nARC\n8\n0\n10\n5\n20\n5\n40\n3\n50\n0\n51\n90\n0\nLWPOLYLINE\n8\n0\n90\n3\n70\n1\n10\n0\n20\n0\n42\n0.5\n10\n4\n20\n0\n10\n4\n20\n4\n0\nSPLINE\n8\n0\n71\n3\n72\n8\n73\n4\n40\n0\n40\n0\n40\n0\n40\n0\n40\n1\n40\n1\n40\n1\n40\n1\n10\n0\n20\n0\n10\n1\n20\n2\n10\n2\n20\n2\n10\n3\n20\n0\n0\nELLIPSE\n8\n0\n10\n0\n20\n0\n11\n5\n21\n0\n40\n0.5\n41\n0\n42\n6.283\n0\nENDSEC\n0\nEOF\n`,
  svg: `<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="100mm" viewBox="0 0 100 100"><g transform="translate(1,2) scale(2)"><rect x="1" y="1" width="10" height="10" rx="2"/><circle cx="50" cy="50" r="10"/><ellipse cx="20" cy="20" rx="5" ry="3"/><path d="M10 10 L 20 20 A 5 5 0 0 1 30 30 C 1 2 3 4 5 6 Q 1 1 2 2 Z"/><polygon points="0,0 10,0 10,10"/><polyline points="0,0 5,5 10,0"/><line x1="0" y1="0" x2="5" y2="5"/></g></svg>`,
  obj: `v 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nvn 0 0 1\nf 1//1 2//1 3//1 4//1\n`,
  stl: `solid t\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid t\n`,
  step: `ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('x'),'2;1');\nFILE_NAME('a','2024',('b'),('c'),'CAD 2020','d','');\nFILE_SCHEMA(('AUTOMOTIVE_DESIGN'));\nENDSEC;\nDATA;\n#1=COLOUR_RGB('',0.5,0.25,1.);\n#2=FILL_AREA_STYLE_COLOUR('',#1);\nENDSEC;\nEND-ISO-10303-21;\n`,
  iges: 'S      1\nG      1\nT0000001\n',
  gcode: `G21 G90 G17\nG54\nT1 M6\nS10000 M3\nG0 X0 Y0 Z5\nG1 Z-1 F300\nG2 X10 Y0 I5 J0 F600\nG3 X0 Y0 R5\nG4 P0.5\nG81 X1 Y1 Z-2 R1 F100\nG80\nM5\nM30\n`,
  tools: JSON.stringify({ data: [{ type: 'flat end mill', unit: 'millimeters', description: 'EM6', guid: 'a', geometry: { DC: 6, LCF: 20, OAL: 50, SFDM: 6, NOF: 2 }, 'post-process': { number: 1 }, 'start-values': { presets: [{ n: 10000, v_f: 1000, v_f_plunge: 300 }] } }] }),
  pp: `POST_NAME = "Test (*.tap)"\nFILE_EXTENSION = "tap"\nUNITS = MM\nLINE_NUMBER_INCREMENT = 10\nbegin HEADER\n"G90 G21"\nbegin RAPID_MOVE\n"G0 [X] [Y] [Z]"\nbegin FEED_MOVE\n"G1 [X] [Y] [Z] [F]"\nbegin FOOTER\n"M30"\n`,
  cps: 'description = "x";\nextension = "nc";\nfunction onOpen(){ writeln("G90"); }\n',
  lienpost: '{"id":"a","label":"A","dialect":"grbl"}',
  pro: `[Axissettings]\nAxisstepsX=320\nAxisstepsY=320\nAxisstepsZ=320\nAccelX=100\nVelX=3000\nSoftlimitminX=-10\nSoftlimitmaxX=500\n[Defaultsettings]\nUnits=mm\n`,
  shop: readFileSync('src/ui2/shop-library/starter/starter-vise.workholding.json', 'utf8'),
  probe: exportRoutines(FACTORY_PROBE_ROUTINES.slice(0, 2), { now: '2026-11-25T00:00:00Z' } as never),
  userData: '{"format":"liencam-shop-data","version":1,"content":{"manifest":[]}}',
  project: readFileSync('src/tests/fixtures/WO-3102/clamp-study.camproject', 'utf8'),
  font: readFileSync('node_modules/three/examples/fonts/helvetiker_regular.typeface.json', 'utf8'),
}

// ─── the importers ──────────────────────────────────────────────────────────

const deps = { importBrepGeometry: async () => {}, addGeometry: (g: import('../../types').ImportedGeometry) => { useCamStore.getState().addGeometry(g); added = g } }
let added: unknown = null
const viaPartImport = (ext: string) => async (bytes: Uint8Array) => {
  added = null
  await importGeometryFile(new File([bytes as BlobPart], `part.${ext}`), deps)
  return added
}
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes)
const toolStore = () => {
  const s = useCamStore.getState()
  return { addTool: s.addTool, addHolder: s.addHolder, addToolLibrary: s.addToolLibrary, addConsoleEvent: s.addConsoleEvent, state: useCamStore.getState } as never
}
const gcodeOptions = { dialect: 'uccnc' as const, sessionWcs: 'G54' as const, initialPosition: { x: 0, y: 0, z: 0 } }

interface Importer {
  name: string
  /** The picker extensions this importer reads. */
  reads: readonly string[]
  cases: Array<[string, Uint8Array]>
  run: (bytes: Uint8Array) => Promise<unknown> | unknown
  /** What in an accepted result must be a number (default: all of it). */
  accepted?: (value: unknown) => string | null
}

const IMPORTERS: Importer[] = [
  { name: 'tool table columns', reads: ['.csv', '.tsv', 'text/csv'],
    cases: [['invalid diameter', enc('Name,Diameter (mm)\nCutter,NaN\n')]],
    run: bytes => {
      const [head = [], ...rows] = parseCsv(text(bytes))
      const mapping = guessMapping(head)
      return buildToolsFromCsv(rows, mapping, detectCsvUnits(head, mapping) ?? 'mm', undefined)
    } },
  { name: 'DXF part', reads: ['.dxf'], cases: textCases(SEEDS.dxf, false), run: viaPartImport('dxf') },
  { name: 'SVG part', reads: ['.svg'], cases: textCases(SEEDS.svg, false), run: viaPartImport('svg') },
  { name: 'OBJ part', reads: ['.obj'], cases: textCases(SEEDS.obj, false), run: viaPartImport('obj') },
  { name: 'STL part', reads: ['.stl'], cases: [...textCases(SEEDS.stl, false), ...bytesCases(binaryStl(1, null)),
    ['binary, 4 billion triangles', binaryStl(0xffffffff, null)], ['binary, count past the end', binaryStl(5, null)],
    ['binary, NaN corners', binaryStl(1, NaN)], ['binary, Infinity corners', binaryStl(1, Infinity)], ['binary, no triangles', binaryStl(0, null)]],
  run: viaPartImport('stl') },
  { name: 'STL as a model body', reads: ['.stl'], cases: [...textCases(SEEDS.stl, false), ...bytesCases(binaryStl(1, null)), ['binary, NaN corners', binaryStl(1, NaN)]],
    run: bytes => stlBytesAsStep(bytes.slice().buffer, 'part'), accepted: () => null },
  { name: 'DXF into a sketch', reads: ['.dxf'], cases: textCases(SEEDS.dxf, false), run: bytes => importDrawingIntoSketch(text(bytes), 'dxf') },
  { name: 'SVG into a sketch', reads: ['.svg'], cases: textCases(SEEDS.svg, false), run: bytes => importDrawingIntoSketch(text(bytes), 'svg') },
  { name: 'STEP header', reads: ['.step', '.stp'], cases: textCases(SEEDS.step, false), run: bytes => readStepExporterUp(bytes) },
  { name: 'STEP colours', reads: ['.step', '.stp'], cases: textCases(SEEDS.step, false), run: bytes => readStepPresentationColors(bytes.slice().buffer) },
  { name: 'IGES end check', reads: ['.igs', '.iges'], cases: textCases(SEEDS.iges, false), run: bytes => igesEndSectionPresent(bytes.slice().buffer) },
  { name: 'picture to trace', reads: ['.png', '.jpg', '.jpeg', 'image/png', 'image/jpeg'], cases: [...bytesCases(png(16, 16)), ['huge size header', png(0x7fffffff, 1).slice(0, 33)]],
    run: bytes => decodeRaster(new File([bytes as BlobPart], 'picture.png')) },
  { name: 'picture for relief', reads: ['.png', '.jpg', '.jpeg', 'image/png', 'image/jpeg', 'image/webp', 'image/bmp'], cases: bytesCases(png(16, 16)),
    run: bytes => decodePicture(bytes, 'image/png') },
  { name: 'G-code program', reads: ['.nc', '.gcode', '.ngc', '.tap', '.txt'], cases: textCases(SEEDS.gcode, false), run: bytes => readGcodeProgram(text(bytes), gcodeOptions) },
  { name: 'G-code preview', reads: ['.nc', '.gcode', '.ngc', '.tap', '.txt'], cases: textCases(SEEDS.gcode, false),
    run: bytes => parseGcode(text(bytes)), accepted: v => nonFinitePath((v as { segments: unknown }).segments) },
  { name: 'G-code program context', reads: ['.nc', '.gcode', '.ngc', '.tap', '.txt'], cases: textCases(SEEDS.gcode, false), run: bytes => importProgramContextFromGcode(text(bytes)) },
  { name: 'tool library', reads: ['.json', '.tools'], cases: [...textCases(SEEDS.tools, true), ...bytesCases(enc(SEEDS.tools)), ['damaged zip', Uint8Array.from([0x50, 0x4b, 3, 4, 9, 9, 9, 9])]],
    run: bytes => importToolBytes(bytes, 'library.json', 'all', toolStore(), ((k: string) => k) as never) },
  { name: '.pp post', reads: ['.pp'], cases: textCases(SEEDS.pp, false), run: bytes => post.importPostFile(text(bytes), 'post.pp') },
  { name: 'CPS post', reads: ['.cps', '.scpost', '.pst'], cases: textCases(SEEDS.cps, false), run: bytes => post.importPostFile(text(bytes), 'post.cps') },
  { name: 'LienCAM post', reads: ['.json', '.lienpost.json'], cases: textCases(SEEDS.lienpost, true), run: bytes => post.importPostFile(text(bytes), 'post.lienpost.json') },
  { name: 'UCCNC profile', reads: ['.pro'], cases: textCases(SEEDS.pro, false), run: bytes => importUccncProfile(text(bytes)) },
  { name: 'vise or clamp file', reads: ['.json'], cases: textCases(SEEDS.shop, true), run: bytes => addShopItemFromText(text(bytes)) },
  { name: 'vise into the project', reads: ['.json'], cases: textCases(SEEDS.shop, true), run: bytes => useCamStore.getState().importWorkholdingFile(text(bytes)) },
  { name: 'probe routines', reads: ['.json', '.liencam-probe.json'], cases: textCases(SEEDS.probe, true), run: bytes => useProbeRoutineStore.getState().importFromText(text(bytes), 'routines.json', 'ask') },
  { name: 'shop data backup', reads: ['.json'], cases: textCases(SEEDS.userData, true), run: bytes => previewShopDataRestore(text(bytes)) },
  { name: 'project file', reads: ['.json', '.camproject'], cases: textCases(SEEDS.project, true),
    run: async bytes => { const s = useCamStore.getState(); await s.loadProjectFromFile(text(bytes), s.beginProjectOpen()); return null } },
  { name: 'font (typeface)', reads: ['.json'], cases: textCases(SEEDS.font, true), run: bytes => importFontFile(new File([bytes as BlobPart], 'font.json')) },
  { name: 'font (TrueType)', reads: ['.ttf', '.otf'], cases: [...textCases(SEEDS.font, false).slice(0, 11), ...bytesCases(enc('\0\x01\0\0' + 'x'.repeat(200)))],
    run: bytes => importFontFile(new File([bytes as BlobPart], 'font.ttf')) },
]

/** Picker extensions that are attached to a problem report as they are, never read. */
const ATTACHED_NOT_READ = new Set(['.cnc', 'application/json'])

function pickerExtensions(): Map<string, string> {
  const found = new Map<string, string>()
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name)
      if (statSync(path).isDirectory()) { walk(path); continue }
      if (!/\.(tsx?|mts)$/.test(name)) continue
      const source = readFileSync(path, 'utf8')
      const lists = [...source.matchAll(/accept=["']([^"']+)["']/g), ...source.matchAll(/['"]((?:\.[a-z0-9.-]+|image\/[a-z]+|application\/json)(?:,(?:\.[a-z0-9.-]+|image\/[a-z]+|application\/json))+)['"]/gi)]
      for (const m of lists) for (const ext of m[1].split(',')) found.set(ext.trim().toLowerCase(), path)
    }
  }
  walk('src/components')
  walk('src/ui2')
  return found
}

describe('P11-1 every file picker reads through an importer in this sweep', () => {
  it('covers every extension the app offers', () => {
    const covered = new Set(IMPORTERS.flatMap(i => i.reads))
    const missing = [...pickerExtensions()].filter(([ext]) => !covered.has(ext) && !ATTACHED_NOT_READ.has(ext))
    expect(missing.map(([ext, file]) => `${ext} (${file})`)).toEqual([])
    expect(pickerExtensions().size).toBeGreaterThan(20)
  })
})

describe.each(IMPORTERS)('P11-1 importer: $name', (importer) => {
  it.each(importer.cases)('%s: finishes and refuses in plain words', async (_label, bytes) => {
    const a = await answer(() => importer.run(bytes))
    expect(problems(a, importer.accepted)).toEqual([])
  })
})

// ─── the post-processors ────────────────────────────────────────────────────

const vendor = post.importPostFile(SEEDS.pp, 'post.pp')
const DIALECTS: PostConfig[] = [...post.BUILT_IN_DIALECTS, ...(vendor.ok ? [vendor.config] : [])]

type Corrupt = (p: PostOperation, input: PostInput) => void
const POST_CASES: Array<[string, Corrupt]> = [['nothing wrong', () => {}]]
for (const n of [NaN, Infinity, -Infinity, -1, 0, 1e9, -1e9, 1e-12]) {
  POST_CASES.push(
    [`feed ${n}`, p => { p.moves[1].feed = n }],
    [`plunge feed ${n}`, p => { p.feeds = { ...p.feeds, plungeRate: n }; p.moves[1] = move({ z: -1 }) }],
    [`spindle ${n}`, p => { p.spindle.rpm = n }],
    [`X ${n}`, p => { p.moves[1].x = n }],
    [`tool number ${n}`, p => { p.tool.toolNumber = n }],
    [`tool diameter ${n}`, p => { p.tool.diameter = n }],
    [`dwell ${n}`, p => { p.moves[1].dwellMs = n }],
    [`arc radius ${n}`, p => { p.moves[1] = move({ type: 'arc_cw', x: 1, y: 0, cx: 0.5 + n, cy: 0, feed: 100 }) }],
    [`peck ${n}`, p => { p.op.type = 'drill'; p.op.params = { cycleType: 'peck', peckDepth: n } }],
    [`work offset ${n}`, (_p, i) => { i.setup.wcs.origin = { x: n, y: n, z: n } }],
  )
}
POST_CASES.push(
  ['tool number 2.5', p => { p.tool.toolNumber = 2.5 }],
  ['no moves', p => { p.moves = [] }], ['one move', p => { p.moves = [p.moves[0]] }],
  ['no operations', (_p, i) => { i.setup.operations = [] }],
  ['a move with no X', p => { delete (p.moves[1] as Partial<ToolpathMove>).x }],
  ['an arc onto its own start', p => { p.moves[1] = move({ type: 'arc_cw', x: 0, y: 0, cx: 0, cy: 0, feed: 100 }) }],
  ['an arc with no centre', p => { p.moves[1] = move({ type: 'arc_cw', x: 1, y: 1, feed: 100 }); delete (p.moves[1] as Partial<ToolpathMove>).cx }],
  ['names with brackets and new lines', p => { p.op.name = '(evil) ; M30\nG0 X0'; p.tool.name = 'EM\nM30' }],
  ['200 000 moves', p => { p.moves = [move({ type: 'rapid', z: 10 }), ...Array.from({ length: 200_000 }, (_, k) => move({ x: k % 100, y: (k * 7) % 50, z: -1, feed: 500 }))] }],
  ['500 operations', (p, i) => { i.setup.operations = Array.from({ length: 500 }, (_, k) => ({ ...p, op: { ...p.op, id: `op${k}` } })) }],
)
// A later move whose own feed is unusable writes no F word: it must not run at
// the previous move's F (review of P11-1: a -1 plunge plunged at F200).
for (const n of [NaN, -1, 0]) {
  const laterPlunge = (p: PostOperation) => {
    p.feeds = { ...p.feeds, plungeRate: n }
    p.moves = [move({ type: 'rapid', z: 10 }), move({ x: 10, z: 10, feed: 200 }), move({ x: 10, z: -1, role: 'plunge' })]
  }
  POST_CASES.push(
    [`later plunge, plunge rate ${n}`, laterPlunge],
    [`second operation's later plunge, plunge rate ${n}`, (p, i) => {
      const second: PostOperation = { ...structuredClone(p), op: { ...p.op, id: 'op-2', name: 'Pocket 2' } }
      laterPlunge(second)
      i.setup.operations = [p, second]
    }],
  )
}

/** Feed moves of an operation with an unusable rate that carry no usable feed
 *  of their own: posted, they would silently run at the previous move's F. */
function silentFeeds(input: PostInput): string[] {
  return input.setup.operations.flatMap(({ op, feeds, moves }) => {
    const badRate = [feeds.feedRate, feeds.plungeRate, feeds.rampRate, feeds.leadInRate, feeds.leadOutRate].some(r => !(Number.isFinite(r) && r > 0))
    return badRate ? moves.filter(m => m.type !== 'rapid' && !(Number(resolveMoveFeedrate(m, feeds)) > 0)).map(m => `${op.name}: ${m.role ?? 'cut'} move`) : []
  })
}

/** Words in posted code (comments removed) that no controller can run. */
function unrunnableWords(gcode: string): string[] {
  const bad: string[] = []
  for (const line of gcode.split('\n')) {
    const code = line.replace(/\([^)]*\)/g, '').split(';')[0]
    if (/NaN|Infinity|undefined|null|\[object/i.test(code)) bad.push(line)
    else if (/F\s*(?:-|0*(?:\.0*)?(?![\d.]))/i.test(code)) bad.push(line)
    else if (/S\s*-/i.test(code) || /[TH]\s*-/i.test(code)) bad.push(line)
  }
  return bad
}

describe.each(DIALECTS.map(d => [d.id, d] as const))('P11-1 post-processor: %s', (_id, config) => {
  it.each(POST_CASES)('%s: posts runnable code or refuses in plain words', (_label, corrupt) => {
    const tool = makeTool()
    const op = makeOp({ name: 'Pocket 1', toolpathMoves: [] })
    const posted: PostOperation = {
      op, tool, feeds: resolveFeedrates(tool, undefined, 5000), spindle: { rpm: 12000, dir: 'cw' }, coolant: 'none',
      moves: [move({ type: 'rapid', z: 10 }), move({ x: 10, feed: 200 }), move({ x: 10, y: 10, feed: 200 })],
    }
    const input: PostInput = { machine: makeMachine(), setup: { wcs: makeWcs(), operations: [posted] } }
    corrupt(posted, input)
    for (const run of [() => post.postProgram(input, { ...config }), () => post.postCombined([input], { ...config }, { pauseBetweenSetups: false })]) {
      const result = run()
      if (result.ok) expect(unrunnableWords(result.gcode)).toEqual([])
      if (result.ok) expect(silentFeeds(input)).toEqual([])
      else expect(result.gcode).toBe('')
      const raw = result.diagnostics.filter(d => d.level === 'error' && RAW_ERROR.test(d.message.replace(/value NaN is not a finite number/, '')))
      expect(raw.map(d => d.message)).toEqual([])
    }
  })
})

// Positive controls: what a controller can run must still post or import.
describe('P11-1 usable input is not refused', () => {
  const posted = (): PostInput => {
    const tool = makeTool()
    return { machine: makeMachine(), setup: { wcs: makeWcs(), operations: [{
      op: makeOp({ name: 'Pocket 1', toolpathMoves: [] }), tool, feeds: resolveFeedrates(tool, undefined, 5000),
      spindle: { rpm: 12000, dir: 'cw' }, coolant: 'none',
      moves: [move({ type: 'rapid', z: 10 }), move({ x: 10, feed: 200 }), move({ x: 10, y: 10, feed: 200 })],
    }] } }
  }
  it('a LinuxCNC named parameter called f0 or s_1 is not a feed or spindle word', () => {
    const config = { ...post.LINUXCNC_CONFIG, framing: { ...post.LINUXCNC_CONFIG.framing,
      programStart: [...post.LINUXCNC_CONFIG.framing.programStart, '#<f0> = 200', '#<s_1> = [#<f0> * -1]'] } }
    const result = post.postProgram(posted(), config)
    expect(result.diagnostics.filter(d => d.level === 'error')).toEqual([])
    expect(result.gcode).toContain('#<f0> = 200')
  })
  it('a real F0, F-1 and S-1 in the same framing are still refused', () => {
    for (const word of ['G1 F0', 'G1 F-1', 'S-1 M3']) {
      const config = { ...post.LINUXCNC_CONFIG, framing: { ...post.LINUXCNC_CONFIG.framing,
        programStart: [...post.LINUXCNC_CONFIG.framing.programStart, word] } }
      expect(post.postProgram(posted(), config).ok).toBe(false)
    }
  })
  it('an unused bad rate is not refused when every move carries its own feed', () => {
    const input = posted()
    input.setup.operations[0].feeds = { ...input.setup.operations[0].feeds, plungeRate: -1 }
    expect(post.postProgram(input, post.UCCNC_CONFIG).ok).toBe(true)
  })

  const facet = (corner: string) => `solid t\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\n${corner}\nvertex 0 1 0\nendloop\nendfacet\nendsolid t\n`
  it('a text STL triangle imports; one unreadable or missing corner is refused', async () => {
    // A project opened earlier in this sweep has named stocks, so a new part
    // would wait on the which-stock question; start from an empty project.
    useCamStore.getState().newProject()
    expect(await viaPartImport('stl')(enc(facet('vertex 1 0 0')))).toBeTruthy()
    for (const corner of ['vertex NaN 0 0', 'vertex 1 0', 'vertex x 0 0', '', 'vertex 1 0 0\nvertex 2 2 2']) {
      const a = await answer(() => viaPartImport('stl')(enc(facet(corner))))
      expect((a.error as Error | undefined)?.message, corner).toMatch(/^the file|^corner|^facet/)
      expect(problems(a, undefined)).toEqual([])
    }
  })
})
