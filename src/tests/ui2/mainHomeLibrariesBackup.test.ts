// @vitest-environment jsdom
//
// Main Home's Block library and Project templates move to another PC with Backup: the shop-data
// bundle carries both, the backup inventory names them as one collection, and Restore (then the
// reload Restore always does) brings them back on a computer that had neither.
import { beforeEach, describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { createShopDataBackup, inspectShopData, previewShopDataRestore, restoreShopDataBackup } from '../../store/userSpaceStorage'
import { blockLibrary, projectTemplates } from '../../ui2/home/libraryStores'
import type { LibraryBlock, ProjectTemplate } from '../../ui2/home/libraryModel'
import type { MachineConfig } from '../../types'

const options = () => ({ durableStorage: null, legacyStorage: window.localStorage })
const BLOCK: LibraryBlock = {
  id: 'b-cbore', name: 'M6 counterbore', savedAt: '2026-11-01T12:00:00.000Z',
  members: { entities: [{ id: 'c', kind: 'circle', construction: false, center: { x: 0, y: 0 }, radius: 5.5 }] as LibraryBlock['members']['entities'], constraints: [], dimensions: [] },
}
const TEMPLATE: ProjectTemplate = {
  id: 't-vise', name: 'Vise job', savedAt: '2026-11-01T12:00:00.000Z',
  machine: { id: 'm1', name: 'Shop router' } as unknown as MachineConfig, beds: [], setups: [],
}
type Bundle = { schema: string; schemaVersion: number; createdAt: string; storageKey: string; checksum: string; content: { manifest: { id: string }[] } & Record<string, unknown> }
const { canonicalJson } = await import(pathToFileURL(path.resolve(__dirname, '../../../e2e/sandbox/upgradeKeepsSetup.mjs')).href) as { canonicalJson(v: unknown): string }
/** A backup as the app made it before the libraries collection existed: no row for it. */
function withoutLibrariesRow(text: string): string {
  const b = JSON.parse(text) as Bundle
  const content = { ...b.content, manifest: b.content.manifest.filter(m => m.id !== 'shared-libraries') }
  const unsigned = { schema: b.schema, schemaVersion: b.schemaVersion, createdAt: b.createdAt, storageKey: b.storageKey, content }
  return JSON.stringify({ ...unsigned, checksum: createHash('sha256').update(canonicalJson(unsigned), 'utf8').digest('hex') })
}
/** A fresh app run reads the lists again (Restore reloads the page). */
function reload() { blockLibrary.resetForTest(); projectTemplates.resetForTest() }

beforeEach(() => { window.localStorage.clear(); reload() })

describe('Backup / move to another PC carries the Main Home libraries', () => {
  it('backs up the Block library and Project templates and restores them on an empty computer', async () => {
    blockLibrary.add(BLOCK)
    projectTemplates.add(TEMPLATE)
    const backup = await createShopDataBackup(options())
    const records = (JSON.parse(backup.text) as { content: { localRecords: Record<string, string> } }).content.localRecords
    expect(Object.keys(records), 'the bundle carries both libraries').toEqual(
      expect.arrayContaining(['liencam.ui2.blockLibrary', 'liencam.ui2.projectTemplates']))

    const row = (await inspectShopData(options())).collections.find(c => c.id === 'shared-libraries')
    expect(row, 'Backup lists the libraries as one collection').toBeDefined()
    expect(row!.itemCount, 'one block and one template').toBe(2)

    // the other PC: nothing kept yet
    window.localStorage.clear()
    reload()
    expect(blockLibrary.read()).toEqual([])
    await restoreShopDataBackup(backup.text, options())
    reload()
    expect(blockLibrary.read()).toEqual([BLOCK])
    expect(projectTemplates.read()).toEqual([TEMPLATE])
  })

  it('a backup made before this collection restores, and its preview says the libraries here are replaced', async () => {
    const older = withoutLibrariesRow((await createShopDataBackup(options())).text)
    blockLibrary.add(BLOCK)
    projectTemplates.add(TEMPLATE)
    const preview = await previewShopDataRestore(older, options())
    const row = preview.differences.find(d => d.id === 'shared-libraries')
    expect(row, 'the preview names the libraries').toMatchObject({ currentCount: 2, incomingCount: 0, notInBackup: true })
    await restoreShopDataBackup(older, options())
    reload()
    expect(blockLibrary.read(), 'Restore replaced them, as the preview said').toEqual([])
  })
})
