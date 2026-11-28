// B-05, Architect condition on #532: "the configured working copy is never written back to the part's
// saved history: replay in configuration 2, then show the stored document bytes are unchanged."
//
// A part with parameters length = 40 and half = length/2 is stashed as its saved document. A real
// headless replay (the kernel the background reference check mounts) runs it in configuration
// "Short" (length = 25). Afterwards the stored archive is the same bytes and still says length = 40.
// A configuration that cannot apply refuses with its own sentence, so the configured path really ran.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ElementMap, RegenScheduler, ParameterTable, type DocumentConfiguration } from '../../doc'
import { collectDocumentArchive, resetDocumentHolder, setDocumentStorage, stashLoadedDocument } from '../../doc/documentHolder'
import { InMemoryDocumentStorage, loadDocumentArchive } from '../../doc/persist'
import { finalizeSeedArchive, newSeededModelDag } from '../../doc/seedModelArchive'
import { createLocalGeomService } from '../../geom'
import { __setModelBodyHeadlessClientFactoryForTests, resolveModelReferencesHeadless } from '../../lib/cam/modelBodyHoleRecognition'

const ITEM = 'part-b05'

async function stashPart(): Promise<void> {
  const dag = newSeededModelDag()
  const table = new ParameterTable(dag, new RegenScheduler(dag, new ElementMap()))
  await table.setExpression('length', '40')
  await table.setExpression('half', 'length/2')
  stashLoadedDocument(finalizeSeedArchive(dag), ITEM)
}

beforeEach(() => {
  resetDocumentHolder()
  setDocumentStorage(new InMemoryDocumentStorage())
  __setModelBodyHeadlessClientFactoryForTests(() => createLocalGeomService())
})
afterEach(() => {
  __setModelBodyHeadlessClientFactoryForTests(null)
  resetDocumentHolder()
})

describe('B-05: a replay in a configuration never writes the part\'s saved history', () => {
  it('replays in configuration 2, and the stored document is the same bytes after', async () => {
    await stashPart()
    const before = new Uint8Array(collectDocumentArchive(ITEM)!)
    const short: DocumentConfiguration = { name: 'Short', expressions: { length: '25', half: 'length/2' }, suppressedStepIds: [] }
    await expect(resolveModelReferencesHeadless(ITEM, new Map(), short)).resolves.toEqual([])
    const after = collectDocumentArchive(ITEM)!
    expect(Buffer.from(after).equals(Buffer.from(before)), 'stored archive bytes unchanged').toBe(true)
    expect(loadDocumentArchive(after).dag.getNode('param:length')?.payload.expression).toBe('40')
  }, 120_000)

  it('the configured path really runs: a configuration that cannot apply refuses with its sentence, and writes nothing', async () => {
    await stashPart()
    const before = new Uint8Array(collectDocumentArchive(ITEM)!)
    const bad: DocumentConfiguration = { name: 'Short', expressions: { width: '3' }, suppressedStepIds: [] }
    await expect(resolveModelReferencesHeadless(ITEM, new Map(), bad))
      .rejects.toThrow('Configuration Short sets width, which is not a parameter of this part.')
    expect(Buffer.from(collectDocumentArchive(ITEM)!).equals(Buffer.from(before))).toBe(true)
  }, 120_000)
})
