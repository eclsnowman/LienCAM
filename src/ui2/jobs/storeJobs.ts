// WO-3375: the store's long jobs, on the one progress card. Each route the store runs that can take
// more than a second starts a job in the shared list (src/lib/jobs/longJobs.ts) when it starts,
// updates it as it goes and ends it when it is done; Cancel goes to the route's own store action,
// which stops the work and leaves the project as it was. Routes covered here:
//   - toolpath generation: an operation's Generate, Generate all, a new operation's first compute
//     (2D and 3D, 2D Adaptive included). Cancel stops what is queued and computing, then puts the
//     project and its undo history back exactly as they were just before the run.
//   - STEP import while the file is read. Cancel drops the read; nothing lands in the project.
// Other routes start their own job in the same list (the card does not care where a job comes from).
import { textFor } from '../../i18n'
import { startLongJob, type LongJobHandle } from '../../lib/jobs/longJobs'
import { captureRestorePoint, useCamStore } from '../../store'
import { activeBedBatch } from '../../store/bedWorkspace'
import { computingNow, generationRunning, getGenerationRun, noteRunCancelled } from '../toolpath/generationRun'

type State = ReturnType<typeof useCamStore.getState>

const jobsText = textFor('ui2-jobs.wo3375')
const importText = textFor('ui2-setup-tree.m3b1')
const toolpathText = textFor('ui2-toolpath-post.wo3296')

const IMPORT_PHASES = ['load', 'read', 'heal', 'mesh'] as const
const PHASE_WORD = { load: 'importPhaseLoad', read: 'importPhaseRead', heal: 'importPhaseHeal', mesh: 'importPhaseMesh' } as const

function generationWords(s: State): { label: string; detail?: string; progress?: number } {
  const now = computingNow(s)
  const batch = activeBedBatch(s)
  const label = now ? jobsText('generating', { name: now.op.name }) : jobsText('generatingMany')
  // Generate all pressed while an operation computes on its own waits for it (M3 B7 audit A3)
  const detail = batch ? jobsText('generatingCount', { done: batch.completed, total: batch.total })
    : now && getGenerationRun().queued ? toolpathText('runQueued', { name: now.op.name }) : undefined
  // a batch's share is its operations done plus the one computing now; one operation its own share
  const progress = batch && batch.total > 0
    ? Math.min(1, (batch.completed + (now?.progress ?? 0)) / batch.total)
    : now?.progress
  return { label, ...(detail !== undefined ? { detail } : {}), ...(progress !== undefined ? { progress } : {}) }
}

function importWords(status: NonNullable<State['brepImportStatus']>): { label: string; detail: string; progress: number } {
  const step = IMPORT_PHASES.indexOf(status.phase as (typeof IMPORT_PHASES)[number]) + 1
  const word = PHASE_WORD[status.phase as keyof typeof PHASE_WORD] as (typeof PHASE_WORD)[keyof typeof PHASE_WORD] | undefined
  return {
    label: importText('importTitle', { fileName: status.fileName }),
    detail: importText('importStep', { n: step, phase: word === undefined ? status.phase : importText(word) }),
    progress: Math.max(0, step - 1) / IMPORT_PHASES.length,
  }
}

let installed = false
let generation: LongJobHandle | null = null
let stepImport: LongJobHandle | null = null
let generationFrame: number | undefined

function endGeneration(): void {
  const job=generation
  generation=null
  if(generationFrame!==undefined&&typeof cancelAnimationFrame==='function')cancelAnimationFrame(generationFrame)
  generationFrame=undefined
  job?.end()
}

/** CAM can publish hundreds of progress changes before a paint. Notify the
 * card once per frame; the latest store state wins, and end/cancel stays immediate. */
function updateGeneration(s: State): void {
  const job=generation!
  if(typeof requestAnimationFrame!=='function') { job.update(generationWords(s)); return }
  if(generationFrame!==undefined)return
  generationFrame=requestAnimationFrame(()=>{
    generationFrame=undefined
    if(generation===job)job.update(generationWords(useCamStore.getState()))
  })
}

function step(s: State, prev: State): void {
  // toolpath generation
  const running = generationRunning(s)
  if (running && generation === null) {
    // the state just before the run's first write is what Cancel puts back
    const before = captureRestorePoint(prev)
    generation = startLongJob({
      ...generationWords(s),
      cancel: async () => {
        noteRunCancelled()
        await useCamStore.getState().cancelToolpathRun(before)
      },
    })
  } else if (running && generation !== null) {
    updateGeneration(s)
  } else if (!running && generation !== null) {
    endGeneration()
  }

  // STEP import
  const status = s.brepImportStatus
  if (status && stepImport === null) {
    stepImport = startLongJob({ ...importWords(status), cancel: () => useCamStore.getState().cancelBrepImport() })
  } else if (status && stepImport !== null) {
    if (status !== prev.brepImportStatus) stepImport.update(importWords(status))
  } else if (!status && stepImport !== null) {
    stepImport.end()
    stepImport = null
  }
}

/** Start following the store's long jobs (once; the shell calls it when it mounts). */
export function installStoreJobs(): void {
  if (installed) return
  installed = true
  const s = useCamStore.getState()
  step(s, s)
  useCamStore.subscribe(step)
}

/** Tests only: end the followed jobs and stop treating them as started. */
export function resetStoreJobs(): void {
  endGeneration()
  stepImport?.end()
  stepImport = null
}
