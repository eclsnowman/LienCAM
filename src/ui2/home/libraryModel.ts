// Main Home's shared libraries (9-main-home.png note 3): blocks (counterbores, logos, slots) and
// project templates (machine + beds + stock), kept on this computer, plus the list of jobs whose
// model has autosaved changes that never reached their file. Pure: no store, no storage.
import type { Bed } from '../../types/beds'
import type { MachineConfig, Project, Setup, WCS } from '../../types'
import type { BlockDefinition, Sketch, SketchBlockEntity, SketchEntity } from '../../lib/sketch/types'
import { resolveBlockMembers } from '../../lib/sketch/blocks'
import type { JobSummary } from './tabHomeModel'

type Vec2 = { x: number; y: number }

// ---- Block library ---------------------------------------------------------------------------

/** A block kept in the library: its members in the block's own frame. */
export interface LibraryBlock {
  id: string
  name: string
  savedAt: string
  members: BlockDefinition['members']
}

export function isLibraryBlock(value: unknown): value is LibraryBlock {
  if (typeof value !== 'object' || value === null) return false
  const v = value as Record<string, unknown>
  const m = v.members as Record<string, unknown> | undefined
  return typeof v.id === 'string' && typeof v.name === 'string' && typeof v.savedAt === 'string' &&
    typeof m === 'object' && m !== null && Array.isArray(m.entities) && Array.isArray(m.constraints) &&
    Array.isArray(m.dimensions)
}

/** The one block selected in `sketch`, if exactly one is. */
export function selectedBlock(sketch: Sketch | null, selectedIds: readonly string[]): SketchBlockEntity | null {
  if (!sketch) return null
  const blocks = sketch.entities.filter((e): e is SketchBlockEntity => e.kind === 'block' && selectedIds.includes(e.id))
  return blocks.length === 1 ? blocks[0] : null
}

/** A library entry from a block of `sketch` (shared definition or single-use members alike). */
export function blockFromSketch(sketch: Sketch, block: SketchBlockEntity, name: string, id: string, now: Date): LibraryBlock {
  const members = resolveBlockMembers(block, sketch.blockDefs)
  return { id, name, savedAt: now.toISOString(), members: structuredClone(members) }
}

/** Places `entry` in `sketch` at `origin`: its definition joins the sketch (once; the library id is
 *  the definition id, so a second insert reuses it) and a new instance points at it. */
export function insertLibraryBlock(
  sketch: Sketch, entry: LibraryBlock, origin: Vec2, newId: () => string,
): { sketch: Sketch; blockId: string } {
  const defs = sketch.blockDefs ?? {}
  const def: BlockDefinition = defs[entry.id] ?? { id: entry.id, name: entry.name, members: structuredClone(entry.members) }
  const instance: SketchBlockEntity = {
    id: newId(), kind: 'block', construction: false, defId: def.id, origin, rotation: 0, scale: 1, name: entry.name,
    members: { entities: [], constraints: [], dimensions: [] },
  }
  return {
    blockId: instance.id,
    sketch: { ...sketch, entities: [...sketch.entities, instance], blockDefs: { ...defs, [def.id]: def }, solveStatus: null },
  }
}

/** Polylines (in the block's frame) that draw a block's picture; points and text are left out. */
export function blockOutline(entities: readonly SketchEntity[]): Vec2[][] {
  const arc = (c: Vec2, r: number, a0: number, a1: number): Vec2[] => {
    let sweep = a1 - a0
    while (sweep <= 0) sweep += Math.PI * 2
    const n = Math.max(8, Math.ceil(sweep / (Math.PI / 16)))
    return Array.from({ length: n + 1 }, (_, i) => {
      const a = a0 + (sweep * i) / n
      return { x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) }
    })
  }
  const out: Vec2[][] = []
  for (const e of entities) {
    if (e.construction) continue
    if (e.kind === 'line') out.push([e.start, e.end])
    else if (e.kind === 'circle') out.push(arc(e.center, e.radius, 0, Math.PI * 2))
    else if (e.kind === 'arc') out.push(arc(e.center, e.radius, e.startAngle, e.endAngle))
  }
  return out
}

// ---- Project templates -----------------------------------------------------------------------

