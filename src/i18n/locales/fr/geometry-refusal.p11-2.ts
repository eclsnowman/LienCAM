// P11-13: French, machine-translated.
import type { Translation } from '../../index'

const geometryRefusal: Translation<'geometry-refusal.p11-2'> = {
  extrudeTooLong: "L'extrusion est trop longue ; la limite est de {{limit}} mm. Utilisez une distance plus courte.",
  emptyIntersect: 'Les corps ne se chevauchent pas ; il ne reste rien à conserver. Déplacez-les pour qu\'ils se chevauchent.',
  holeCutsNothing: 'Le trou ne coupe aucun matériau. Placez son centre à l\'intérieur de la face de départ.',
}

export default geometryRefusal
