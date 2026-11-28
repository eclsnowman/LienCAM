// The owner 2026-11-18 17:55Z (approving the WCS marker): "DO NOT FILL MY UI WITH NOVELS... Keep that
// mindset when reviewing changes." The Control status line keeps its sentence for the tooltip and
// the screen reader, and SHOWS only a one to three word label. An empty label means the state is
// already on screen (the state chip, the datum chip or the progress row says it); the info icon
// stays, with the sentence on hover.
//
// A sentence this table does not know is shown whole: nothing is ever hidden that has no label.

const LABELS: ReadonlyArray<readonly [RegExp, string]> = [
  // Said by the chips next to it.
  [/^No machine datum\b/, ''],
  [/^Connect a machine\b/, ''],
  [/^Connect to .* to begin\.?$/, ''],
  [/^Resolve the alarm\b/, ''],
  [/^Load a checked program\b/, ''],
  // E-STOP: the E-STOP button itself reads CLEAR.
  [/^E-STOP is on\b/, 'E-STOP on'],
  [/^The software stop is latched\b/, 'Press CLEAR'],
  // The run.
  [/^Program checks passed\. CYCLE START\b/, 'Ready'],
  [/CYCLE START runs the program from line 1\.$/, 'Ready'],
  [/^Arming the program\b/, 'Arming'],
  [/^Wait for the machine to become idle\b/, 'Busy'],
  [/^Cycle complete\b/, 'Complete'],
  [/^The cycle failed\b/, 'Failed'],
  [/^The program is not armed\b/, 'Not armed'],
  [/^Program is not ready: /, 'Not ready'],
  [/^Move finished\b/, 'Done'],
  [/^The move failed\b/, 'Move failed'],
  [/^Close the machine door\b/, 'Door open'],
  [/^Material-fit trace is running\b/, 'Tracing'],
  [/^The park is held\b/, 'Park held'],
  [/^The controller is waiting at the tool change\b/, 'Tool change'],
  [/ is waiting - Cycle Start continues it$/, 'Waiting'],
  [/ is running - let it finish, or Stop it$/, 'Running'],
]

/** The words the Control status line shows for `sentence`; '' when the chips already say it. */
export function nextActionLabel(sentence: string): string {
  const text = sentence.trim()
  if (text === '') return ''
  for (const [pattern, label] of LABELS) if (pattern.test(text)) return label
  return text
}

/** What the status line shows while an operator stop is described (the sentence is the tooltip). */
export const STOPPED_LABEL = 'Stopped'

/** The transport status line while Re-arm is disabled (its reason is the tooltip). */
export const REARM_BLOCKED_LABEL = 'Re-arm off'
