// Owner 11-25 (card answer on #2318): "Have a way to indicate the problem, have hover text for clarity
// at the area of the problem ... avoid writing novels across the UI ... keep messages brief, focus on
// what they need to do to rectify them." A warning beside a control is this sign: the warning colour
// and the warn glyph, its words in the kit tooltip on hover and keyboard focus, and as its (visually hidden) text
// for assistive technology. The sentence is never printed on the card. P11-14 round 2: errors use it too (tone error).
import { Icon } from '../actions/icon'
import { useTooltip } from '../surfaces/tooltip'
import './warn-sign.css'

/** `tone` error is for what the software cannot do (red); warn (orange) for what it will do but
 *  the operator may not want. */
export function WarnSign({ text, testId, className, tone = 'warn' }: { text: string; testId?: string; className?: string; tone?: 'warn' | 'error' }) {
  const { props, tip } = useTooltip(text)
  return (
    <>
      <span
        {...props}
        className={className === undefined ? 'ui2-warn-sign' : `ui2-warn-sign ${className}`}
        role="note"
        tabIndex={0}
        data-testid={testId}
        data-tone={tone}
      >
        <Icon id="warn" />
        {/* the words, for screen readers and copy; drawn only in the tooltip */}
        <span className="kit-sign-words">{text}</span>
      </span>
      {tip}
    </>
  )
}
