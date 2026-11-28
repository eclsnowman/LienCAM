// LATER-75: balloons and note leaders attached to model geometry.
//
// docs/design/FULL-DRAFTING-SPEC.md section 2. A balloon (or a note's leader) that carries `referenceId` points at a
// model face the same way a dimension does: the reference resolves against the part as it is now, the leader end
// follows the face after an edit, and the annotation reads stale (with its last position kept) when the face is gone.
// One without `referenceId` is anchored to the sheet and behaves exactly as before.
//
// Pure: no kernel, no React, no store.

import type { DrawingBalloon, DrawingDocument, DrawingNote } from './document'
import { nextDrawingItemId, nextBalloonNumber, modelToSheet, type FaceFacts, type Pt } from './annotations'
import { resolveDrawingReference, type CurrentSourceState } from './resolve'
import type { DrawingReference, ReferenceReason, ReferenceState } from './types'

export type AnchoredAnnotation = DrawingBalloon | DrawingNote

export interface AnchorStatus {
  state: ReferenceState
  reason?: ReferenceReason | 'reference-record-missing'
  /** present only when current: where the leader ends now, sheet mm */
  anchorSheetMm?: Pt
}

export interface AnchorContext {
  source: CurrentSourceState
  facts(id: string): FaceFacts | undefined
}

/** True when the annotation points at model geometry (and so must be checked against the model). */
export function isModelAnchored(a: { kind: string; referenceId?: string }): a is AnchoredAnnotation & { referenceId: string } {
  return (a.kind === 'balloon' || a.kind === 'note') && a.referenceId !== undefined
}

/**
 * Where a leader ends on a face in a view: the middle of a flat face, otherwise the face point nearest the label
 * (a hole wall is hit on the side facing the balloon).
 */
export function leaderEnd(view: Parameters<typeof modelToSheet>[0], face: FaceFacts, label: Pt): Pt {
  if (face.surfaceType === 'plane') return modelToSheet(view, face.centroid)
  let best = modelToSheet(view, face.centroid)
  let bestD = Infinity
  for (const p of face.points) {
    const s = modelToSheet(view, p)
    const d = Math.hypot(s[0] - label[0], s[1] - label[1])
    if (d < bestD) { bestD = d; best = s }
  }
  return best
}

/** Resolve every model-anchored balloon and note against the source as it is now. Sheet-anchored ones are absent. */
export function resolveAnchors(doc: DrawingDocument, ctx: AnchorContext | null): Map<string, AnchorStatus> {
  const out = new Map<string, AnchorStatus>()
  const sheet = doc.sheets[0]
  for (const a of doc.annotations) {
    if (!isModelAnchored(a)) continue
    if (ctx === null) { out.set(a.id, { state: 'updating' }); continue }
    const ref = doc.references.find((r) => r.id === a.referenceId)
    if (ref === undefined) { out.set(a.id, { state: 'missing', reason: 'reference-record-missing' }); continue }
    const res = resolveDrawingReference(ref, ctx.source)
    if (res.state !== 'current') { out.set(a.id, { state: res.state, ...(res.reason !== undefined ? { reason: res.reason } : {}) }); continue }
    const face = ctx.facts(res.resolvedIds[0])
    const view = sheet?.views.find((v) => v.id === a.viewId)
    if (face === undefined || view === undefined) { out.set(a.id, { state: 'unsupported', reason: 'no-geometry' as ReferenceReason }); continue }
    const label: Pt = a.kind === 'balloon' ? (a.labelSheetMm ?? [a.anchorSheetMm[0] + 10, a.anchorSheetMm[1] - 10]) : a.anchorSheetMm
    out.set(a.id, { state: 'current', anchorSheetMm: leaderEnd(view, face, label) })
  }
  return out
}

/** A balloon whose leader ends on a model face. `reference` is minted on the revision the face was picked on. */
export function addAnchoredBalloon(
  doc: DrawingDocument,
  input: { viewId: string; reference: DrawingReference; anchorSheetMm: Pt; labelSheetMm: Pt; number?: number },
  now?: string,
): { doc: DrawingDocument; id: string } {
  const id = nextDrawingItemId(doc, 'balloon')
  const balloon: DrawingBalloon = {
    kind: 'balloon',
    id,
    number: input.number ?? nextBalloonNumber(doc),
    anchorSheetMm: [...input.anchorSheetMm],
    labelSheetMm: [...input.labelSheetMm],
    viewId: input.viewId,
    referenceId: input.reference.id,
  }
  return { doc: { ...doc, references: [...doc.references, input.reference], annotations: [...doc.annotations, balloon], editedAt: now ?? doc.editedAt }, id }
}

/** A note whose leader ends on a model face (`anchorSheetMm` is the text, `leaderToSheetMm` the leader's end). */
export function addAnchoredNote(
  doc: DrawingDocument,
  input: { viewId: string; reference: DrawingReference; text: string; anchorSheetMm: Pt; leaderToSheetMm: Pt },
  now?: string,
): { doc: DrawingDocument; id: string } {
  const id = nextDrawingItemId(doc, 'note')
  const note: DrawingNote = {
    kind: 'note',
    id,
    text: input.text,
    anchorSheetMm: [...input.anchorSheetMm],
    leaderToSheetMm: [...input.leaderToSheetMm],
    viewId: input.viewId,
    referenceId: input.reference.id,
  }
  return { doc: { ...doc, references: [...doc.references, input.reference], annotations: [...doc.annotations, note], editedAt: now ?? doc.editedAt }, id }
}

/** The leader end an annotation shows: the live one when current, else the last position it was saved with. */
export function shownAnchor(a: AnchoredAnnotation, status: AnchorStatus | undefined): Pt {
  if (status?.state === 'current' && status.anchorSheetMm !== undefined) return status.anchorSheetMm
  return a.kind === 'balloon' ? a.anchorSheetMm : (a.leaderToSheetMm ?? a.anchorSheetMm)
}

/** Keep the last position a current anchor proved, so a stale one still shows where it was (not an edit). */
export function withAnchorPositions(doc: DrawingDocument, statuses: ReadonlyMap<string, AnchorStatus>): DrawingDocument {
  let changed = false
  const annotations = doc.annotations.map((a) => {
    if (!isModelAnchored(a)) return a
    const at = statuses.get(a.id)?.anchorSheetMm
    if (at === undefined) return a
    const was = a.kind === 'balloon' ? a.anchorSheetMm : a.leaderToSheetMm
    if (was !== undefined && Math.hypot(was[0] - at[0], was[1] - at[1]) < 0.005) return a
    changed = true
    return a.kind === 'balloon' ? { ...a, anchorSheetMm: [...at] as Pt } : { ...a, leaderToSheetMm: [...at] as Pt }
  })
  return changed ? { ...doc, annotations } : doc
}
