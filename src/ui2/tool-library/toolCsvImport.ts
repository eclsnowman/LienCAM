// P10-11: reading a tool CSV whose columns are not ours. The file is parsed to rows, each column is
// matched to a tool field (guessed from the header, changeable by the operator), and the matched rows
// become tools. Nothing here touches the store: the caller adds the tools, so existing tools are
// never replaced.
import type { Tool, ToolMaterial, ToolType } from '../../types'
import type { SpindleRangeMachine } from '../../lib/machine/spindleRange'
import { blankTool } from './model'
import { validateToolGeometry, type RecordDiagnostic } from '../../lib/tool/toolValidation'

export type ToolCsvField =
  | 'name' | 'type' | 'diameter' | 'flutes' | 'fluteLength' | 'shankDiameter' | 'overallLength' | 'cornerRadius'
  | 'material' | 'toolNumber' | 'vendor' | 'productId' | 'notes'
  | 'rpm' | 'feed' | 'plunge' | 'depthOfCut' | 'stepover' | 'holder'

export const TOOL_CSV_FIELDS: readonly ToolCsvField[] = [
  'name', 'type', 'diameter', 'flutes', 'fluteLength', 'shankDiameter', 'overallLength', 'cornerRadius',
  'material', 'toolNumber', 'vendor', 'productId', 'notes', 'rpm', 'feed', 'plunge', 'depthOfCut', 'stepover', 'holder',
]

/** Lengths and feeds are mm and mm/min, or inches and in/min. */
export type CsvUnits = 'mm' | 'inch'
/** One entry per CSV column: the field it feeds, or null to ignore the column. */
export type ToolCsvMapping = readonly (ToolCsvField | null)[]

/** Split CSV text into rows (quotes, doubled quotes, embedded line breaks, a BOM, ; or tab delimiters). */
export function parseCsv(text: string): string[][] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  const first = src.split(/\r\n|\r|\n/, 1)[0] ?? ''
  const count = (c: string) => first.split(c).length - 1
  const delim = [',', ';', '\t'].reduce((best, c) => (count(c) > count(best) ? c : best), ',')
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < src.length; i++) {
    const c = src[i]
    if (quoted) {
      if (c === '"') { if (src[i + 1] === '"') { cell += '"'; i++ } else quoted = false } else cell += c
    } else if (c === '"') quoted = true
    else if (c === delim) { row.push(cell); cell = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++
      row.push(cell); cell = ''
      rows.push(row); row = []
    } else cell += c
  }
  if (cell !== '' || row.length > 0) { row.push(cell); rows.push(row) }
  return rows.filter(r => r.some(v => v.trim() !== ''))
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '')

// Header words that mean each field, most specific first. Compared after removing case and punctuation.
const HEADER_WORDS: ReadonlyArray<readonly [ToolCsvField, readonly string[]]> = [
  ['fluteLength', ['flutelength', 'flutelen', 'cuttinglength', 'lengthofcut', 'loc', 'cutlength']],
  ['shankDiameter', ['shankdiameter', 'shankdia', 'shank', 'shankd']],
  ['overallLength', ['overalllength', 'oal', 'totallength', 'toollength', 'length']],
  // "Radius" is left unmatched on purpose: files often mean half the diameter, not a corner radius.
  ['cornerRadius', ['cornerradius', 'cornerrad']],
  ['diameter', ['diametermm', 'diameter', 'dia', 'cutterdiameter', 'cutterdia', 'd', 'size']],
  ['flutes', ['flutes', 'numberofflutes', 'flutecount', 'teeth', 'numflutes', 'nflutes', 'z']],
  ['toolNumber', ['toolnumber', 'toolno', 'tool', 'tnumber', 'tnum', 'pocket', 'slot', 'number', 'no', 't']],
  ['name', ['name', 'cutter', 'toolname', 'description', 'desc', 'title']],
  ['type', ['type', 'tooltype', 'kind', 'style', 'cuttertype']],
  ['material', ['material', 'toolmaterial', 'substrate']],
  ['vendor', ['vendor', 'manufacturer', 'brand', 'make', 'supplier']],
  ['productId', ['productid', 'partnumber', 'partno', 'sku', 'productcode', 'itemnumber']],
  // A bare "Speed" or "Cutting speed" is left unmatched on purpose: it is usually surface feet per minute, not RPM.
  ['rpm', ['rpm', 'spindlespeed', 'spindle', 'rpms']],
  ['plunge', ['plungemmmin', 'plungerate', 'plungefeed', 'plunge']],
  ['feed', ['ipm', 'mmmin', 'feedmmmin', 'feedrate', 'feed', 'cuttingfeed', 'fr']],
  ['depthOfCut', ['depthofcutmm', 'depthofcut', 'doc', 'stepdown', 'axialdepth', 'depth']],
  ['stepover', ['stepovermm', 'stepover', 'woc', 'radialdepth', 'widthofcut']],
  ['holder', ['holder', 'toolholder', 'collet']],
  ['notes', ['notes', 'note', 'comment', 'comments', 'remarks']],
]

