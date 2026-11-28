// WO-2329: German Help, machine-translated and checked against
// docs/i18n/GLOSSARY.md. Every category, the title and summary of the topics
// most used first, and the full text of the getting-started topics. A topic or
// line left out here shows its English text (src/help/topics/TRANSLATING.md).
// G-code words, file extensions, shortcut letters and "." decimals stay.
import type { CatalogTree } from '../../catalogs'

const help: CatalogTree = {
  categories: {
    'getting-started': 'Erste Schritte',
    'workspaces-viewport': 'Arbeitsbereiche und Ansicht',
    'import-geometry': 'Import und Geometrie',
    'sketching': 'Skizzieren',
    'modeling': 'Modellieren',
    'setups-stock-wcs': 'Aufspannungen, Rohteil und Koordinaten',
    'cam-operations': 'CAM-Arbeitsschritte',
    'tools-holders': 'Werkzeuge und Werkzeugaufnahmen',
    'nesting': 'Verschachtelung',
    'simulation': 'Simulation',
    'posting-gcode': 'Ausgabe und G-Code',
    'machine': 'Maschine',
    'settings': 'Einstellungen',
    'troubleshooting': 'Fehlersuche',
  },
  topics: {
    'machine-definition-catalog': { sections: {
      "3": { text: "Die Spindelseite enthält die bearbeitbare Umrichterdefinition dieser Maschine, direkt unter VFD-Verbindung." },
      "4": { text: "Die Maschinendefinition ist die einzige Kopie ihrer Umrichtereinstellungen. Die Bridge dieser Maschine erhält sie beim Verbinden, und jede angenommene Änderung wird sofort gesendet; jede Änderung hebt die Inbetriebnahmeprüfung auf. Angewendet bedeutet, dass die Bridge dieses Dokument hält; verifiziert bedeutet, dass die Inbetriebnahme es am Umrichter bestätigt hat. Erforderliche Tastaturparameter sind separat und werden nie gesendet." },
      "5": { text: "Eine Maschine ohne VFD-Verbindung hat keine Umrichterdefinition. Wählen Sie eine Verbindung unter VFD-Verbindung oder einen Modbus-VFD unter Antrieb, um eine anzulegen; danach sind alle Felder hier bearbeitbar. Keine entfernt die Verbindung." },
    } },
    "height-references": {
    "title": "Höhen erklärt",
    "keywords": "Höhenbezüge Sicherheitshöhe Rückzug Vorschubhöhe oben unten Restmaterial Spannmittel",
},
    "height-truthfulness": {
    "title": "Aufgelöste Bezugsebenen",
    "keywords": "Höhenbezüge Sicherheitshöhe Rückzug Vorschubhöhe oben unten Restmaterial Spannmittel",
},
    "height-planes-viewport": {
    "title": "Höhenebenen anzeigen",
    "keywords": "Höhenbezüge Sicherheitshöhe Rückzug Vorschubhöhe oben unten Restmaterial Spannmittel",
},

    'welcome-overview': {
      title: 'Was LienCAM ist',
      keywords: 'willkommen überblick einführung was ist browser cam cad arbeitsbereich start einsteiger über reiter werkzeugbibliothek aufspannung skizze modell werkzeugweg simulation postprozessor steuerung welcome overview introduction',
    sections: { '0': { text: 'LienCAM setzt 2D-Zeichnungen und 3D-Modelle in G-Code für eine CNC-Fräse um. Es läuft in Ihrem Webbrowser. Projekte sind gewöhnliche .camproject-Dateien, die Sie auf Ihrem eigenen Computer speichern und von dort öffnen.' } },
},
    'first-toolpath': {
      title: 'Ihr erster Werkzeugweg',
      keywords: 'erster werkzeugweg anleitung schnellstart teil importieren aufspannung arbeitsschritt erzeugen neu erzeugen ausgeben g-code einsteiger first toolpath tutorial quick start',
    },
    'work-offsets': {
      title: 'Nullpunktverschiebungen G54-G59',
      keywords: 'g54 g55 g56 g57 g58 g59 nullpunktverschiebung nullpunkt ausgabe g-code je rohteil je aufspannung teilen konflikt belegt getrennte dateien work offset',
    },
    'keyboard-shortcuts': { title: 'Tastenkürzel', summary: 'Tastenkürzel richten sich nach dem aktiven Arbeitsbereich und stören nicht, während Sie tippen.' },
    'projects-save-open': { title: 'Projekte speichern und öffnen', summary: 'Projekte werden als in sich geschlossene .camproject-Dateien gespeichert, die Ihre Teile, Werkzeuge, Modelle und Werkzeugwege enthalten.' },
    'units': { title: 'mm und Zoll', summary: 'Anzeigeeinheiten ändern, was Sie sehen und eingeben; Exporteinheiten legen fest, ob der ausgegebene G-Code G21 oder G20 verwendet.' },
    'undo': { title: 'Rückgängig und Verlauf', summary: 'Ctrl+Z macht die letzte Änderung rückgängig, Ctrl+Y wiederholt sie, und das Programm merkt sich die letzten 50 Änderungen.' },
    'ui-tour': { title: 'Die fünf Bildschirmbereiche', },
    'error-details': { title: 'Wo Fehlerdetails stehen', },
    'viewport-navigation': { title: 'Drehen, verschieben, zoomen, Ansichtswürfel', summary: 'Die Maus dreht, verschiebt und zoomt die 3D-Ansicht nach einer Belegung, die Sie in den Einstellungen wählen; Ansichtswürfel oder Rechtsklickmenü springen zu Standardansichten.' },
    'design-tree': { title: 'Der Strukturbaum', },
    'setup-wcs': { title: 'Aufspannung und WKS', },
    'wcs-origin-placement': { title: 'Den Werkstücknullpunkt festlegen', summary: 'Das Setup-Fenster bietet fünf Wege, den Werkstücknullpunkt festzulegen: eine Rohteilecke, einen gefangenen Modell-Eckpunkt, eingegebene Koordinaten, einen ziehbaren Griff in der Ansicht oder den Mittelpunkt eines runden Elements.' },
    'workholding': { title: 'Spannmittel: Schraubstöcke und Spanneisen', },
    'creating-operations': { title: 'Einen Arbeitsschritt anlegen', },
    'contour': { title: '2D-Kontur', },
    'pocket': { title: '2D-Tasche', summary: '2D-Tasche räumt einen geschlossenen Bereich in Ringen aus, lässt Inseln stehen, taucht helikal, pendelnd oder senkrecht ein und schlichtet die Wand.' },
    'drill': { title: 'Bohren', },
    'face-op': { title: '2D-Planfräsen', summary: '2D-Planfräsen fräst die Oberseite des Rohteils mit Bahnen, die über die Kanten hinauslaufen, sodass der Fräser sie vollständig freifährt.' },
    'adaptive-clearing': { title: 'Adaptives Ausräumen', summary: '2D Adaptives Ausräumen schruppt einen Bereich und hält dabei die seitliche Belastung des Werkzeugs nahe dem eingestellten Wert.' },
    'feeds-speeds': { title: 'Rangfolge von Vorschub und Drehzahl', },
    'tool-library': { title: 'Die Werkzeugbibliothek', summary: 'Das Fenster Werkzeugbibliothek enthält jeden Fräser in benannten Bibliotheken, mit Suche, Filtern und einem Editor mit Reitern und einer Live-Werkzeugskizze.' },
    'tool-holders': { title: 'Werkzeugaufnahmen', summary: 'Werkzeugaufnahmen sind ein Stapel aus Kegel- oder Zylinderabschnitten in einer eigenen Liste; einem Werkzeug zugeordnet, zeichnet die Ansicht das ganze Werkzeug mit Aufnahme über der Auskraglänge.' },
    'stock-simulation': { title: 'Rohteilsimulation', },
    'post-basics': { title: 'G-Code ausgeben', summary: 'Das Fenster Postprozessor macht aus berechneten Werkzeugwegen G-Code-Dateien für Ihre Steuerung, mit einer Live-Vorschau genau dessen, was geschrieben wird.' },
    'control-tab-overview': { title: 'Der Reiter Steuerung', summary: 'Steuerung macht das Programm zum Maschinen-Sender: Die Werkzeugweg-Vorschau bleibt das größte Element, umgeben von Bereichen für Verbindung, Tippbetrieb, Programm und Sicherheit.' },
    'control-jog-zero': { title: 'Tippen und Nullpunkt setzen', summary: 'Der Bereich Tippen bewegt die Maschine schrittweise oder kontinuierlich, und der Bereich Nullpunkte setzt X0/Y0/Z0 - per Schaltfläche oder für Z über das Antasten.' },
    'control-run-job': { title: 'Einen Auftrag ausführen', summary: 'Eine Aufspannung direkt in den Sender ausgeben oder eine Datei laden, auf Wunsch zuerst den Umriss abfahren, dann mit Vorschub-Stopp, Fortsetzen und Live-Overrides ausführen.' },
    'probing-tab': { title: 'Der Reiter Antasten', summary: 'Antasten findet Kanten, Ecken, Bohrungen, Zapfen, Flächen und Werkzeuglängen mit einem Tastsystem und zeigt den Plan auf einer Skizze. Z0 wird sofort geschrieben; Werkzeug Z speichert seine Messung sofort. Andere Ergebnisse prüfen Sie, bevor Sie sie übernehmen.' },
    'control-tool-setter': { title: 'Das feste Werkzeug-Tastsystem', summary: 'Ein festes Werkzeug-Tastsystem misst ein Werkzeug an einer bekannten Maschinenposition; die Werkzeugtabelle speichert den Kontakt und vergleicht ihn mit einem gemessenen Referenzwerkzeug, um die Länge zu übernehmen.' },
    'settings-tour': { title: 'Das Fenster Einstellungen', summary: 'Einstellungen enthält programmweite Vorgaben in einem scrollenden Fenster mit benannten Abschnitten - gespeichert auf diesem Computer, nicht in Ihrer Projektdatei.' },
    'outdated-after-open': { title: 'Nach dem Öffnen ist alles veraltet', },
  },
}

export default help
