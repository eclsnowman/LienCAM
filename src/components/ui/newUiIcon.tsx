// The one way a file shared by both UIs draws its icons (WO-3395 C2 pattern, icon audit): in the New UI
// each icon is the matching chrome glyph (chromeGlyphs.ts: monochrome, the current colour, a 1.5 stroke on
// the 16 grid), so every surface shows one icon look; the Classic UI keeps the stock icon it has always
// drawn. A shim module (machine/controlIcons.tsx, ui/sharedIcons.tsx) exports the same names as the stock
// set, each made here.
import { forwardRef, type CSSProperties, type ReactElement, type Ref } from 'react'
import type { LucideIcon, LucideProps } from 'lucide-react'
import { Glyph } from '../kit/actions/Glyph'
import { useNewUi } from '../../ui2/newUiSwitch'

type StockRender = (props: LucideProps, ref: Ref<SVGSVGElement>) => ReactElement

// `stock` draws the Classic icon as a plain JSX tag (StockName), so the overlay authoring lint can
// prove what it renders
export function newUiIcon(stock: StockRender, glyph: string): LucideIcon {
  const C = forwardRef<SVGSVGElement, LucideProps>(function NewUiIcon(props, ref) {
    const ui2 = useNewUi()
    if (!ui2) return stock(props, ref)
    const size = typeof props.size === 'number' ? props.size : Number(props.size ?? 16) || 16
    const { className, style } = props as { className?: string; style?: CSSProperties }
    // a wrapper carries any placement the panel gave the icon (the glyph takes none, Glyph.tsx)
    return (
      <span className={['kit-stockswap', className].filter(Boolean).join(' ')} style={style} aria-hidden="true">
        <Glyph id={glyph} size={size} />
      </span>
    )
  })
  C.displayName = `NewUiIcon(${glyph})`
  return C as unknown as LucideIcon
}

