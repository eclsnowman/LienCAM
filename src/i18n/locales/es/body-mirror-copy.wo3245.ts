// WO-3245: Spanish, machine-translated and checked against docs/i18n/GLOSSARY.md.
import type { Translation } from '../../index'

const bodyMirrorCopy: Translation<'body-mirror-copy.wo3245'> = {
  railTip: 'Refleja un cuerpo respecto a un plano. El reflejo sustituye al original o se añade como un cuerpo nuevo.',
  keepOriginal: 'Conservar el original (cuerpo nuevo)',
  keepOriginalTip: 'Conserva el cuerpo original y añade el reflejo como un cuerpo aparte. Los cuerpos que se solapan siguen separados hasta que los unas con una operación booleana.',
  newBody: 'Cuerpo nuevo',
  newBodyTip: 'El original no cambia; el reflejo es un cuerpo aparte con su propia fila, color, exportación y mecanizado.',
}

export default bodyMirrorCopy
