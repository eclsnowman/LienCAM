// M3 B1: the name an imported part takes. A file's own embedded part name wins (CAM-13, Q-33), unless
// it is a CAD program's default ("Part 1", "Body1", "Untitled"), which says nothing about the part: then
// the file name does.
const CAD_DEFAULT_NAME = /^(part|body|solid|component|untitled)[\s_-]*\d*$/i

export function isCadDefaultName(name: string): boolean {
  return CAD_DEFAULT_NAME.test(name.trim())
}

/** The imported part's name: the embedded name, or the file name without its extension when the
 *  embedded name is missing or a CAD default. */
export function importedPartName(embedded: string | undefined, fileName: string): string {
  const fromFile = fileName.replace(/\.[^.]+$/, '')
  return embedded === undefined || isCadDefaultName(embedded) ? fromFile : embedded
}
