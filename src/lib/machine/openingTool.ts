import { stripGcodeComments } from '../gcode/text'

/** The tool a program names before its first move (owner 11-20: every tool change, the file's first
 *  one too, runs the same change; the tool in the spindle at a start is unknown).
 *  A T word counts with or without M6 on its line: a GRBL post names its first tool with a bare
 *  `T2`, and `G43 H<n>` then applies that tool's length.
 *  P0-79: a file that never names its tool before turning on a tool length (`G43 H3`, no T word
 *  before it) opens with tool 3 too - its length is the one in force from that line, so the start
 *  runs the same change for it (measured, or zeroed) instead of taking an older table length.
 *  Null when neither a T before the first move nor a G43 H before any T is found. */
export function openingTool(text: string): { tool: number; line: number } | null {
  const lines = text.split(/\r?\n/)
  let found: { tool: number; line: number } | null = null
  let moved = false
  for (let i = 0; i < lines.length; i++) {
    const code = stripGcodeComments(lines[i]).toUpperCase()
    if (code.trim() === '') continue
    const t = /(?:^|[^A-Z])T\s*(\d+)(?![\d.])/.exec(code)
    if (t) {
      // A T word only after the first move: the file names its tool later, as before.
      if (moved) return found
      found = { tool: Number(t[1]), line: i + 1 }
    }
    if (found === null) {
      const h = /(^|[^A-Z\d.])G\s*0*43(?![\d.])/.test(code) ? /(?:^|[^A-Z])H\s*(\d+)(?![\d.])/.exec(code) : null
      if (h && Number(h[1]) > 0) return { tool: Number(h[1]), line: i + 1 }
    }
    if (isMotionLine(code)) {
      if (found !== null) return found
      moved = true
    }
  }
  return found
}

function isMotionLine(code: string): boolean {
  // G10 / G92 / G43 lines carry axis-like words that do not move the machine.
  if (/(^|[^A-Z\d.])G\s*0*(10|92|43(\.\d)?|49)(?![\d.])/.test(code)) return false
  return /(^|[^A-Z])[XYZABC]\s*[-+.\d]/.test(code)
}
