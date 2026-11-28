import { machineControllerDefinition } from '../../types'
import { machineVacuumCapability, type MachineConfig } from '../../types'
import { prepareProgram, type StreamLine } from './text'

export interface OmittedAccessories {
  noSpindle?: boolean
  noCoolant?: boolean
}

// Program flow, tool changes and spindle control cannot become coolant merely
// because an output definition uses the same number.
const RESERVED = new Set([0, 1, 2, 3, 4, 5, 6, 30])
export function coolantMCodes(machine?: MachineConfig): number[] {
  const codes = new Set([7, 8, 9])
  const add = (word: string | null | undefined) => {
    const match = /^M(\d+)$/i.exec(word ?? '')
    if (match && !RESERVED.has(Number(match[1]))) codes.add(Number(match[1]))
  }
  add(machineVacuumCapability(machine)?.onCode)
  for (const output of machineControllerDefinition(machine)?.outputs ?? []) {
    if (output.besideWord || !output.role) continue
    add(output.onCode)
    add(output.offCode)
  }
  return [...codes].sort((a, b) => a - b)
}

/** Remove only accessory words, retaining comments, labels and every other
 * byte. Scan atoms so letters inside parameters/expressions are never words. */
export function omitAccessoryWords(line: string, options: OmittedAccessories, coolant: readonly number[]): string {
  let out = ''
  let at = 0
  const atom = (start: number): number => {
    let end = start
    if (line[end] === '[') {
      let depth = 0
      do {
        if (line[end] === '[') depth++
        if (line[end] === ']') depth--
        end++
      } while (end < line.length && depth > 0)
    } else if (line[end] === '#') {
      end++
      if (line[end] === '<') {
        while (end < line.length && line[end] !== '>') end++
        if (end < line.length) end++
      } else if (line[end] === '[') end = atom(end)
      else end += /^\d+/.exec(line.slice(end))?.[0].length ?? 0
    }
    return end
  }
  while (at < line.length) {
    if (line[at] === ';') return out + line.slice(at)
    if (line[at] === '(') {
      const close = line.indexOf(')', at + 1)
      const end = close < 0 ? line.length : close + 1
      out += line.slice(at, end)
      at = end
      continue
    }
    const protectedEnd = atom(at)
    if (protectedEnd > at) {
      out += line.slice(at, protectedEnd)
      at = protectedEnd
      continue
    }
    const word = /^([A-Za-z])([ \t]*[+-]?(?:\d+(?:\.\d*)?|\.\d+))/.exec(line.slice(at))
    const letter = line[at].toUpperCase()
    let end = at + (word?.[0].length ?? 0)
    if (!word && letter === 'S') {
      const value = at + 1 + (/^[ \t]*/.exec(line.slice(at + 1))?.[0].length ?? 0)
      end = atom(value)
      if (end === value) end = at
    }
    const remove = (options.noSpindle && (letter === 'S' && end > at
      || letter === 'M' && word && [3, 4, 5].includes(Number(word[2]))))
      || (options.noCoolant && letter === 'M' && word && coolant.includes(Number(word[2])))
    if (remove) {
      at = end
    } else if (end > at) {
      out += line.slice(at, end)
      at = end
    } else out += line[at++]
  }
  return out
}

export function motionLines(gcode: string, coolant: readonly number[]): StreamLine[] {
  return prepareProgram(gcode).lines.flatMap(line => {
    const text = omitAccessoryWords(line.text, { noSpindle: true, noCoolant: true }, coolant).trim()
    return !text || /^\/?\s*(?:N(?:\s*\d)+(?:\.\d+)?\s*)?$/i.test(text) ? [] : [{ ...line, text }]
  })
}
