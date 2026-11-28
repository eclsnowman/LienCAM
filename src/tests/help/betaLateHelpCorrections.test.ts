import { describe, expect, it } from 'vitest'
import { loadCategoryTopics } from '../../help/registry'
import type { HelpTopic } from '../../help/types'

const textOf = (topic: HelpTopic): string =>
  topic.sections.map(s => ('text' in s ? s.text : 'steps' in s ? s.steps.join(' ') : '')).join('\n')

describe('beta help: operation transfer and tool CSV wording match the shipped controls', () => {
  it('says an operation transfer uses the destination work offset and puts Keep / Next free under setup Duplicate', async () => {
    const topic = (await loadCategoryTopics('cam-operations')).find(t => t.id === 'creating-operations')!
    const text = textOf(topic)
    expect(text).toContain("uses that setup's work offset")
    expect(text).not.toMatch(/you choose between keeping the operation/i)
    expect(text).toMatch(/Duplicate, and pick Keep <offset>[^.]*Next free offset/)
  })

  it('says the CSV skip details are on the warning icon before Import, first four rows only', async () => {
    const topic = (await loadCategoryTopics('tools-holders')).find(t => t.id === 'tools-import-export')!
    const text = textOf(topic)
    expect(text).toMatch(/hover the warning icon/i)
    expect(text).toContain('up to the first four')
    expect(text).toContain('says how many tools were imported')
  })
})
