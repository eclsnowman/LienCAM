import { useEffect, type RefObject } from 'react'

// Owner 11-25: keep the Console thin at rest, easier to grab on hover/drag.
export function useConsoleScrollbar(historyRef: RefObject<HTMLDivElement | null>, enabled: boolean) {
  useEffect(() => {
    const body = historyRef.current?.parentElement
    if (!body || !enabled) return
    let dragging = false
    const nearScrollbar = (event: PointerEvent) => {
      const rect = body.getBoundingClientRect()
      const edge = Math.max(16, body.offsetWidth - body.clientWidth)
      return body.scrollHeight > body.clientHeight
        && event.clientX >= rect.right - edge && event.clientX < rect.right
        && event.clientY >= rect.top && event.clientY < rect.bottom
    }
    const setWide = (wide: boolean) => body.toggleAttribute('data-scrollbar-wide', wide)
    const move = (event: PointerEvent) => {
      if (event.pointerType !== 'touch') setWide(dragging || nearScrollbar(event))
    }
    const leave = () => { if (!dragging) setWide(false) }
    const down = (event: PointerEvent) => {
      if (event.button === 0 && event.pointerType !== 'touch' && nearScrollbar(event)) {
        dragging = true
        setWide(true)
      }
    }
    const up = (event: PointerEvent) => {
      if (!dragging) return
      dragging = false
      setWide(nearScrollbar(event))
    }
    const cancel = () => { dragging = false; setWide(false) }
    body.addEventListener('pointermove', move)
    body.addEventListener('pointerleave', leave)
    body.addEventListener('pointerdown', down)
    // Leave native thumb dragging alone; the browser delivers its release even
    // outside the body. Pointer capture here would take scrolling away from it.
    document.addEventListener('pointerup', up, true)
    document.addEventListener('pointercancel', cancel, true)
    window.addEventListener('blur', cancel)
    return () => {
      body.removeEventListener('pointermove', move)
      body.removeEventListener('pointerleave', leave)
      body.removeEventListener('pointerdown', down)
      document.removeEventListener('pointerup', up, true)
      document.removeEventListener('pointercancel', cancel, true)
      window.removeEventListener('blur', cancel)
      setWide(false)
    }
  }, [historyRef, enabled])
}
