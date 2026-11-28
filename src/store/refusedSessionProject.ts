// The browser session project an older LienCAM saved that this version refuses to
// open (WO-3357 sketches without layers, ADR-0040). Before this, the upgrade put a
// fresh project in its place and said so only on the developer console, and the
// next autosave overwrote the old work for good. Now the refused project is kept
// once on this computer and the console line offers it as a file.
import { operatorText } from '../i18n/locales/en/console-and-operator-messages'
import { saveFile, safeFilenameComponent } from '../lib/saveFile'
import { readRegisteredLocalData, writeRegisteredLocalData } from './persistedKeys'

/** Keep the refused project's saved JSON. Never overwrites a copy already kept.
 *  True when a copy is kept (now or earlier); false when storage refused it. */
export function keepRefusedSessionProject(project: unknown): boolean {
  try {
    if (readRegisteredLocalData('refusedSessionProject') !== null) return true
    writeRegisteredLocalData('refusedSessionProject', JSON.stringify(project))
    return readRegisteredLocalData('refusedSessionProject') !== null
  } catch {
    return false
  }
}

export function hasKeptSessionProject(): boolean {
  try {
    return readRegisteredLocalData('refusedSessionProject') !== null
  } catch {
    return false
  }
}

/** Save the kept project as a .camproject file. The kept copy stays. */
export async function saveKeptSessionProject(): Promise<string | null> {
  const text = readRegisteredLocalData('refusedSessionProject')
  if (text === null) return null
  let name = ''
  try { name = String((JSON.parse(text) as { name?: unknown })?.name ?? '') } catch { /* name stays empty */ }
  const base = safeFilenameComponent(name, operatorText('refusedSessionFileName'))
  return saveFile(`${base} (older version).camproject`, text, 'application/json')
}
