import { useRef, type RefObject } from 'react'
import { useMachineControl } from '../../store/machineControlStore'

const noLifecycle: readonly unknown[] = []

/** Continuous transport controls already show Running from the lifecycle
 * edge. Observe every other machine state, but do not rebuild them a second
 * time when the following status confirms Idle -> Run. */
export function useJobControlMachineState(coalesceContinuous = true, liveStart?: RefObject<boolean>) {
  useMachineControl(s => coalesceContinuous && !s.singleBlock
    && (s.job.phase === 'streaming' || (liveStart?.current && s.job.phase === 'ready'))
    && (s.machineState === 'idle' || s.machineState === 'run') ? 'streaming' : s.machineState)
  return useMachineControl.getState().machineState
}

/** Controls observe lifecycle and block-completion boundaries. Numeric progress
 * belongs to readout cells; command executors read the current store at invocation. */
export function useJobControls(observeLifecycle = true, liveStart?: RefObject<boolean>) {
  const previous = useRef<readonly unknown[]>(noLifecycle)
  useMachineControl(s => {
    if (!observeLifecycle) return noLifecycle
    const job = s.job
    const live = liveStart?.current && !s.singleBlock && (s.machineState === 'idle' || s.machineState === 'run')
      && (job.phase === 'ready' || job.phase === 'streaming')
    const block = !live && (s.singleBlock || job.phase !== 'streaming'
      || (s.machineState !== 'run' && s.machineState !== 'idle')
    )
    const next = [live ? 'ready' : job.phase, job.name, job.totalLines, job.endedAt,
      job.error, job.toolChanges,
      block && job.ackedLines === job.sentLines,
      block && job.sentLines === job.totalLines,
      block && job.ackedLines >= job.totalLines,
      block && job.ackedSourceLine > 0,
      s.machineState === 'hold' || job.phase === 'paused' ? job.ackedSourceLine : 0]
    // Zustand's general iterable comparator builds two Maps for this fixed
    // tuple on every status publication. Compare its entries directly instead.
    const saved = previous.current
    if (saved.length === next.length) {
      let equal = true
      for (let index = 0; index < next.length; index++) {
        if (!Object.is(saved[index], next[index])) { equal = false; break }
      }
      if (equal) return saved
    }
    return previous.current = next
  })
  return useMachineControl.getState().job
}
