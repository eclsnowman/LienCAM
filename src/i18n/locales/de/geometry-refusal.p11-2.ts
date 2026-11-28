// P11-13: German, machine-translated.
import type { Translation } from '../../index'

const geometryRefusal: Translation<'geometry-refusal.p11-2'> = {
  extrudeTooLong: 'Die Extrusion ist zu lang; der Grenzwert beträgt {{limit}} mm. Verwenden Sie eine kürzere Strecke.',
  emptyIntersect: 'Die Körper überlappen sich nicht; es gibt nichts zu behalten. Verschieben Sie sie so, dass sie sich überlappen.',
  holeCutsNothing: 'Die Bohrung schneidet kein Material. Platzieren Sie ihren Mittelpunkt innerhalb der Ausgangsfläche.',
}

export default geometryRefusal