/** Guess the field of each header. A field is given to at most one column; a column nothing fits is ignored. */
export function guessMapping(headers: readonly string[]): ToolCsvMapping {
  const used = new Set<ToolCsvField>()
  const out: (ToolCsvField | null)[] = headers.map(() => null)
  // an exact word beats a partial one: pass 1 exact, pass 2 the header containing a long word
  const pick = (exact: boolean) => headers.forEach((h, i) => {
    if (out[i] !== null) return
    const n = norm(h.replace(/[([].*?[)\]]/g, ''))
    if (n === '') return
    // "Speed (RPM)" says what it is in the brackets; a bare "Speed" does not.
    if ((n === 'speed' || n === 'cuttingspeed') && /rpm/i.test(h)) { if (!used.has('rpm')) { out[i] = 'rpm'; used.add('rpm') } return }
    for (const [field, words] of HEADER_WORDS) {
      if (used.has(field)) continue
      if (words.some(w => (exact ? n === w : w.length >= 5 && n.includes(w)))) { out[i] = field; used.add(field); return }
    }
  })
  pick(true)
  pick(false)
  return out
}

const TYPE_WORDS: ReadonlyArray<readonly [ToolType, readonly string[]]> = [
  ['ball_end_mill', ['ball', 'ballnose', 'ballendmill']],
  ['bull_nose', ['bull', 'bullnose', 'cornerradius']],
  ['flat_end_mill', ['flat', 'flatendmill', 'endmill', 'squareendmill', 'square', 'upcut', 'downcut', 'compression']],
  ['v_bit', ['vbit', 'v', 'engraving', 'engraver']],
  ['spot_drill', ['spotdrill', 'spot']],
  ['center_drill', ['centerdrill', 'centredrill']],
  ['drill', ['drill', 'twistdrill']],
  ['thread_mill', ['threadmill', 'thread']],
  ['face_mill', ['facemill', 'face', 'fly', 'flycutter']],
  ['tap', ['tap']],
  ['boring_bar', ['boringbar', 'boring']],
  ['chamfer_mill', ['chamfermill', 'chamfer']],
  ['tapered_endmill', ['taperedendmill', 'tapered', 'taper']],
  ['countersink', ['countersink']],
  ['reamer', ['reamer']],
  ['dovetail_mill', ['dovetail', 'dovetailmill']],
  ['slitting_saw', ['slittingsaw', 'saw']],
  ['lollipop_mill', ['lollipop', 'lollipopmill']],
  ['probe', ['probe']],
]
const TYPE_MAP: Record<string, ToolType> = Object.fromEntries(
  TYPE_WORDS.flatMap(([type, words]) => [[type, type], ...words.map(w => [w, type] as const)]),
)

const MATERIALS: Record<string, ToolMaterial> = {
  carbide: 'carbide', solidcarbide: 'carbide', tungstencarbide: 'carbide', hss: 'hss', highspeedsteel: 'hss',
  cobalt: 'cobalt', hssco: 'cobalt', ceramic: 'ceramic', diamond: 'diamond_coated', diamondcoated: 'diamond_coated', pcd: 'diamond_coated',
}

