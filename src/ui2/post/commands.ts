// WO-3296: Post's command declarations. `toolpath.post` is the id other lanes call to open Post
// (M2 seam). The Export group runs the open view's own handlers, which check what they check
// today (nothing selected, errors in the program) and say so through the console as before.
import { READY, type CommandSpec } from '../../commands'
import type { MessageKey } from '../../notices/types'
import { useCamStore } from '../../store'
import { postActions, whenActionsBound } from './postHosts'
import { sendSetupToControl } from '../../components/machine/setupForControl'
import { enterWorkspace, workspaceIdFor } from '../shell/workspaces'
import type { PostActions } from '../../components/modals/PostProcessModal'
import type { CommandContext } from '../../commands'
import { namedSetup, targetsOf } from '../workflow/targets'
import { exportSetupProgram } from '../workflow/workflowActions'

const k = (name: string): MessageKey => `ui2-toolpath-post.wo3296:${name}`

export const POST_MODAL = 'post-process'

/** Opens the Post view, or closes it when it is open. */
export function togglePost(): void {
  const s = useCamStore.getState()
  if (s.activeModal === POST_MODAL) s.closeModal()
  else s.openModal(POST_MODAL)
}

/** Runs one of the open view's actions. With the view closed (the File menu, command search), it
 *  opens Post in Toolpath and runs the action once the view is up, so one press does the job. */
function viaView(pick: (a: PostActions) => () => void): () => void {
  return () => {
    const actions = postActions()
    if (actions) { pick(actions)(); return }
    const s = useCamStore.getState()
    const here = workspaceIdFor(s.workspace, s.viewer.mode)
    if (here !== 'toolpath' && here !== 'simulate') enterWorkspace('toolpath')
    useCamStore.getState().openModal(POST_MODAL)
    whenActionsBound(a => pick(a)())
  }
}

/** Send to Control: with the Post view open, its own Send (the program it shows, hand edits
 *  included); with it closed, the active setup loads in Control through Control's Load ▸ Setup and
 *  the Control tab opens (M3 B7, first-time-user review: one click sends). */
function sendToControl(ctx?: CommandContext): void {
  // W4: a named setup is sent as it is (Control posts it through Load ▸ Setup), whatever the
  // Post view shows
  const named = targetsOf(ctx).setupId
  if (named !== undefined) { sendSetupToControl(namedSetup(named).id); enterWorkspace('control'); return }
  const actions = postActions()
  if (actions) { actions.sendToControl(); return }
  const { project } = useCamStore.getState()
  const setupId = project.activeSetupId ?? project.setups[0]?.id
  if (setupId === undefined) { useCamStore.getState().openModal(POST_MODAL); return }
  sendSetupToControl(setupId)
  enterWorkspace('control')
}

/** W4: Export with a setup named posts that setup as its own program with the machine's
 *  controller and saves it, with no Post view; without one, the open view's Export, as before. */
function exportRun(ctx?: CommandContext): Promise<void> | void {
  const { setupId } = targetsOf(ctx)
  if (setupId !== undefined) return exportSetupProgram(setupId)
  viaView(a => a.exportGcode)()
}

const spec = (id: `${string}.${string}`, label: string, group: string, run: (ctx?: CommandContext) => void | Promise<void>): CommandSpec => ({
  id, labelKey: k(label), place: 'toolpath', group, kind: 'momentary', availability: () => READY, run,
})

export const POST_COMMANDS: readonly CommandSpec[] = [
  spec('toolpath.post', 'actPost', 'post', togglePost),
  spec('post.importPost', 'actImportPost', 'post', viaView(a => a.importPost)),
  spec('post.sharePost', 'actSharePost', 'post', viaView(a => a.sharePost)),
  spec('post.savePostAs', 'actSavePostAs', 'post', viaView(a => a.savePostAs)),
  spec('post.export', 'actExport', 'export', exportRun),
  spec('post.setupSheet', 'actSetupSheet', 'export', viaView(a => a.setupSheet)),
  spec('post.sendToControl', 'actSendToControl', 'export', sendToControl),
]
