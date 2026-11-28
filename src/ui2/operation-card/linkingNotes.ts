/** Generated notes may be absent or malformed in a saved project. */
export function linkingNotesOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((note): note is string => typeof note === 'string') : []
}
