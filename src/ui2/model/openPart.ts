// Design redo step 2 (one part on screen): the one part Design has open. A part opens when Design
// shows it (the model view on a part made in Design, or the sketch editor on one of a part's
// sketches) and stays open while its sketches open and close, until Done, Discard or another part
// opens. The part bar, the Browser and the view read it, so nothing of another part shows.
// Design redo step 3 (architect decision, audit of #271): leaving Design by another tab keeps the
// part open, and coming back to Design resumes it (no edit is lost to a tab click); the Design home
// shows only while no part is open.
// The visit (what the part was when it opened) is kept so Discard can put it back.
import { useSyncExternalStore } from 'react'
import { useCamStore } from '../../store'
import { collectDocumentArchive } from '../../doc/documentHolder'
import { sketchHasLayer } from '../../lib/sketch/layers'
import type { ImportedGeometry, ModelItemRecord, Project } from '../../types'

type State = ReturnType<typeof useCamStore.getState>
type PartsProject = Pick<Project, 'geometry' | 'modelItems'>

/** The part a 2D sketch (a layer of a geometry row) belongs to: the model item that made or owns
 *  the row, a layer of an older shared sketch row (`<row>/<layer>`), else the row itself. */
export function partOfSketchRow(project: PartsProject, geoId: string, layerId: string): string | null {
  const owner = project.geometry.find(g => g.id === geoId)
  if (owner === undefined) return null
  if (owner.modelItemId !== undefined) return owner.modelItemId
  if (owner.partItemId !== undefined && (project.modelItems ?? []).some(m => m.id === owner.partItemId)) return owner.partItemId
  return owner.format === 'sketch' ? `${geoId}/${layerId}` : geoId
}

/** The part Design is showing right now, from the store alone: the open model in the model view;
 *  in the sketch editor, the part the open sketch belongs to. Null when neither is open. */
export function shownPartIdOf(s: State): string | null {
  if (s.workspace === 'part') return s.activeModelItemId
  if (s.workspace !== 'cam' || s.viewer.mode !== 'sketch' || s.activeSketch === null) return null
  const sketch = s.activeSketch
  const geoId = sketch.ownerGeometryId ?? s.project.geometry.find(g => g.layers2d?.some(l => sketchHasLayer(sketch, l.id)))?.id
  return geoId === undefined ? null : partOfSketchRow(s.project, geoId, sketch.currentLayerId)
}

/** Does the project still hold part `id`? */
export function partExists(project: PartsProject, id: string): boolean {
  if ((project.modelItems ?? []).some(m => m.id === id)) return true
  const slash = id.indexOf('/')
  if (slash < 0) return project.geometry.some(g => g.id === id)
  const geoId = id.slice(0, slash)
  const layerId = id.slice(slash + 1)
  return project.geometry.some(g => g.id === geoId && (g.layers2d ?? []).some(l => l.id === layerId))
}

/** The geometry rows that stand for part `id`: a model item's body rows and sketch rows, or the
 *  imported row (the whole row for a layer of an older shared sketch). */
export function rowsOfOpenPart(project: PartsProject, id: string): ImportedGeometry[] {
  if ((project.modelItems ?? []).some(m => m.id === id)) return project.geometry.filter(g => (g.modelItemId === id && g.configurationId === undefined) || g.partItemId === id)
  const geoId = id.includes('/') ? id.slice(0, id.indexOf('/')) : id
  return project.geometry.filter(g => g.id === geoId)
}

/** Design redo step 2: while Design's sketch editor shows an open part, every other row is hidden
 *  too, so the view holds that part alone. Null when nothing more is hidden. */
export function designFocusHiddenIds(project: PartsProject, mode: string, partId: string | null): string[] | null {
  if (mode !== 'sketch' || partId === null) return null
  const own = new Set(rowsOfOpenPart(project, partId).map(g => g.id))
  return project.geometry.filter(g => !own.has(g.id)).map(g => g.id)
}

/** What the part was when it opened, for Discard. */
export interface PartVisit {
  readonly partId: string
  readonly projectId: string
  readonly rows: readonly ImportedGeometry[]
  readonly record: ModelItemRecord | undefined
  /** The model's document as it opened (a part made in Design); undefined when it had none. */
  readonly archive: Uint8Array | undefined
  /** Made by New part in this visit: Discard removes it. */
  readonly fresh: boolean
}

let openId: string | null = null
let visit: PartVisit | null = null
let projectId: string | null = null
const freshIds = new Set<string>()
const listeners = new Set<() => void>()
const tell = () => { for (const l of [...listeners]) l() }

function snapshot(s: State, id: string): PartVisit {
  const record = (s.project.modelItems ?? []).find(m => m.id === id)
  let archive: Uint8Array | undefined
  try {
    archive = record === undefined ? undefined : collectDocumentArchive(id)
  } catch {
    archive = undefined
  }
  return { partId: id, projectId: s.project.id, rows: rowsOfOpenPart(s.project, id), record, archive: archive === undefined ? undefined : new Uint8Array(archive), fresh: freshIds.has(id) }
}

function setOpen(id: string | null, s: State): void {
  if (id === openId) return
  openId = id
  visit = id === null ? null : snapshot(s, id)
  if (id !== null) freshIds.delete(id)
  tell()
}

function sync(s: State): void {
  if (s.project.id !== projectId) {
    projectId = s.project.id
    freshIds.clear()
    setOpen(null, s)
  }
  const shown = shownPartIdOf(s)
  if (shown !== null && shown !== openId) setOpen(shown, s)
  else if (openId !== null && !partExists(s.project, openId)) setOpen(null, s)
}
useCamStore.subscribe(sync)
sync(useCamStore.getState())

/** New part calls this as its part is made (it may already be open), so Discard removes the part
 *  instead of keeping it empty. */
export function noteNewPart(id: string): void {
  if (openId === id && visit !== null) visit = { ...visit, fresh: true }
  else freshIds.add(id)
}

/** The part Design has open, or null. */
export function openPartId(): string | null {
  return openId
}

/** The visit of the open part (what it was when it opened), or null. */
export function openPartVisit(): PartVisit | null {
  return visit
}

/** Close the open part (Done and Discard, once Design has left it). */
export function closeOpenPart(): void {
  if (openId === null) return
  openId = null
  visit = null
  tell()
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }

/** Design redo step 3: be told when the open part changes (the Design home's Recent row). */
export function subscribeOpenPart(listener: () => void): () => void {
  return subscribe(listener)
}

export function useOpenPartId(): string | null {
  return useSyncExternalStore(subscribe, () => openId, () => null)
}
