// WO-2939: French machine translation from current English Help registry.
// Coverage matches German; omitted bodies remain English. No commands translated.
import type { CatalogTree } from '../../catalogs'
const help: CatalogTree = {
  categories: {
    'getting-started': 'Premiers pas', 'workspaces-viewport': 'Espaces de travail et vue', 'import-geometry': 'Import et géométrie',
    sketching: 'Esquisse', modeling: 'Modélisation', 'setups-stock-wcs': 'Montages, brut et coordonnées', 'cam-operations': 'Opérations FAO',
    'tools-holders': 'Outils et porte-outils', nesting: 'Imbrication', simulation: 'Simulation', 'posting-gcode': 'Post-traitement et G-code',
    machine: 'Machine', settings: 'Paramètres', troubleshooting: 'Dépannage',
  },
  topics: {
    'machine-definition-catalog': { sections: {
      "3": { text: "La page Broche contient la définition modifiable du variateur de cette machine, directement sous Liaison VFD." },
      "4": { text: "La définition de cette machine est la seule copie des réglages de son variateur. Sa passerelle la reçoit à la connexion et chaque modification acceptée lui est envoyée immédiatement ; toute modification efface la vérification de mise en service. Appliqué signifie que la passerelle possède ce document ; vérifié signifie que la mise en service l'a confirmé sur le variateur. Les paramètres obligatoires du clavier sont distincts et ne sont jamais envoyés." },
      "5": { text: "Une machine sans liaison VFD ne possède aucune définition de variateur. Choisissez une liaison sous Liaison VFD, ou un VFD Modbus sous Entraînement, pour en déclarer une ; chaque champ devient alors modifiable ici. L'option Aucune supprime la liaison." },
    } },
    "height-references": {
    "title": "Comprendre les hauteurs",
    "keywords": "hauteurs référence dégagement retrait avance haut fond matériau brides",
},
    "height-truthfulness": {
    "title": "Plans de référence résolus",
    "keywords": "hauteurs référence dégagement retrait avance haut fond matériau brides",
},
    "height-planes-viewport": {
    "title": "Voir les plans de hauteur",
    "keywords": "hauteurs référence dégagement retrait avance haut fond matériau brides",
},

    'welcome-overview': {
      title: 'Présentation de LienCAM',
      keywords: 'bienvenue présentation introduction navigateur FAO CAO espace travail démarrer débutant onglets bibliothèque outils montage esquisse modèle parcours simulation post-traitement commande welcome overview introduction',
    sections: { '0': { text: 'LienCAM transforme des dessins 2D et des modèles 3D en G-code pour une fraiseuse ou une défonceuse CNC. Il fonctionne dans votre navigateur web. Les projets sont des fichiers .camproject ordinaires que vous enregistrez et ouvrez sur votre ordinateur.' } },
},
    'first-toolpath': {
      title: 'Votre premier parcours',
      keywords: 'premier parcours tutoriel démarrage rapide importer pièce montage opération calculer recalculer post-traitement gcode g-code débutant first toolpath tutorial quick start',
    },
    'work-offsets': {
      title: 'Décalages d’origine G54-G59',
      keywords: 'g54 g55 g56 g57 g58 g59 décalage origine montage post-traitement gcode brut partage conflit utilisé fichiers séparés work offset',
    },
    'keyboard-shortcuts': { title: 'Raccourcis clavier', summary: 'Les raccourcis suivent l’espace de travail actif et n’interfèrent pas avec votre saisie.' },
    'projects-save-open': { title: 'Enregistrer et ouvrir des projets', summary: 'Les projets s’enregistrent dans des fichiers .camproject autonomes qui contiennent pièces, outils, modèles et parcours.' },
    units: { title: 'mm et pouces', summary: 'Les unités d’affichage changent ce que vous voyez et saisissez ; les unités d’export déterminent si le G-code généré utilise G21 ou G20.' },
    undo: { title: 'Annuler et historique', summary: 'Ctrl+Z annule la dernière modification, Ctrl+Y la rétablit et l’application conserve les 50 dernières modifications.' },
    'ui-tour': { title: 'Les cinq zones de l’écran', },
    'error-details': { title: 'Où trouver les détails des erreurs', },
    'viewport-navigation': { title: 'Orbite, déplacement, zoom et cube de vue', summary: 'La souris fait pivoter, déplace et zoome la vue 3D selon la configuration choisie dans Paramètres ; le cube de vue et le menu contextuel donnent accès aux vues standard.' },
    'design-tree': { title: 'L’arbre de conception', },
    'setup-wcs': { title: 'Montage et WCS', },
    'wcs-origin-placement': { title: 'Placer l’origine pièce', summary: 'La fenêtre Montage propose cinq façons de placer l’origine pièce : un coin du brut, un sommet du modèle accroché, des coordonnées saisies, un manipulateur déplaçable dans la vue ou le centre d’un élément circulaire.' },
    workholding: { title: 'Serrage : étaux et brides', },
    'creating-operations': { title: 'Créer une opération', },
    contour: { title: 'Contour 2D', },
    pocket: { title: 'Poche 2D', summary: 'Poche 2D évide une région fermée par passes concentriques, conserve les îlots, entre en hélice, en rampe ou en plongée et finit la paroi.' },
    drill: { title: 'Perçage', },
    'face-op': { title: 'Surfaçage 2D', summary: 'Surfaçage 2D usine le dessus du brut avec des passes dépassant les bords pour dégager complètement la fraise.' },
    'adaptive-clearing': { title: 'Ébauche adaptative', summary: 'Ébauche adaptative 2D ébauche une région en maintenant la charge latérale de l’outil près de la valeur définie.' },
    'feeds-speeds': { title: 'Priorité des avances et vitesses', },
    'tool-library': { title: 'La bibliothèque d’outils', summary: 'La fenêtre Bibliothèque d’outils contient les fraises dans des bibliothèques nommées, avec recherche, filtres et éditeur à onglets accompagné d’un schéma d’outil en direct.' },
    'tool-holders': { title: 'Porte-outils', summary: 'Les porte-outils sont des empilements de segments coniques ou cylindriques dans leur propre liste ; associez-en un à un outil pour afficher l’ensemble au-dessus de la longueur sortie.' },
    'stock-simulation': { title: 'Simulation du brut', },
    'post-basics': { title: 'Générer le G-code', summary: 'La fenêtre Post-traitement transforme les parcours calculés en fichiers G-code pour votre contrôleur, avec un aperçu en direct du contenu exact à écrire.' },
    'control-tab-overview': { title: 'L’onglet Commande', summary: 'Commande transforme l’application en émetteur machine : l’aperçu du parcours reste central, entouré des panneaux connexion, déplacement manuel, programme et sécurité.' },
    'control-jog-zero': { title: 'Déplacement manuel et mise à zéro', summary: 'Le panneau Déplacement manuel déplace la machine par pas ou en continu et le panneau des décalages d’origine définit X0/Y0/Z0 - par bouton ou avec la plaque de palpage pour Z.' },
    'control-run-job': { title: 'Exécuter un travail', summary: 'Générez un montage directement dans l’émetteur ou chargez un fichier, tracez d’abord son contour si vous le souhaitez, puis exécutez avec pause, reprise et corrections en direct.' },
    'probing-tab': { title: 'L’onglet Palpage', summary: 'Palpage trouve bords, coins, alésages, bossages, surfaces et longueurs d’outils avec un palpeur et affiche le plan sur un schéma. Z0 est écrit immédiatement ; Z outil enregistre immédiatement sa mesure. Vérifiez les autres résultats avant de les appliquer.' },
    'control-tool-setter': { title: 'Le palpeur d’outil fixe', summary: 'Un palpeur fixe mesure l’outil à une position machine connue ; la table d’outils conserve le contact et le compare à un outil de référence mesuré pour appliquer la longueur.' },
    'settings-tour': { title: 'La fenêtre Paramètres', summary: 'Paramètres regroupe les préférences globales dans une fenêtre défilante à sections nommées - enregistrées sur cet ordinateur, pas dans le fichier projet.' },
    'outdated-after-open': { title: 'Tout est périmé après ouverture', },
  },
}
export default help
