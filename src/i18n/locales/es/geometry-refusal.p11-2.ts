// P11-13: Spanish, machine-translated.
import type { Translation } from '../../index'

const geometryRefusal: Translation<'geometry-refusal.p11-2'> = {
  extrudeTooLong: 'La extrusión es demasiado larga; el límite es de {{limit}} mm. Use una distancia más corta.',
  emptyIntersect: 'Los cuerpos no se solapan; no hay nada que conservar. Muévalos para que se solapen.',
  holeCutsNothing: 'El agujero no corta material. Coloque su centro dentro de la cara inicial.',
}

export default geometryRefusal
