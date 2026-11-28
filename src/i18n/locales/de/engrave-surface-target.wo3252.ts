// WO-3252: German, machine-translated and checked against docs/i18n/GLOSSARY.md.
// The screen name Engrave stays in English so the text matches what is on screen.
import type { Translation } from '../../index'

const engraveSurfaceTarget: Translation<'engrave-surface-target.wo3252'> = {
  target: 'Ziel',
  sceneTop: 'Oberseite der Szene (bisher)',
  missingTarget: 'Fehlender Körper ({{id}})',
  targetHint: 'Die Tiefe wird nur von diesem Körper aus gemessen. Alle anderen Körper werden geprüft, damit die Werkzeugspitze nie in sie schneidet.',
  targetMissing: 'Oberfläche kann nicht verfolgt werden: Das gewählte Ziel "{{id}}" ist nicht mehr im Projekt. Wählen Sie einen anderen Körper oder Oberseite der Szene.',
  targetNotSolid: 'Oberfläche kann nicht verfolgt werden: "{{name}}" ist kein Körper, dem die Gravur folgen kann. Wählen Sie einen anderen Körper oder Oberseite der Szene.',
  targetUnread: 'Oberfläche kann nicht verfolgt werden: Das gewählte Ziel "{{name}}" konnte nicht gelesen werden.',
  checkUnread: '{{names}} konnte nicht gelesen werden, daher wurde das Werkzeug nicht dagegen geprüft.',
  targetBlocked: 'Oberfläche von "{{name}}" kann nicht verfolgt werden: Bei X{{x}} Y{{y}} würde die Werkzeugspitze (Z{{z}}) in einen anderen Körper schneiden, dessen Oberseite bei Z{{solidZ}} liegt; es wurde keine Werkzeugbahn erzeugt.',
}

export default engraveSurfaceTarget
