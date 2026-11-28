// Option C (the owner 11-05, "Build as shown, one Finish"): parts have no Done, so switching parts
// just switches. A sketch or a tool still open is the one thing that asks, once: Finish keeps it,
// Cancel throws it away, then the picked part opens. Keep editing stays where you are. Every way
// into another part (the parts switch, the Setup tree, Edit part) asks through here.
import { useCamStore } from '../../store'
import { textFor } from '../../i18n'
import { resolveMessage } from '../../notices'
import { sketchSessionStore } from '../../components/model3d/workbench/sketchSessionStore'
import { sketchSessionCommands } from '../../components/sketch3d-shared/sessionCommands'
import { formModePort } from '../../components/model3d/form/formModePort'
import { reliefModePort } from '../../components/model3d/relief/reliefModePort'
import { modelPort } from './modelPort'

/** What is open that a part switch would leave: its name in the question, and its Finish and Cancel. */
export interface OpenWork {
  readonly kind: 'sketch' | 'tool'
  /** The tool's name (a sketch's question names no tool). */
  readonly tool: string
  finish(): void
  cancel(): void
}

/** The sketch, tool or mode open now, or null. */
export function openWork(): OpenWork | null {
  const s = useCamStore.getState()
  const text = textFor('ui2-design.s2')
  const sketch = (finish: () => void, cancel: () => void): OpenWork => ({ kind: 'sketch', tool: '', finish, cancel })
  if (s.workspace === 'cam' && s.viewer.mode === 'sketch' && s.activeSketch !== null) {
    return sketch(() => useCamStore.getState().finishSketch(), () => useCamStore.getState().cancelActiveSketch())
  }
  if (s.workspace !== 'part') return null
  const cmds = sketchSessionCommands('model')
  if (sketchSessionStore.getState().active && cmds !== undefined) return sketch(() => cmds.finish(), () => cmds.cancel())
  const port = modelPort()
  const running = port.snapshot().running
  if (running !== null) {
    return { kind: 'tool', tool: resolveMessage(running.titleKey), finish: () => port.actions.apply?.(), cancel: () => port.actions.cancel?.() }
  }
  const form = formModePort.get()
  if (form?.active === true) return { kind: 'tool', tool: text('theForm'), finish: () => form.finish(), cancel: () => form.cancel() }
  const relief = reliefModePort.get()
  if (relief?.active === true) return { kind: 'tool', tool: text('theRelief'), finish: () => relief.apply(), cancel: () => relief.cancel() }
  return null
}

/** Before part `name` opens: with nothing open it may open now (true, with no question). With a
 *  sketch or tool open, ask once; Finish or Cancel closes it and answers true, Keep editing (or Esc)
 *  answers false and nothing changes. A Finish the sketch refuses keeps it open: false. */
export async function finishOpenWorkFirst(name: string): Promise<boolean> {
  const work = openWork()
  if (work === null) return true
  const text = textFor('ui2-design.s2')
  const sketch = work.kind === 'sketch'
  const cancelLabel = sketch ? text('askCancelSketch') : text('askCancelTool', { tool: work.tool })
  const choice = await useCamStore.getState().requestConfirmChoice({
    title: sketch ? text('askTitleSketch') : text('askTitleTool', { tool: work.tool }),
    body: text('askBody', { cancel: cancelLabel, name }),
    confirmLabel: text('askFinish'),
    altLabel: cancelLabel,
    cancelLabel: text('keepEditing'),
  })
  if (choice === 'cancel') return false
  if (choice === 'confirm') work.finish()
  else work.cancel()
  // a sketch's Finish is immediate, and one it refuses leaves it open; a tool applies on its own
  return !sketch || openWork() === null
}
