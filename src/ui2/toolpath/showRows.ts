// WO-3296: the Toolpath rows of the Show card: the roughing stock preview "In the view" (stock,
// model, fixtures, work origin and grid are the view lane's rows, the same in every workspace), then
// "Toolpath moves", each with the colour the viewport draws it in (helix with ramp, lead-in with
// lead-out), and each only while the toolpaths have that move.
import { useCamStore } from '../../store'
import { toolpathRolesPresent } from '../../lib/viewport/toolpathRoles'
import type { MessageKey } from '../../notices/types'
import { ROLE_TOKENS } from '../../theme/viewportColors'
import type { ShowRowRegistration } from '../registry/types'

const k = (name: string): MessageKey => `ui2-toolpath-post.wo3296:${name}`

/** The Show card's move rows: id, word key, and the viewport move roles each row shows or hides. */
export const MOVE_ROWS = [
  ['cut', 'roleCut', ['cut']], ['rapid', 'roleRapid', ['rapid']],
  ['fast_traverse', 'roleFastTraverse', ['fast_traverse']], ['helix', 'roleHelixRamp', ['helix', 'ramp']],
  ['plunge', 'rolePlunge', ['plunge']], ['retract', 'roleRetract', ['retract']], ['finish', 'roleFinish', ['finish']],
  ['link', 'roleLink', ['link']],
  ['stepover', 'roleStepover', ['stepover']], ['wall_follow', 'roleWallFollow', ['wall_follow']],
  ['lead_in', 'roleLead', ['lead_in', 'lead_out']], ['loop_back', 'roleLoopBack', ['loop_back']],
] as const

const hiddenNow = (roles: readonly string[]) => roles.filter(r => useCamStore.getState().viewer.hiddenToolpathRoles.includes(r))

export const TOOLPATH_SHOW_ROWS: readonly ShowRowRegistration[] = [
  {
    id: 'toolpath-roughing-preview',
    workspace: 'toolpath',
    order: 190,
    group: 'view',
    labelKey: k('showRoughingPreview'),
    isOn: s => s.viewer.showRoughingPreview,
    toggle: () => useCamStore.getState().toggleViewerFlag('showRoughingPreview'),
  },
  ...MOVE_ROWS.map(([id, key, roles], i): ShowRowRegistration => ({
    id: `toolpath-role-${id}`,
    workspace: 'toolpath',
    order: 300 + i,
    group: 'moves',
    swatchVar: ROLE_TOKENS[roles[0]] as `--${string}`,
    labelKey: k(key),
    present: s => toolpathRolesPresent(s.project).some(r => (roles as readonly string[]).includes(r)),
    // on while every role of the row shows; pressing shows the hidden ones, or hides them all
    isOn: s => roles.every(r => !s.viewer.hiddenToolpathRoles.includes(r)),
    toggle: () => {
      const hidden = hiddenNow(roles)
      for (const r of hidden.length > 0 ? hidden : roles) useCamStore.getState().toggleToolpathRole(r)
    },
  })),
]
