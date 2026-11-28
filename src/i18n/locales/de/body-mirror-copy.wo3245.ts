// WO-3245: German, machine-translated and checked against docs/i18n/GLOSSARY.md.
import type { Translation } from '../../index'

const bodyMirrorCopy: Translation<'body-mirror-copy.wo3245'> = {
  railTip: 'Einen Körper an einer Ebene spiegeln. Das Spiegelbild ersetzt das Original oder wird als neuer Körper hinzugefügt.',
  keepOriginal: 'Original behalten (neuer Körper)',
  keepOriginalTip: 'Den Originalkörper behalten und das Spiegelbild als eigenen Körper hinzufügen. Sich überschneidende Körper bleiben getrennt, bis Sie sie mit einer booleschen Operation verbinden.',
  newBody: 'Neuer Körper',
  newBodyTip: 'Das Original bleibt unverändert; das Spiegelbild ist ein eigener Körper mit eigener Zeile, Farbe, eigenem Export und eigener Bearbeitung.',
}

export default bodyMirrorCopy
