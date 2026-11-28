import { useText } from '../../i18n'
// Help Center (WO HELP-1 stage S1) - registry-backed help with a category
// index tree. Topics live in src/help/ (typed modules, lazy bodies per
// category chunk); this modal owns presentation only. Search REPLACES the
// tree with a flat filtered list (seed behavior, unchanged); clearing it
// restores the tree. Context elevation lands in stage S2.
//
// WO-413: Help also opens AT a topic from any HelpLink (openHelpTopic) and,
// when it is opened from inside another modal, as an OVERLAY over that modal
// (useHelpOpen.overlay) so the modal underneath keeps its in-progress edits;
// closing Help (X, Escape, backdrop) returns the user exactly where they were.
//
// WO-2252: a topic image whose file is a video (.mp4 / .webm) plays in place.
// Help videos are walkthroughs of an example project kept beside them
// (public/help/<topic>/<name>.camproject): the steps section that follows the
// video sits beside it, and "Open this example" opens that project on the
// Model screen.

import { useEffect,useState } from 'react'
import { closeHelp } from '../../help/helpOpen'
import { askBeforeReplacingProject,useCamStore } from '../../store'

/**
 * A Help video. The file is fetched and played from a blob of the right type,
 * so it plays and seeks the same from the web server and from the desktop
 * build's file handler (which answers whole files, with no byte ranges and no
 * video MIME type).
 */
export function HelpVideo({ src, alt }: { src: string; alt: string }) {
  useText('app-shell-settings-menus')
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    let objectUrl: string | null = null
    setUrl(null)
    void fetch(src)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        return r.blob()
      })
      .then((blob) => {
        if (!live) return
        const type = /\.webm$/i.test(src) ? 'video/webm' : 'video/mp4'
        objectUrl = URL.createObjectURL(new Blob([blob], { type }))
        setUrl(objectUrl)
      })
      .catch((error: unknown) => {
        console.error(`Help video ${src} could not be loaded: ${error instanceof Error ? error.message : String(error)}`)
      })
    return () => {
      live = false
      if (objectUrl !== null) URL.revokeObjectURL(objectUrl)
    }
  }, [src])
  return (
    <figure className="help-video" style={{ margin: 0 }}>
      <video
        data-testid="help-video"
        data-src={src}
        src={url ?? undefined}
        controls
        playsInline
        preload="metadata"
        aria-label={alt}
        style={{ display: 'block', width: '100%', aspectRatio: '16 / 9', background: 'var(--surface-page)', border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)' }}
      />
      <figcaption>{alt}</figcaption>
    </figure>
  )
}

/** Opens a Help example project the way Open does, then shows it on the Model screen. */
export async function openExample(url: string) {
  if (!await askBeforeReplacingProject('open')) return
  const store = useCamStore.getState()
  const requestId = store.beginProjectOpen()
  let text: string
  try {
    const r = await fetch(url)
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    text = await r.text()
  } catch (error) {
    useCamStore.getState().failProjectOpenRead(requestId, 'error', `${url}: ${error instanceof Error ? error.message : String(error)}`)
    return
  }
  closeHelp()
  const before = useCamStore.getState().project
  await useCamStore.getState().loadProjectFromFile(text, requestId)
  if (useCamStore.getState().project !== before) await useCamStore.getState().enterModelWorkspace()
}
