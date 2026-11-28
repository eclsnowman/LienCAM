// Owner 2026-11-10 F28: Post uses the kit window; the Properties card stays available underneath.
import type { MessageKey } from '../../notices/types'
import type { WorkspaceRegistration } from '../registry/types'
import { POST_COMMANDS, togglePost } from './commands'
import { PostWorkspaceHost } from './PostSlots'
import './post.css'

const k = (name: string): MessageKey => `ui2-toolpath-post.wo3296:${name}`

export const registration: WorkspaceRegistration = {
  owner: 'post',
  // M3 File/Help: one Output group finishes the job (Post, Export G-code, Send to Control). Import,
  // Share and Save post as, and the setup sheet, are in the File menu; every command stays declared
  // below, so command search and the File menu run the same commands.
  ribbonGroups: [
    {
      id: 'post', workspace: 'toolpath', order: 60, captionKey: 'ui2-shell.wo3285:groupOutput', replaces: 'output',
      actions: [
        { id: 'post', labelKey: k('actPost'), form: 'small', commandId: 'toolpath.post', run: togglePost },
        { id: 'export', labelKey: k('actExport'), form: 'small', commandId: 'post.export' },
        { id: 'send-to-control', labelKey: k('actSendToControl'), icon: 'send-control', form: 'small', commandId: 'post.sendToControl' },
      ],
    },
  ],
  windows: [{ id: 'post-window', Component: PostWorkspaceHost, replaces: 'post-process' }],
  commands: POST_COMMANDS,
}
