// WO-3300: French, machine-translated and checked against docs/i18n/GLOSSARY.md.
import type { Translation } from '../../index'

const modelRuntime: Translation<'model-runtime.wo3300'> = {
  card: {
    input: 'Entrée',
    extent: 'Étendue',
    options: 'Options',
    edges: 'Arêtes',
    faces: 'Faces',
    size: 'Taille',
  },
  label: {
    exportStl: 'Exporter en STL',
  },
  reason: {
    openModel: "Ouvrez d'abord l'espace de travail Modèle.",
    featureBeingApplied: "Attendez que la fonction en cours d'application soit terminée.",
    finishForm: "Terminez ou quittez d'abord Form.",
    finishRelief: "Terminez ou quittez d'abord Relief.",
    pickInProgress: "Terminez ou annulez d'abord la sélection en cours.",
    selectSketchToReattach: 'Sélectionnez une esquisse posée sur une face pour la rattacher.',
    drawSketchFirst: "Dessinez d'abord une esquisse.",
    drawTwoSketches: "Loft demande deux esquisses. Dessinez d'abord une autre esquisse.",
    makeBodyFirst: "Créez ou importez d'abord un corps.",
    needTwoBodies: "Boolean demande deux corps. Créez ou importez d'abord un autre corps.",
    makeBodyOrFinishPick: "Créez ou importez d'abord un corps, ou terminez l'esquisse ou la sélection en cours.",
    needBodyWithHole: "Créez ou importez d'abord un corps percé, ou terminez la sélection en cours.",
    selectBodyFirst: "Sélectionnez d'abord un corps.",
    selectEditableFeature: "Sélectionnez d'abord dans l'arbre une fonction modifiable.",
    nothingToUndo: 'Rien à annuler pour le moment.',
    nothingToRedo: 'Rien à rétablir.',
  },
}

export default modelRuntime
