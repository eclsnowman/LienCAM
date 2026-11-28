import { useLayoutEffect, useRef, useState } from 'react'

/** The Jog header's step and feed. When the header is narrow the feed drops to a second line, and
 *  the "-" between them is hidden so no line ends on a dangling separator (it stays in the text,
 *  so the readout and its tooltip still read "step - feed"). Wrapping is measured, not guessed.
 *  Owner 2026-11-08: New UI uses a compact label with full units in each part's tooltip. */
export function JogReadoutParts({ step, feed, compact = false }: { step: string; feed: string; compact?: boolean }) {
  const stepRef = useRef<HTMLSpanElement | null>(null)
  const feedRef = useRef<HTMLSpanElement | null>(null)
  const [wrapped, setWrapped] = useState(false)
  useLayoutEffect(() => {
    const a = stepRef.current
    const b = feedRef.current
    if (!a || !b) return
    const measure = () => setWrapped(b.offsetTop > a.offsetTop + 1)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(a.parentElement ?? a)
    return () => ro.disconnect()
  }, [step, feed])
  return (
    <>
      <span className="control-jog-readout-part" ref={stepRef} data-tooltip={compact ? step : undefined}>
        {compact ? step.replace(/(\.\d*?[1-9])0+\b|\.0+\b/g, '$1') : step}<span className="control-jog-readout-sep" data-wrapped={wrapped || undefined}> -</span>
      </span>{' '}
      <span className="control-jog-readout-part" ref={feedRef} data-tooltip={compact ? feed : undefined}>{compact ? feed.split(' ')[0] : feed}</span>
    </>
  )
}
