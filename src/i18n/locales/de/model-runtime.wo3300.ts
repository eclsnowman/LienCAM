// WO-3300: German, machine-translated and checked against docs/i18n/GLOSSARY.md.
import type { Translation } from '../../index'

const modelRuntime: Translation<'model-runtime.wo3300'> = {
  card: {
    input: 'Eingabe',
    extent: 'Ausdehnung',
    options: 'Optionen',
    edges: 'Kanten',
    faces: 'Flächen',
    size: 'Größe',
  },
  label: {
    exportStl: 'STL exportieren',
  },
  reason: {
    openModel: 'Öffnen Sie zuerst den Arbeitsbereich Modell.',
    featureBeingApplied: 'Warten Sie, bis das Feature fertig angewendet ist.',
    finishForm: 'Beenden oder verlassen Sie zuerst Form.',
    finishRelief: 'Beenden oder verlassen Sie zuerst Relief.',
    pickInProgress: 'Beenden oder brechen Sie zuerst die laufende Auswahl ab.',
    selectSketchToReattach: 'Wählen Sie eine Skizze auf einer Fläche, um sie neu anzuhängen.',
    drawSketchFirst: 'Zeichnen Sie zuerst eine Skizze.',
    drawTwoSketches: 'Loft braucht zwei Skizzen. Zeichnen Sie zuerst eine weitere Skizze.',
    makeBodyFirst: 'Erstellen oder importieren Sie zuerst einen Körper.',
    needTwoBodies: 'Boolean braucht zwei Körper. Erstellen oder importieren Sie zuerst einen weiteren Körper.',
    makeBodyOrFinishPick: 'Erstellen oder importieren Sie zuerst einen Körper, oder beenden Sie die laufende Skizze oder Auswahl.',
    needBodyWithHole: 'Erstellen oder importieren Sie zuerst einen Körper mit Bohrung, oder beenden Sie die laufende Auswahl.',
    selectBodyFirst: 'Wählen Sie zuerst einen Körper.',
    selectEditableFeature: 'Wählen Sie zuerst im Baum ein Feature, das sich bearbeiten lässt.',
    nothingToUndo: 'Noch nichts rückgängig zu machen.',
    nothingToRedo: 'Nichts zu wiederholen.',
  },
}

export default modelRuntime