/** A number from a cell: "6", "6.35", "6,35", "1/4" and "0.25 in" read; anything else is not a number. */
export function cellNumber(raw: string): number | undefined {
  const s = raw.trim().replace(/(mm|in|inch|"|rpm)$/i, '').trim()
  if (s === '') return undefined
  const frac = /^(\d+)\s+(\d+)\/(\d+)$|^(\d+)\/(\d+)$/.exec(s)
  if (frac) {
    const [, w, n1, d1, n2, d2] = frac
    const d = Number(d1 ?? d2)
    return d === 0 ? undefined : Number(w ?? 0) + Number(n1 ?? n2) / d
  }
  const v = Number(/^-?\d+,\d+$/.test(s) ? s.replace(',', '.') : s)
  return Number.isFinite(v) ? v : undefined
}

/** The units the headers of the length and feed columns name: "Dia (in)", "Feed in/min", "IPM" read inch, "(mm)" and
 *  "mm/min" read mm. Mixed or silent headers give undefined, so the operator picks. */
export function detectCsvUnits(headers: readonly string[], mapping: ToolCsvMapping): CsvUnits | undefined {
  const found = new Set<CsvUnits>()
  headers.forEach((h, i) => {
    const f = mapping[i]
    if (f === null || f === undefined || ['name', 'type', 'flutes', 'material', 'toolNumber', 'vendor', 'productId', 'notes', 'rpm', 'holder'].includes(f)) return
    const t = h.toLowerCase()
    if (/(\(|\[|\b)(in|inch|inches|ipm)(\)|\]|\b|\/)|"/.test(t) || /\b(in|inch|inches)\s*\/\s*min/.test(t)) found.add('inch')
    if (/\bmm\b|mm\s*\/\s*min|mmpm/.test(t)) found.add('mm')
  })
  return found.size === 1 ? [...found][0] : undefined
}

export interface ToolCsvResult {
  readonly tools: Tool[]
  /** Holder names the rows asked for, by tool id, for the caller to look up (holders are never made here). */
  readonly holderNames: ReadonlyMap<string, string>
  /** One per skipped row: `row` is its line in the file (the header is line 1). */
  readonly diagnostics: (RecordDiagnostic & { readonly row: number })[]
  /** The type texts that matched no known type, one each. Those tools import as flat end mills with
   *  `declaredTypeRaw` set to what the file said, so the library can flag them. */
  readonly unknownTypes: readonly string[]
}

const MM_PER_IN = 25.4

/** Turn the data rows (header row excluded) into tools through the column mapping. */
export function buildToolsFromCsv(
  rows: readonly (readonly string[])[], mapping: ToolCsvMapping, units: CsvUnits, libraryId: string | undefined, machine?: SpindleRangeMachine,
): ToolCsvResult {
  const len = units === 'inch' ? MM_PER_IN : 1
  const tools: Tool[] = []
  const holderNames = new Map<string, string>()
  const diagnostics: (RecordDiagnostic & { row: number })[] = []
  const unknown = new Set<string>()
  const col = (f: ToolCsvField) => mapping.indexOf(f)
  const idx = Object.fromEntries(TOOL_CSV_FIELDS.map(f => [f, col(f)])) as Record<ToolCsvField, number>
  rows.forEach((row, n) => {
    const cell = (f: ToolCsvField) => (idx[f] >= 0 ? (row[idx[f]] ?? '').trim() : '')
    const label = cell('name') || `Row ${n + 2}`
    const num = (f: ToolCsvField, scale = 1): number | undefined => { const v = cellNumber(cell(f)); return v === undefined ? undefined : v * scale }
    const diameter = num('diameter', len)
    if (diameter === undefined) { diagnostics.push({ label, row: n + 2, reason: cell('diameter') === '' ? 'diameter is missing' : 'diameter is not a number' }); return }
    const t = blankTool(cell('name'), libraryId, machine)
    const fs = { ...t.feedsAndSpeeds.default }
    const typeText = cell('type')
    const known = TYPE_MAP[norm(typeText)]
    if (known) t.type = known
    else if (typeText !== '') { unknown.add(typeText); t.declaredTypeRaw = typeText }
    t.diameter = diameter
    t.shankDiameter = num('shankDiameter', len) ?? diameter
    t.fluteLength = num('fluteLength', len) ?? diameter * 3
    t.overallLength = num('overallLength', len) ?? Math.max(t.fluteLength * 2.5, diameter * 8)
    const corner = num('cornerRadius', len)
    if (corner !== undefined) t.cornerRadius = corner
    const flutes = num('flutes')
    if (flutes !== undefined && flutes >= 1) t.numberOfFlutes = Math.round(flutes)
    const toolNumber = num('toolNumber')
    if (toolNumber !== undefined && toolNumber >= 1) t.toolNumber = Math.round(toolNumber)
    const material = MATERIALS[norm(cell('material'))]
    if (material) t.material = material
    t.vendor = cell('vendor')
    t.productId = cell('productId')
    t.notes = cell('notes')
    if (t.name === '') t.name = `${t.type.replace(/_/g, ' ')} ${Math.round(diameter * 10) / 10}mm`
    const rpm = num('rpm'); if (rpm !== undefined && rpm > 0) fs.rpm = rpm
    const feed = num('feed', len); if (feed !== undefined && feed > 0) fs.feedRate = feed
    const plunge = num('plunge', len); if (plunge !== undefined && plunge > 0) fs.plungeRate = plunge
    const doc = num('depthOfCut', len); if (doc !== undefined && doc > 0) fs.depthOfCut = doc
    const step = num('stepover', len); if (step !== undefined && step >= 0) fs.stepover = step
    // cutting data the file did not give scales to the tool, as for a new tool of this size
    t.feedsAndSpeeds = { default: fs }
    const geometry = validateToolGeometry(t)
    if (!geometry.ok) { diagnostics.push({ label, row: n + 2, reason: geometry.reason }); return }
    if (cell('holder') !== '') holderNames.set(t.id, cell('holder'))
    tools.push(t)
  })
  return { tools, holderNames, diagnostics, unknownTypes: [...unknown] }
}
