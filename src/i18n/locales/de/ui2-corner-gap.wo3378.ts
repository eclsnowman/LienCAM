// WO-3378: German words of the view's corner and gap readout.
import type { Translation } from '../../index'

const ui2CornerGap: Translation<'ui2-corner-gap.wo3378'> = {
  corner: 'Innenecke R{{r}}',
  cornerSharp: 'Innenecke R0',
  noCorner: 'Keine Innenecken',
  gap: 'Spalt {{w}}',
  noGap: 'Kein enger Spalt',
  fits: 'Passende Werkzeuge: {{tools}}',
  noFit: 'Kein Werkzeug der Bibliothek passt für beides',
  toolLeavesCorners: 'lässt Material in Ecken (R{{r}})',
  toolTooWide: 'zu breit für den Spalt von {{w}}',
  selectedCorner: '{{tool}} zu groß für Ecke R{{r}}',
  selectedGap: '{{tool}} zu groß für Spalt {{w}}',
}

export default ui2CornerGap
