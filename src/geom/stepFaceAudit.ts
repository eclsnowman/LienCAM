/**
 * P11-5 (WO-3512): STEP import names the faces it dropped.
 *
 * The kernel's STEP reader skips a face it cannot build (a surface reference
 * that is missing or is not a surface) and reports nothing: the body comes
 * back with fewer faces and an open shell. This reads the file text itself,
 * lists every face its shells use, and names the ones whose surface the
 * reader cannot have built. importStep compares that list with the faces it
 * actually kept and reports the gap by name.
 */

export interface StepFaceRef {
  /** STEP entity number, e.g. 73 for "#73=ADVANCED_FACE(...)". */
  id: number
  /** The face's own label in the file ('' when the exporter left it blank). */
  label: string
}

export interface BrokenStepFace extends StepFaceRef {
  /** Plain words: why the reader could not build this face. */
  why: string
}

export interface StepFaceAudit {
  /** Distinct faces used by the file's shells. */
  shellFaces: number
  /** Shell faces whose definition the reader cannot build, in file order. */
  broken: BrokenStepFace[]
}

const FACE_TYPES = new Set(['ADVANCED_FACE', 'FACE_SURFACE'])
const SHELL_TYPES = new Set(['CLOSED_SHELL', 'OPEN_SHELL'])

/** Split the DATA section into "#n=..." records, honouring quoted strings. */
function records(text: string): Map<number, string> {
  const out = new Map<number, string>()
  const start = text.search(/\bDATA\s*;/)
  if (start < 0) return out
  let from = text.indexOf(';', start) + 1
  let inStr = false
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i)
    if (c === 39 /* ' */) { inStr = !inStr; continue } // '' (escaped quote) toggles twice
    if (inStr || c !== 59 /* ; */) continue
    const cur = text.slice(from, i)
    from = i + 1
    const m = /^\s*#(\d+)\s*=\s*([\s\S]*)$/.exec(cur)
    if (m) out.set(Number(m[1]), m[2].replace(/\s+/g, ' ').trim())
    else if (/^\s*ENDSEC\s*$/.test(cur)) break
  }
  return out
}

/** Entity type names of one record: one for a plain entity, several for a
 *  complex "( A(...) B(...) )" one. */
function typesOf(body: string): string[] {
  const simple = /^([A-Z0-9_]+)\s*\(/.exec(body)
  if (simple) return [simple[1]]
  if (!body.startsWith('(')) return []
  return [...body.matchAll(/(?:^\(|\))\s*([A-Z0-9_]+)\s*\(/g)].map((m) => m[1])
}

/** Top-level arguments of a plain entity "TYPE(a,b,(c,d),...)". */
function args(body: string): string[] | undefined {
  const open = body.indexOf('(')
  if (open < 0 || !body.endsWith(')')) return undefined
  const inner = body.slice(open + 1, -1)
  const out: string[] = []
  let depth = 0
  let inStr = false
  let cur = ''
  for (const c of inner) {
    if (inStr) { cur += c; if (c === "'") inStr = false; continue }
    if (c === "'") { inStr = true; cur += c; continue }
    if (c === '(') depth++
    if (c === ')') depth--
    if (c === ',' && depth === 0) { out.push(cur.trim()); cur = ''; continue }
    cur += c
  }
  out.push(cur.trim())
  return depth === 0 && !inStr ? out : undefined
}

const ref = (arg: string | undefined): number | undefined => {
  const m = /^#(\d+)$/.exec(arg ?? '')
  return m ? Number(m[1]) : undefined
}

const SURFACE_TYPES = new Set([
  'PLANE', 'SURFACE', 'B_SPLINE_SURFACE_WITH_KNOTS',
  'SURFACE_OF_LINEAR_EXTRUSION', 'SURFACE_OF_REVOLUTION', 'SURFACE_REPLICA',
])
const isSurfaceType = (t: string): boolean => SURFACE_TYPES.has(t) || t.endsWith('_SURFACE')

export function auditStepFaces(text: string): StepFaceAudit {
  const recs = records(text)
  const faces: number[] = []
  const seen = new Set<number>()
  const addFace = (id: number | undefined): void => {
    if (id === undefined || seen.has(id)) return
    seen.add(id)
    const body = recs.get(id)
    // An ORIENTED_FACE wraps the real face: ORIENTED_FACE('',*,#face,.T.).
    if (body !== undefined && typesOf(body)[0] === 'ORIENTED_FACE') return addFace(ref(args(body)?.[2]))
    faces.push(id)
  }
  for (const body of recs.values()) {
    if (!SHELL_TYPES.has(typesOf(body)[0] ?? '')) continue
    const list = args(body)?.[1] ?? ''
    for (const m of list.matchAll(/#(\d+)/g)) addFace(Number(m[1]))
  }

  const broken: BrokenStepFace[] = []
  for (const id of faces) {
    const body = recs.get(id)
    if (body === undefined) {
      broken.push({ id, label: '', why: 'the shell lists it but the file never defines it' })
      continue
    }
    const type = typesOf(body)[0] ?? ''
    const a = args(body)
    const label = /^'((?:[^']|'')*)'$/.exec(a?.[0] ?? '')?.[1]?.replace(/''/g, "'") ?? ''
    if (!FACE_TYPES.has(type)) continue // other face kinds: the reader decides
    const surfId = ref(a?.[2])
    if (a === undefined || a.length !== 4 || surfId === undefined) {
      broken.push({ id, label, why: 'its line in the file cannot be read' })
      continue
    }
    const surf = recs.get(surfId)
    if (surf === undefined) {
      broken.push({ id, label, why: `its surface #${surfId} is missing from the file` })
      continue
    }
    const surfTypes = typesOf(surf)
    if (!surfTypes.some(isSurfaceType)) {
      broken.push({ id, label, why: `its surface #${surfId} is a ${surfTypes[0] ?? 'unreadable entry'}, not a surface` })
    }
  }
  return { shellFaces: faces.length, broken }
}

/** The plain sentence naming the faces an import lost, or undefined when it
 *  kept every face the file lists. `kept` is the face count of the bodies the
 *  import made. */
export function droppedFacesReason(audit: StepFaceAudit, kept: number, fileName = 'the STEP file'): string | undefined {
  const lost = audit.shellFaces - kept
  if (lost <= 0) return undefined
  const MAX_NAMED = 20
  const named = audit.broken.slice(0, Math.min(lost, MAX_NAMED)).map((f) =>
    `face #${f.id}${f.label ? ` "${f.label}"` : ''} (${f.why})`)
  const unnamed = lost - named.length
  const parts = [...named]
  if (unnamed > 0) parts.push(`${unnamed} more the reader could not build`)
  return `Import dropped ${lost} of ${audit.shellFaces} faces in ${fileName}: ${parts.join('; ')}. The body is open, so its volume and anything cut from it may be wrong.`
}
