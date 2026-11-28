// SPDX-License-Identifier: MIT OR Apache-2.0
// WO-3349: an unknown command id answers with the closest ids it could have meant
// (SolidCraft round-4 item 6, docs/research/solidcraft-recon/ROUND-4.md:189-191).
//
// Adapted from SolidCraft at pin 29acaf8642e987f02679ead4c3bde7f57e4cb514
// (MIT OR Apache-2.0), crates/mcp/src/tools.rs `command_error`: a normalized edit
// distance inside max(2, len / 4), or a dotted word the two ids share. The wording
// and the code here are ours.
//
// Why it exists: an agent that writes `model.extrud` gets a refusal either way, but
// "Closest: model.extrude" ends the round trip in one call instead of three. And an
// agent that packs arguments into the id (`model.parameter.set width=40`) is told the
// rule it broke, because no amount of guessing finds that id.
//
// Pure and dependency-free: the registry hands in its own ids.

/** Letters and digits only, lower case: `model.extrude`, `model_extrude` and
 *  `Model.Extrude` are the same id to a caller who mistyped a separator. */
export function normalizeCommandId(id: string): string {
  return id.toLowerCase().replace(/[^a-z0-9]/g, '')
}

/** The words of a dotted id, lower case: `model.parameter.set` -> [model, parameter, set]. */
function wordsOf(id: string): string[] {
  return id.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word !== '')
}

/** The id's own words, without the family word every id shares (`model`): the words a
 *  typo has to hit to be worth naming. */
function distinctWordsOf(id: string): string[] {
  return wordsOf(id).slice(1)
}

/** Levenshtein distance, two rows. */
export function editDistance(a: string, b: string): number {
  if (a === b) return 0
  if (a.length === 0) return b.length
  if (b.length === 0) return a.length
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const current = [i]
    for (let j = 1; j <= b.length; j++) {
      const substitution = previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      current[j] = Math.min(current[j - 1] + 1, previous[j] + 1, substitution)
    }
    previous = current
  }
  return previous[b.length]
}

/** Up to `limit` ids that `id` was probably meant to be, nearest first. */
export function closestCommandIds(id: string, known: readonly string[], limit = 3): string[] {
  const wanted = normalizeCommandId(id)
  const wantedWords = new Set(distinctWordsOf(id))
  const scored: Array<{ id: string; distance: number }> = []
  for (const candidate of known) {
    if (candidate === id) continue
    const normalized = normalizeCommandId(candidate)
    const distance = editDistance(wanted, normalized)
    const near = distance <= Math.max(2, Math.floor(normalized.length / 4))
    // The direction of the typo matters as well as its size: `model.extrude` and
    // `model.extrude.thin` share the word a caller is usually reaching for.
    const sharesWord = wantedWords.size > 0 && distinctWordsOf(candidate).some((word) => word.length >= 3 && wantedWords.has(word))
    if (near || sharesWord) scored.push({ id: candidate, distance })
  }
  scored.sort((a, b) => a.distance - b.distance || a.id.length - b.id.length || (a.id < b.id ? -1 : 1))
  return scored.slice(0, limit).map((entry) => entry.id)
}

/** True when the id looks like a command plus its arguments: `model.parameter.set width=40`. */
export function looksLikePackedArguments(id: string): boolean {
  return /[\s={}()[\],;:"']/.test(id)
}

/** The id up to its first argument: `model.parameter.set width=40` -> `model.parameter.set`. */
export function commandIdOf(id: string): string {
  const cut = id.search(/[\s={}()[\],;:"']/)
  return cut < 0 ? id : id.slice(0, cut)
}

/** The refusal for an id no command has: what it is, the closest ids, and -- when the
 *  id carries arguments -- the rule that arguments are not part of an id. One sentence
 *  plus its remedy, the shape every refusal here keeps (agentChannel.wo2995). */
export function unknownCommandMessage(id: string, known: readonly string[]): string {
  // An id that carries its arguments is answered with the command it starts with: there
  // is nothing to guess when the prefix is a real id.
  const base = commandIdOf(id)
  const wanted = normalizeCommandId(base)
  const exact = known.find((candidate) => normalizeCommandId(candidate) === wanted)
  const closest = exact === undefined ? closestCommandIds(base, known) : [exact]
  let sentence = `"${id}" is not a model command`
  if (closest.length > 0) sentence += `; closest: ${closest.join(', ')}`
  if (looksLikePackedArguments(id)) sentence += ", and ids carry no parameters (send them as the call's arguments)"
  return `${sentence}. Ask for the list of commands to see what is available.`
}
