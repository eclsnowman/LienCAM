// Owner 2026-11-10 F28: Post does not fit the Properties bar at the machine's window size.
// Keep the content and posting session together in the kit window; Escape uses the dialog stack.
import { useCallback, useMemo } from 'react'
import { usePostSession, type PostEmbed } from '../../components/modals/PostProcessModal'
import { Window } from '../../components/kit'
import { useText } from '../../i18n'
import { useCamStore } from '../../store'
import { SafeZNotice } from '../machine/SafeZNotice'
import { bindActions, setCardHost, useHosts } from './postHosts'
import { POST_CARD_SLOT_ID, PostCard } from './PostCard'

/** The existing Post content's portal target, now hosted in the Post window. */
export function PostCardSlot() {
  const ref = useCallback((el: HTMLDivElement | null) => setCardHost(el), [])
  const machine = useCamStore(s => s.project.machine)
  return (
    <div className="ui2-post-card-wrap">
      <SafeZNotice machine={machine} where="post" />
      <div className="ui2-post-card-slot" id={POST_CARD_SLOT_ID} ref={ref} data-testid="ui2-post-card-slot" />
    </div>
  )
}

export function PostWorkspaceHost() {
  const { card } = useHosts()
  const embed = useMemo<PostEmbed>(() => ({ card, bindActions }), [card])
  const open = useCamStore(s => s.activeModal === 'post-process')
  const close = useCamStore(s => s.closeModal)
  const s = usePostSession(embed)
  const words = useText('setup-stock-tools-machine-post')
  return (
    <>
      <Window open={open} testId="post-window"
        title={words('PostProcessModal.post_process', {
          value1: s?.project.name?.trim() || words('PostProcessModal.project'),
          value2: s ? words('PostProcessModal.setup_operation', {
            value1: s.setupCount, value2: s.setupCount === 1 ? '' : 's',
            value3: s.selectedOpCount, value4: s.selectedOpCount === 1 ? '' : 's',
          }) : '',
        })}
        onClose={close} closeLabel={words('PostProcessModal.close')}
      >
        <PostCardSlot />
      </Window>
      {s && <PostCard embed={embed} s={s} />}
    </>
  )
}
