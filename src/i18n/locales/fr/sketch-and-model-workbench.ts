// WO-2939: machine translation; docs/i18n/GLOSSARY-fr.md.
import type { Translation } from '../../index'
const words: Translation<'sketch-and-model-workbench'> = {
  SketchDrawValueInput: { sweep: 'Balayage', module: 'Module' },
  SketchPatternValueBox: { count: 'Nombre', step: 'Pas', spacing: 'Espacement' },
  MoveHoleEntry: { picked: 'Trou choisi', axes: 'X, Y, Z', movesBy: 'Déplace de', refused: 'Impossible de déplacer ce trou : {{value1}}.' },
  SketchChrome: { finish: 'Terminer' },
  ModelWorkspaceHeader: {
    designTree: 'Arbre de conception', doubleClickToRenameThisModel: 'Double-cliquer pour renommer ce modèle', switchModel: 'Changer de modèle', newModel: 'Nouveau modèle', finish: 'Terminer',
  },
  DialogShell: { apply: 'Appliquer', cancel: 'Annuler', notReady: 'Pas prêt : remplissez les champs ci-dessus.', applying: 'Application en cours ; attendez la fin.' },
  ExtrudeDialog: {
    wholeSketchOnly: 'Cette esquisse a un seul profil, utilisé en entier.', keepOneRegion: 'Gardez au moins une région.',
    editExtrude: 'Modifier l’extrusion', extrude3: 'Extrusion', stopPicking: 'Arrêter la sélection', cancel: 'Annuler', donePicking: 'Terminer la sélection',
    pickProfileInViewport: 'Sélectionner un profil dans la vue', sketch: 'Esquisse : ', useWholeSketch: 'Utiliser toute l’esquisse', profile: 'Profil', region: 'Région ',
    end: 'Fin', direction: 'Direction', distance: 'Distance', offset: 'Décalage', pickFaceOrPlane: 'Sélectionner une face ou un plan', pickPartOrBody: 'Sélectionner une pièce ou un corps',
    pickVertexOrPoint: 'Sélectionner un sommet ou un point', none: 'aucun', result: 'Résultat', pickBodyInViewport: 'Sélectionner un corps dans la vue', target: 'Cible',
    noBodyAvailable: '(aucun corps disponible)', updatingPreview: 'Mise à jour de l’aperçu...', livePreviewReady: 'Aperçu en direct prêt',
  },
  FilletDialog: {
    editFilletCommand: 'Modifier la commande Congé', filletCommand: 'Commande Congé', fillet3: 'Congé', selectEdgesInTheViewport: 'Sélectionner des arêtes dans la vue',
    clickEdgesToAddOrRemove: 'Cliquer sur les arêtes pour les ajouter ou les retirer', radius: 'Rayon', filletRadius: 'Rayon du congé', updating: 'Mise à jour...', ready: 'Prêt',
    applyFillet: 'Appliquer le congé', applyFilletEnter: 'Appliquer le congé (Enter)', apply: 'Appliquer', cancelFillet: 'Annuler le congé', cancelFilletEscape: 'Annuler le congé (Escape)', cancel: 'Annuler',
  },
  WorkbenchToolRail: {
    create: 'Créer', line: 'Ligne', rectangle: 'Rectangle', centerRect: 'Rectangle centré', circle: 'Cercle', '3PtCircle': 'Cercle par 3 points', ellipse: 'Ellipse',
    spline: 'Spline', controlSpline: 'Spline de contrôle', bezier: 'Bézier', conicArc: 'Arc conique', '3PtArc': 'Arc par 3 points', tangentArc: 'Arc tangent', centerArc: 'Arc centré',
    gear: 'Engrenage', polygon: 'Polygone', slot: 'Rainure', point: 'Point', modify: 'Modifier', smartDim: 'Cote intelligente', trim: 'Ajuster', split: 'Scinder', extend: 'Prolonger',
    fillet: 'Congé', chamfer: 'Chanfrein', offset: 'Décalage', mirror: 'Symétrie', linearPat: 'Répétition linéaire', circularPat: 'Répétition circulaire', pathPat: 'Répétition sur trajectoire',
    move: 'Déplacer', rotate: 'Pivoter', scale: 'Échelle', coincident: 'Coïncident', concentric: 'Concentrique', parallel: 'Parallèle', perpendicular: 'Perpendiculaire',
    collinear: 'Colinéaire', horizontal: 'Horizontal', vertical: 'Vertical', tangent: 'Tangent', resizeToolRail: 'Redimensionner la barre d’outils', select: 'Sélectionner', utility: 'Utilitaires', projectUse: 'Projeter / Utiliser',
  },
  SketchToolbox: {
    create: 'Créer', line: 'Ligne', rectangle: 'Rectangle', centerRect: 'Rectangle centré', circle: 'Cercle', '3PtCircle': 'Cercle par 3 points', ellipse: 'Ellipse', ellipticalArc: 'Arc elliptique',
    spline: 'Spline', controlSpline: 'Spline de contrôle', bezier: 'Bézier', conicArc: 'Arc conique', text: 'Texte', '3PtArc': 'Arc par 3 points', tangentArc: 'Arc tangent', centerArc: 'Arc centré',
    gear: 'Engrenage', polygon: 'Polygone', slot: 'Rainure', arcSlot: 'Rainure en arc', point: 'Point', construction: 'Construction', modify: 'Modifier', smartDim: 'Cote intelligente', reference: 'Référence',
    trim: 'Ajuster', split: 'Scinder', extend: 'Prolonger', fillet: 'Congé', chamfer: 'Chanfrein', offset: 'Décalage', mirror: 'Symétrie', linearPat: 'Répétition linéaire', circularPat: 'Répétition circulaire',
    pathPat: 'Répétition sur trajectoire', move: 'Déplacer', rotate: 'Pivoter', scale: 'Échelle', delete: 'Supprimer', constraints: 'Contraintes', coincident: 'Coïncident', concentric: 'Concentrique',
    parallel: 'Parallèle', perpendicular: 'Perpendiculaire', collinear: 'Colinéaire', horizontal: 'Horizontal', vertical: 'Vertical', tangent: 'Tangent',
  },
  FormPanel: { finishForm: 'Terminer la forme' },
  ReliefPanel: { applyRelief: 'Terminer le relief' },
  SolidsWorkbenchPage: { formOpened: 'Forme : faites glisser les points, puis Terminer la forme.', reliefOpened: 'Relief : réglez l’image et la profondeur, puis Terminer le relief.', faceOnClickToPlaceIt: '{{faceLabel}} sur {{ownerLabel}}', armedForSelectionClickToPlaceItOn: 'Image : {{readout}}', armedForSelectionFaceOnClickToPlaceIt: 'Image : {{faceLabel}}', pictureFacePlane: 'Plan de {{name}}', clickWhereThePictureGoes: 'Choisissez où va l’image', putItOnTheXYPlane: 'La poser sur le plan XY.', clickABasePlaneXYXZOrYZOr: 'Cliquez sur une face plane ou un plan pour commencer l’esquisse.', clickABasePlaneVisibleConstructionPlaneOrFlat: 'Cliquez sur un plan ou une face plane pour commencer l’esquisse.', holeClickAFace: 'Cliquez sur une face pour placer le perçage', pickAPlaneOrAFlatFaceForThe: 'Cliquez sur un plan ou une face plane pour commencer l’esquisse.' },
  AgentCommands: { setParameter: 'Agent : définir {{name}} = {{expression}}', extrude: 'Agent : Extruder', deleteFeature: 'Agent : Supprimer', revolve: 'Agent : Révolution', fillet: 'Agent : Congé', chamfer: 'Agent : Chanfrein', hole: 'Agent : Perçage', sketch: 'Agent : Esquisse' },
  ReferenceImageCard: { picture: 'Image', pictureSummary: 'Opacité {{opacity}} %', place: 'Position', size: 'Taille', flippedH: 'retournée H', flippedV: 'retournée V', locked: 'verrouillée', move: 'Déplacer vers...', moveHint: 'Mettre l’image sur un autre plan ou une autre face plane.', lockedHint: 'L’échelle est verrouillée. Déverrouillez-la pour étalonner.', calibrateHint: 'Fixe la taille à partir d’une distance connue sur l’image.' },
  DefeatureDialog: { busyApplying: 'Patientez : la suppression est en cours.', declinedReason: 'Refusé : {{reason}}' },
  SectionControls: { turnOnFirst: 'Activez d’abord la coupe.' },
  WorkbenchDisplayMode: { projection: 'Projection' },
}
export default words