/** A project template: the machine, its beds and each setup's stock and origin, no parts or ops. */
export interface ProjectTemplate {
  id: string
  name: string
  savedAt: string
  machine: MachineConfig
  beds: Bed[]
  setups: Setup[]
}

export function isProjectTemplate(value: unknown): value is ProjectTemplate {
  if (typeof value !== 'object' || value === null) return false
  const v = value as Record<string, unknown>
  return typeof v.id === 'string' && typeof v.name === 'string' && typeof v.savedAt === 'string' &&
    typeof v.machine === 'object' && v.machine !== null && Array.isArray(v.beds) && Array.isArray(v.setups)
}

/** The origin of a setup without what ties it to this job's stock or parts. */
function looseWcs(wcs: WCS): WCS {
  const { stockId: _s, snapGeoId: _g, snapLocalPt: _p, originBinding: _b, ...rest } = wcs
  return rest
}

/** A setup's frame for a template: name, origin, stock, holding method; no ops or parts. */
function frameOf(setup: Setup): Setup {
  return {
    id: setup.id, name: setup.name, wcs: looseWcs(setup.wcs), stock: structuredClone(setup.stock), notes: '',
    operations: [],
    ...(setup.defaultHeightIntent ? { defaultHeightIntent: structuredClone(setup.defaultHeightIntent) } : {}),
    ...(setup.holdingMethod ? { holdingMethod: setup.holdingMethod } : {}),
  }
}

type TemplateSource = Pick<Project, 'machine' | 'setups' | 'beds'>

/** A template of `project`: machine + beds + stock (9-main-home.png note 3). */
export function templateFromProject(project: TemplateSource, name: string, id: string, now: Date): ProjectTemplate {
  const beds = (project.beds ?? []).map(b => ({
    id: b.id, name: b.name, setupIds: [...b.setupIds], tableItemIds: [],
    ...(b.machine ? { machine: structuredClone(b.machine) } : {}),
  }))
  return { id, name, savedAt: now.toISOString(), machine: structuredClone(project.machine), beds, setups: project.setups.map(frameOf) }
}

/** `base` (a fresh project) laid out like `template`: new ids for every bed and setup. */
export function applyTemplate<P extends TemplateSource & Pick<Project, 'activeSetupId' | 'activeOperationId'>>(
  base: P, template: ProjectTemplate, newId: () => string,
): P {
  const ids = new Map(template.setups.map(s => [s.id, newId()]))
  const setups = template.setups.map(s => ({ ...structuredClone(s), id: ids.get(s.id)!, wcs: { ...structuredClone(s.wcs), id: newId() } }))
  const beds = template.beds.map(b => ({
    ...structuredClone(b), id: newId(), tableItemIds: [],
    setupIds: b.setupIds.map(id => ids.get(id)).filter((id): id is string => id !== undefined),
  }))
  return {
    ...base, machine: structuredClone(template.machine), setups,
    ...(beds.length > 0 ? { beds } : {}),
    activeSetupId: setups[0]?.id ?? null, activeOperationId: null,
  }
}

/** One line under a template's name: machine, beds, setups. */
export function templateCounts(t: ProjectTemplate): { machine: string; beds: number; setups: number } {
  return { machine: t.machine.name, beds: Math.max(1, t.beds.length), setups: t.setups.length }
}

// ---- Recover autosaves -----------------------------------------------------------------------

/** A job whose model holds autosaved changes its file does not have. */
export interface Recoverable {
  projectId: string
  name: string
  seenAt: string
  revision: number
}

/** The jobs on this computer with a recovery waiting, newest first. The open job is left out:
 *  its autosave is the work on screen. `read` answers the autosave revision, or undefined. */
export async function findRecoverable(
  jobs: readonly JobSummary[], openProjectId: string, read: (projectId: string) => Promise<number | undefined>,
): Promise<Recoverable[]> {
  const found: Recoverable[] = []
  for (const job of jobs) {
    if (!job.id || job.id === openProjectId) continue
    let revision: number | undefined
    try { revision = await read(job.id) } catch { revision = undefined }
    if (revision !== undefined) found.push({ projectId: job.id, name: job.name, seenAt: job.seenAt, revision })
  }
  return found
}
