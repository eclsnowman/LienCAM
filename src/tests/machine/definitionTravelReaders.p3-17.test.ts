// Owner 2026-11-23, P3-17: defined machines read their travel span, never a stale flat field.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { machineRecord } from '../../kernel/world/machine'
import { overviewFacts } from '../../lib/machine/overviewFacts'
import { machineTravel, type MachineConfig } from '../../types'

it('uses definition travel throughout machine readers without rewriting the saved record', () => {
  const machine = JSON.parse(readFileSync('docs/machine/profiles/LienCNCV2.machine.json', 'utf8')) as MachineConfig
  const saved = JSON.stringify(machine)
  const expected = { x: 738, y: 724.5, z: 129.1 }
  expect(machine.travel?.z).toBe(129.2)
  expect(machineTravel(machine)).toEqual(expected)
  expect(machineRecord(machine).travel).toEqual(expected)
  expect(overviewFacts(machine).machine).toContain('Travel: X 738 x Y 724.5 x Z 129.1 mm')
  expect(JSON.stringify(machine)).toBe(saved)

  // Scan all production source for direct Z reads, and whole-vector reads on
  // the display/planning routes (including bed overrides and hydration).
  const readerFiles = new Set([
    'ui2/machine/OverviewPage.tsx', 'ui2/machine/overviewTiles.ts', 'ui2/home/StartWindow.tsx',
    'ui2/setup/setupWorkflow.ts', 'ui2/view/BedSceneSync.tsx', 'ui2/view/bedScene.ts',
    'components/viewport/Viewport.tsx', 'components/machine/ProgramPreview.tsx',
    'components/machine/definition/MachineArea.tsx', 'lib/machine/overviewFacts.ts',
    'lib/machine/machineSession.ts', 'kernel/world/machine.ts', 'lib/post/validate.ts',
  ])
  const stale: string[] = []
  const scan = (folder: string) => {
    for (const entry of readdirSync(join('src', folder), { withFileTypes: true })) {
      const file = folder ? `${folder}/${entry.name}` : entry.name
      if (entry.isDirectory()) { if (file !== 'tests') scan(file); continue }
      if (!/\.tsx?$/.test(file)) continue
      const source = readFileSync(join('src', file), 'utf8')
      // The accessor itself owns legacy fallback reads.
      const inspected = file === 'types/index.ts'
        ? source.replace(/export function machineTravel\([\s\S]*?\n}/, body => body.replace(/[^\n]/g, ' ')) : source
      inspected.split('\n').forEach((line, index) => {
        if (/\.travel\s*(?:\?\.|\.)\s*z\b/.test(line)
          || (readerFiles.has(file) && /\b(?:machine|profile|draft|m)\??\.travel\b|\bmachineOfBed\([^)]*\)\.travel\b/.test(line))) {
          stale.push(`${file}:${index + 1}: ${line.trim()}`)
        }
      })
    }
  }
  scan('')
  expect(stale, 'Machine readers must use machineTravel()').toEqual([])
})
