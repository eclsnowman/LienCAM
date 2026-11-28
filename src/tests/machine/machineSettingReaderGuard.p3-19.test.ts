import { expect, it } from 'vitest'
import path from 'node:path'
import ts from 'typescript'
import { scanMachineSettingReaders } from './machineSettingReaderGuard.p3-19'

it('visits product readers and catches injected direct travel access on Windows and Linux', () => {
  for (const paths of [path.win32, path.posix]) {
    const root = paths.resolve('/project')
    const name = paths.join(root, 'src', 'injected-reader.ts')
    const source = 'interface MachineConfig { travel?: { z: number } }; declare const machine: MachineConfig; export const z = machine.travel?.z'
    const file = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true)
    const host = ts.createCompilerHost({ noLib: true })
    host.getSourceFile = requested => requested.replace(/\\/g, '/') === name.replace(/\\/g, '/') ? file : undefined
    const program = ts.createProgram([name], { noLib: true }, host)
    const scan = scanMachineSettingReaders(program, root, paths)
    expect(scan.visited).toEqual(['src/injected-reader.ts'])
    expect(scan.bypasses.travel).toEqual(['src/injected-reader.ts:1'])
  }
})
