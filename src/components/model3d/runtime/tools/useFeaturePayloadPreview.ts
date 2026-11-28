// P10-3: one live preview for the features that author a body from a payload alone (loft, sweep,
// and the boolean/relief follow-ups). The dialog sends the payload its Apply would write; this
// replays it on a scratch copy of the model and paints the result as the ghost, so the operator
// sees the real result before Apply. Apply itself is unchanged (it never reads the ghost), and the
// ghost never opens a modal. Same scratch-replay shape as the Revolve preview.

import { FeatureDag, applyFeatureDelta, RegenScheduler } from '../../../../doc'
import { RecordingElementMap } from '../../../../doc/documentHolder'
import type { BodyHandle, OpResult } from '../../../../geom/geom-service'
import { createFeatureCommand } from '../../dialogs/createFeatureCommand'
import { EditFeaturePayloadCommand } from '../../dialogs/EditFeaturePayloadCommand'
import { nextId } from '../../dialogs/nextId'
import { FeaturePreviewSession } from '../../featurePreviewSession'
import { stripDerivedRegenState, type ReplayWorld } from '../previewTypes'
import type { WorkbenchScope29 } from '../scope'
import { regenDiagnosticsReason } from '../workbenchDiagnostics'
import { useCallback, useEffect, useRef, useState } from 'react'

/** What a dialog asks to see: the payload its Apply would write and the nodes it would consume. */
export interface FeaturePayloadPreviewIntent {
  readonly mode: 'create' | 'edit'
  readonly featureId?: string
  /** The complete opType payload exactly as Apply writes it (name included for create; for edit the
   *  whole replacement payload, so a key Apply drops, such as a sweep's path, is dropped here too). */
  readonly payload: Record<string, unknown>
  readonly consumes: readonly string[]
  /** Create only: features whose bodies are hidden behind the ghost (a boolean's two inputs). */
  readonly hideFeatureIds?: readonly string[]
}

export type FeaturePayloadPreviewState =
  | { status: 'idle' }
  | { status: 'pending' }
  | { status: 'ready' }
  | { status: 'refused'; message: string }

interface Baseline {
  readonly mode: 'create' | 'edit'
  readonly dag: string
  readonly featureOrder: string[]
  readonly rollbackMarker: ReturnType<FeatureDag['getRollbackMarker']>
  readonly elementMapDeltas: NonNullable<OpResult['elementMap']>[]
  readonly featureId: string
}
interface Candidate { readonly body: BodyHandle }

type Scope = Pick<WorkbenchScope29, 'clientRef' | 'dag' | 'dialog' | 'evictStaleBodyMesh' | 'history' | 'makeReplayExecutor' | 'map' | 'paintRevolvePreviewGuarded' | 'recomputeSketchProfileInDag' | 'renderedPreviewSourceId' | 'setDefeatureSourcePresentationVisible' | 'workbenchText'>

const PREVIEW_BODY_ID = '__revolve-preview__' // the one ghost slot; only one dialog is open at a time

