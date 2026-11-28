// The owner 11-14 (Post dialog audit): the Post dialog says what the POST did - dialect, arcs, units,
// macros, tool numbers, files. A message about an operation's toolpath (its status, its spindle
// speed, its size against the machine) is said on that operation's card, where it can be fixed.
// The dialog keeps one line naming each operation the post refused or left out, so a program
// that is missing a cut still says so where it is posted (rule 11).
import type { PostDiagnostic } from '../../lib/post/types'

/** Codes about an operation, said on its card (src/ui2/toolpath/operationPostNotes.ts). */
export const OPERATION_MESSAGE_CODES: ReadonlySet<string> = new Set([
  'OP_OUTDATED', 'OP_ERROR', 'OP_COMPUTING', 'OP_DEGRADED', 'OP_PENDING', 'OP_MODEL_SOURCE_UNSUPPORTED',
  'OP_MODEL_REFS_UNVERIFIED', 'OP_NO_TOOLPATH', 'OP_FAILED_OMITTED',
  'SPINDLE_RPM_CLAMPED', 'MACHINE_TRAVEL_EXCEEDED', 'MACHINE_TRAVEL_NOT_CHECKED',
])

export interface PostDialogMessages {
  /** The post-processing messages, as the post wrote them. */
  readonly shown: readonly PostDiagnostic[]
  /** Operations the post refused to run with: nothing is posted until they are fixed. */
  readonly blocked: readonly string[]
  /** Operations left out of the program (they failed to generate). */
  readonly leftOut: readonly string[]
  /** Operations still generating: nothing on their cards to fix, the post waits for them. */
  readonly generating: readonly string[]
}

/** Split the post's diagnostics: post-processing lines stay, operation lines become names. */
export function postDialogMessages(diags: readonly PostDiagnostic[], nameOf: (opId: string) => string | undefined): PostDialogMessages {
  const shown: PostDiagnostic[] = []
  const blocked: string[] = []
  const leftOut: string[] = []
  const generating: string[] = []
  const add = (list: string[], d: PostDiagnostic) => {
    const name = (d.opId && nameOf(d.opId)) || undefined
    if (name && !list.includes(name)) list.push(name)
  }
  for (const d of diags) {
    if (!OPERATION_MESSAGE_CODES.has(d.code)) { shown.push(d); continue }
    if (d.code === 'OP_FAILED_OMITTED') add(leftOut, d)
    // QA 11-27: an operation that is still generating has nothing to fix on its card; the line says
    // the post is waiting for it, not that it is broken.
    else if (d.code === 'OP_COMPUTING' && d.opId && nameOf(d.opId)) add(generating, d)
    else if (d.level === 'error') {
      // A refusal with no operation to point at stays as the post wrote it: it is never hidden.
      if (!(d.opId && nameOf(d.opId))) shown.push(d)
      else add(blocked, d)
    }
  }
  return { shown, blocked, leftOut, generating }
}
