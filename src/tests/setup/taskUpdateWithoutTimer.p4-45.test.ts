import { describe, expect, it } from 'vitest'
import { installTaskUpdateWithoutTimer, TASK_UPDATE_AS_EVENT } from './taskUpdateWithoutTimer'

describe('P4-45 onTaskUpdate is sent without a reply timer', () => {
  it('is installed on this worker by the global setup file', () => {
    const state = (globalThis as { __vitest_worker__?: { rpc: Record<symbol, unknown> } }).__vitest_worker__
    expect(state?.rpc[TASK_UPDATE_AS_EVENT]).toBe(true)
  })

  it('sends onTaskUpdate as an event and leaves other calls alone', async () => {
    const sent: string[] = []
    const call = (name: string) => Object.assign(async () => { sent.push(`call ${name}`); return 'reply' }, {
      asEvent: (...args: unknown[]) => { sent.push(`event ${name} ${JSON.stringify(args)}`) },
    })
    const state = { rpc: { onTaskUpdate: call('onTaskUpdate'), fetch: call('fetch') } as Record<string | symbol, unknown> }
    expect(installTaskUpdateWithoutTimer(state)).toBe(true)
    expect(installTaskUpdateWithoutTimer(state)).toBe(false)
    const rpc = state.rpc as Record<string, (...args: unknown[]) => Promise<unknown>>
    await expect(rpc.onTaskUpdate([['id', { state: 'pass' }]], [])).resolves.toBeUndefined()
    await expect(rpc.fetch('x')).resolves.toBe('reply')
    expect(sent).toEqual(['event onTaskUpdate [[["id",{"state":"pass"}]],[]]', 'call fetch'])
  })
})