export function useFeaturePayloadPreview(scope: Scope) {
  const {
    clientRef, dag, dialog, evictStaleBodyMesh, history, makeReplayExecutor, map,
    paintRevolvePreviewGuarded, recomputeSketchProfileInDag, renderedPreviewSourceId,
    setDefeatureSourcePresentationVisible, workbenchText,
  } = scope
  const sessionRef = useRef<FeaturePreviewSession<Baseline, FeaturePayloadPreviewIntent, null, Candidate> | null>(null)
  const generationRef = useRef(0)
  const sourceIdsRef = useRef<readonly string[]>([])
  const kindRef = useRef<string | null>(null)
  const [state, setState] = useState<FeaturePayloadPreviewState>({ status: 'idle' })

  const restorePresentation = useCallback((sourceIds: readonly string[]): void => {
    evictStaleBodyMesh(PREVIEW_BODY_ID)
    for (const sourceId of sourceIds) setDefeatureSourcePresentationVisible(sourceId, true)
  }, [evictStaleBodyMesh, setDefeatureSourcePresentationVisible])

  const cancel = useCallback(async (resetState = true): Promise<void> => {
    const session = sessionRef.current
    sessionRef.current = null
    generationRef.current += 1
    const sourceIds = sourceIdsRef.current
    sourceIdsRef.current = []
    kindRef.current = null
    restorePresentation(sourceIds)
    if (resetState) setState({ status: 'idle' })
    if (session !== null) await session.cancel()
  }, [restorePresentation])

  const createSession = useCallback((first: FeaturePayloadPreviewIntent) => {
    const client = clientRef.current
    if (client === null) return null
    const mode = first.mode
    let featureId: string
    if (mode === 'edit') {
      if (first.featureId === undefined || dag.getNode(first.featureId) === undefined) return null
      featureId = first.featureId
    } else {
      featureId = nextId(dag, 'F')
    }
    const recordedDeltas = map.deltaHistory()
    const excluded = mode === 'edit' ? new Set([featureId, ...dag.transitiveConsumersOf(featureId)]) : new Set<string>()
    const baseline: Baseline = {
      mode,
      dag: dag.serialize(),
      featureOrder: dag.featureOrder(),
      rollbackMarker: dag.getRollbackMarker(),
      elementMapDeltas: structuredClone(recordedDeltas.filter((entry) => !excluded.has(entry.featureId))),
      featureId,
    }
    const strippedDag = stripDerivedRegenState(baseline.dag)
    const fingerprint = JSON.stringify({
      dag: strippedDag, featureOrder: baseline.featureOrder, rollbackMarker: baseline.rollbackMarker,
      elementMapDeltas: recordedDeltas, history: history.serialize(),
    })
    const sourceIds = mode === 'edit'
      ? [renderedPreviewSourceId(featureId, featureId)]
      : [...new Set((first.hideFeatureIds ?? []).map((id) => renderedPreviewSourceId(id, id)))]
    const generation = ++generationRef.current
    sourceIdsRef.current = sourceIds
    return new FeaturePreviewSession<Baseline, FeaturePayloadPreviewIntent, null, Candidate>({
      captureBaseline: () => ({ snapshot: baseline, fingerprint }),
      materializePreFeature: async () => {
        if (stripDerivedRegenState(dag.serialize()) !== strippedDag) {
          throw new Error(workbenchText('SolidsWorkbenchPage.featurePreviewRefusedTheSourceModelChanged'))
        }
        return null
      },
      evaluate: async ({ snapshot, intent }) => {
        const candidateDag = FeatureDag.restore(snapshot.dag)
        candidateDag.restoreRollbackState({ featureOrder: snapshot.featureOrder, marker: snapshot.rollbackMarker })
        const consumes = [...intent.consumes]
        if (snapshot.mode === 'edit') {
          const node = candidateDag.getNode(snapshot.featureId)
          if (node === undefined) {
            return { ok: false, reason: workbenchText('SolidsWorkbenchPage.featurePreviewRefusedTheFeatureNoLongerExists') }
          }
          new EditFeaturePayloadCommand(snapshot.featureId, { ...intent.payload }, consumes, []).do(candidateDag)
          candidateDag.setRollbackMarker({ kind: 'after', nodeId: snapshot.featureId })
        } else {
          createFeatureCommand(candidateDag, { id: snapshot.featureId, kind: 'feature', consumes, payload: intent.payload }).do(candidateDag)
        }
        for (const sketchId of consumes) {
          const sketchNode = candidateDag.getNode(sketchId)
          if (
            sketchNode?.kind === 'sketch' && typeof sketchNode.payload.sketch === 'object' &&
            sketchNode.payload.sketch !== null && sketchNode.payload.regions === undefined
          ) {
            await recomputeSketchProfileInDag(candidateDag, sketchId, false)
          }
        }
        const candidateMap = new RecordingElementMap()
        for (const delta of snapshot.elementMapDeltas) applyFeatureDelta(candidateMap, delta)
        const scheduler = new RegenScheduler(candidateDag, candidateMap)
        const handles = new Map<string, BodyHandle>()
        const owned = new Set<BodyHandle>()
        const results = new Map<string, OpResult>()
        const world: ReplayWorld = {
          dag: candidateDag,
          map: candidateMap,
          scheduler,
          bodyHandles: handles,
          setFeatureVisible: () => undefined,
          disposePriorReplayHandle: async (id) => {
            const prior = handles.get(id)
            if (prior === undefined) return
            handles.delete(id)
            owned.delete(prior)
            await client.dispose(prior).catch(() => undefined)
          },
          disposeHandle: async (handle) => { owned.delete(handle); await client.dispose(handle).catch(() => undefined) },
          ownHandle: (handle) => { owned.add(handle) },
          inheritBodyAppearance: () => undefined,
          publishBody: async () => undefined,
          migrateFaceIds: () => undefined,
          recomputeSketchProfile: (id) => recomputeSketchProfileInDag(candidateDag, id, false),
        }
        const executor = makeReplayExecutor(world)
        // The scratch world starts with no bodies: rebuild every body the feature stands on (a boolean's
        // two inputs) first. They are scratch handles, disposed below; live bodies are never touched.
        const upstream = new Set<string>()
        const walk = [...consumes]
        while (walk.length > 0) {
          const id = walk.pop() as string
          if (upstream.has(id)) continue
          upstream.add(id)
          walk.push(...(candidateDag.getNode(id)?.consumes ?? []))
        }
        for (const id of upstream) if (candidateDag.getNode(id)?.kind === 'feature') scheduler.markDirty(id)
        scheduler.markDirty(snapshot.featureId)
        const pass = await scheduler.run(async (node) => {
          const result = await executor(node)
          results.set(node.id, result)
          return result
        })
        const result = results.get(snapshot.featureId)
        if (pass.cancelled || scheduler.statusOf(snapshot.featureId) === 'failed' || result?.ok !== true || result.body === undefined) {
          await Promise.all([...owned].map((handle) => client.dispose(handle).catch(() => undefined)))
          const reason = pass.cancelled
            ? workbenchText('SolidsWorkbenchPage.featurePreviewWasSuperseded')
            : regenDiagnosticsReason(scheduler.diagnosticsOf(snapshot.featureId))
          return { ok: false, reason: String(reason) }
        }
        const body = result.body
        owned.delete(body)
        await Promise.all([...owned].map((handle) => client.dispose(handle).catch(() => undefined)))
        return { ok: true, candidate: { body } }
      },
      presentCandidate: async ({ candidate, isCurrent }) => {
        const current = () => generationRef.current === generation && isCurrent()
        if (!current()) return
        await paintRevolvePreviewGuarded(candidate.body, current)
        if (!current()) return
        for (const sourceId of sourceIds) setDefeatureSourcePresentationVisible(sourceId, false)
      },
      disposeCandidate: (candidate) => client.dispose(candidate.body).catch(() => undefined),
      restoreOriginal: () => {
        if (generationRef.current === generation) restorePresentation(sourceIds)
      },
    })
  }, [clientRef, dag, history, makeReplayExecutor, map, paintRevolvePreviewGuarded, recomputeSketchProfileInDag, renderedPreviewSourceId, restorePresentation, setDefeatureSourcePresentationVisible, workbenchText])

  const handleFeaturePayloadPreview = useCallback((intent: FeaturePayloadPreviewIntent | null): void => {
    if (intent === null) {
      void cancel()
      return
    }
    const kind = String(intent.payload.opType)
    const sessionKey = `${kind}:${intent.mode}:${intent.featureId ?? ''}:${(intent.hideFeatureIds ?? []).join('|')}`
    if (sessionRef.current !== null && kindRef.current !== sessionKey) {
      void cancel(false)
    }
    let session = sessionRef.current
    if (session === null) {
      session = createSession(intent)
      if (session === null) {
        setState({ status: 'refused', message: workbenchText('SolidsWorkbenchPage.featurePreviewRefusedTheProfileIsUnavailable') })
        return
      }
      sessionRef.current = session
      kindRef.current = sessionKey
    }
    setState({ status: 'pending' })
    const active = session
    void active.request(intent).then((result) => {
      if (sessionRef.current !== active) return
      if (result.status === 'ready') setState({ status: 'ready' })
      else if (result.status === 'refused' || result.status === 'error') setState({ status: 'refused', message: result.reason })
    })
  }, [cancel, createSession, workbenchText])

  const previewOpen = dialog.kind === 'loft' || dialog.kind === 'sweep' || dialog.kind === 'boolean'
  useEffect(() => {
    if (!previewOpen) void cancel()
  }, [cancel, previewOpen])
  useEffect(() => () => {
    const session = sessionRef.current
    sessionRef.current = null
    if (session !== null) void session.cancel()
  }, [])

  return { featurePayloadPreviewState: state, handleFeaturePayloadPreview }
}
