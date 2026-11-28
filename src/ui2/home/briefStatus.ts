// P2-28 (owner 11-22: "brevity in messages is not the teams strong suit"): the status line shows
// every console line in about six words, e.g. "Hole F4: face gone, pick again". The whole line is
// its tooltip. One rule for every source, so no writer has to remember it.

/** Words the status line shows at most. */
export const BRIEF_WORDS = 6

const PHRASES: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bthe picked (?:edge or face|face or edge)\b/gi, 'face'],
  [/\b(?:is|are) no longer (?:on the model|in the project|in the document|there)\b/gi, 'gone'],
  [/\bpick it again\b/gi, 'pick again'],
  [/\b(?:and )?try again\b/gi, 'retry'],
  [/\bcould not\b/gi, "can't"],
  [/\bcannot\b/gi, "can't"],
  [/\bdoes not\b/gi, "doesn't"],
  [/\bdo not\b/gi, "don't"],
  [/\bis not\b/gi, "isn't"],
  [/\bare not\b/gi, "aren't"],
  [/\bhas no\b/gi, 'no'],
]

const words = (s: string) => s.split(/\s+/).filter(Boolean)

/** The status line's words for one console line; the line itself stays the tooltip. */
export function briefStatus(message: string): string {
  let text = message.trim()
    .replace(/^\[[^\]]*\]\s*/, '')
    .replace(/^([^:]{1,40}?) refused:/, '$1:')
  for (const [pattern, short] of PHRASES) text = text.replace(pattern, short)
  // Asides in brackets are detail.
  text = text.replace(/\s*\([^()]*\)/g, '')
  // The first sentence only ("..." is not a sentence end).
  text = text.split(/(?<!\.)[.!?](?=\s|$)/)[0].trim()
  // An article after the subject's colon is noise.
  text = text.replace(/:\s+(?:the|a|an)\s+/i, ': ')
  // Clauses: the first, then the next ones while they fit.
  const clauses = text.split(/\s+[-–—]\s+|;\s+/).map(c => c.trim()).filter(Boolean)
  let out = clauses[0] ?? ''
  for (const clause of clauses.slice(1)) {
    const next = `${out}, ${clause}`
    if (words(next).length > BRIEF_WORDS) break
    out = next
  }
  const all = words(out)
  if (all.length > BRIEF_WORDS) out = `${all.slice(0, BRIEF_WORDS).join(' ').replace(/[,:;]$/, '')}…`
  return out.replace(/(?<!\.)[.:;,]$/, '')
}
