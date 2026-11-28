// WO-3378: Spanish words of the view's corner and gap readout.
import type { Translation } from '../../index'

const ui2CornerGap: Translation<'ui2-corner-gap.wo3378'> = {
  corner: 'Esquina interior R{{r}}',
  cornerSharp: 'Esquina interior R0',
  noCorner: 'Sin esquinas interiores',
  gap: 'Hueco {{w}}',
  noGap: 'Sin huecos estrechos',
  fits: 'Herramientas que caben: {{tools}}',
  noFit: 'Ninguna herramienta de la biblioteca cabe en ambos',
  toolLeavesCorners: 'deja material en las esquinas (R{{r}})',
  toolTooWide: 'demasiado ancha para el hueco de {{w}}',
  selectedCorner: '{{tool}} demasiado grande para esquina R{{r}}',
  selectedGap: '{{tool}} demasiado grande para hueco {{w}}',
}

export default ui2CornerGap
