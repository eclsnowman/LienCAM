// WO-2329: German, machine-translated and checked against docs/i18n/GLOSSARY.md.
// A sample of LienCAM's own operator messages: why a toolpath is outdated.
// Controller messages are never in this catalog - they show as the controller
// sent them. A key left out here shows its English text.
import type { Translation } from '../../index'

const messages: Translation<'console-and-operator-messages'> = {
  // PR #610: explain Control load regeneration before it starts.
  "emissionRegenerating": "{{name}} wird neu berechnet: {{reason}}.",
  // Review A-09: why an IGES file could not be read.
  "importUnreadable": "\"{{name}}\" konnte nicht gelesen werden: {{reason}}.",
  "igesStopsPartway": "die IGES-Datei bricht mittendrin ab (der Endabschnitt fehlt), sie wirkt also unvollst\u00e4ndig oder besch\u00e4digt; exportieren Sie sie erneut aus dem Programm, das sie erstellt hat",
  "igesNoShapes": "der Geometriekern hat aus dieser IGES-Datei keine Formen gelesen",
  "igesNoShapesDetail": "der Geometriekern hat aus dieser IGES-Datei keine Formen gelesen ({{detail}})",
  "softLimitReopenJogOffAdvice": "Stop/Reset oder Unlock dr\u00fccken, um die Verbindung zum Controller wieder zu \u00f6ffnen, dann von der Grenze wegfahren. Kein Home All n\u00f6tig.",
  // WO-3360: the stand-up offer's console lines (WO-3348), wording unchanged.
  "standUpMovedAfterImport": "\"{{name}}\" wurde nach dem Import verschoben - nicht aufgerichtet; drehen Sie es von Hand, falls n\u00f6tig.",
  "standUpPartGone": "Dieses Teil ist nicht mehr im Projekt - nichts wurde aufgerichtet.",
  "standUpDone": "\"{{name}}\" wurde aufgerichtet (Y oben -> Z oben).",
  "postToolNumberAssigned": "T{{number}} wurde „{{name}}“ für dieses Programm zugewiesen.",
  "g53BottomOfTravel": "„{{name}}“, Zeile {{line}}: {{code}} fährt auf Maschinen-Z {{z}}, das untere Ende des Z-Verfahrwegs dieser Maschine. Es läuft wie geschrieben.",
  "g53BottomOfTravelMore": "„{{name}}“: {{count}} weitere Zeilen fahren ebenfalls an das untere Ende des Z-Verfahrwegs, die nächste in Zeile {{line}}.",
  "interpreterHandover": "„{{name}}“: Zeile {{line}} ({{word}}) liest der Datei-Interpreter der Maschinenbrücke, deshalb wird die ganze Datei dort gelesen.",
  "interpreterHandoverNoLine": "„{{name}}“: Diese Datei liest der Datei-Interpreter der Maschinenbrücke, deshalb wird die ganze Datei dort gelesen.",
  "index40": "{{value1}}: {{value3}} Verbindungen geprüft; {{value2}} Eilgangbewegungen bleiben unter der Sicherheitshöhe über bereits entferntem Material.",
  "outdatedReasonEarlierChanged": "{{name}} wurde nach dieser Berechnung geändert",
  "outdatedReasonEarlierRemoved": "{{name}} wurde nach dieser Berechnung gelöscht",
  "outdatedReasonEarlierEnabled": "{{name}} wurde nach dieser Berechnung eingeschaltet",
  "outdatedReasonEarlierDisabled": "{{name}} wurde nach dieser Berechnung ausgeschaltet",
  "outdatedReasonOrder": "die Reihenfolge der Arbeitsschritte wurde nach dieser Berechnung geändert",
  "outdatedReasonTool": "sein Werkzeug wurde geändert",
  "outdatedReasonGeometry": "seine Geometrie wurde geändert",
  "outdatedReasonSettings": "seine Einstellungen wurden geändert",
  "outdatedReasonStock": "das Rohteil wurde geändert",
  "outdatedReasonOrigin": "der Nullpunkt der Aufspannung wurde geändert",
  "outdatedReasonParts": "die Teile, gegen die er berechnet wird, wurden geändert",
  "outdatedReasonWorkholding": "die Spannmittel wurden geändert",
  "outdatedReasonMachine": "die Maschine wurde geändert",
  "outdatedReasonNest": "seine Verschachtelung muss neu berechnet werden",
  "outdatedReasonChangedWhileComputing": "seine Eingaben wurden während der Berechnung geändert",
  "outdatedReasonHistory": "Rückgängig hat ihn ohne seinen Werkzeugweg zurückgebracht",
  "outdatedReasonInterrupted": "er wurde noch berechnet, als das Programm geschlossen wurde",
  "outdatedReasonNoToolpath": "er hat keinen gespeicherten Werkzeugweg",
  "outdatedReasonOpened": "sein gespeicherter Werkzeugweg passt nicht zu seinen aktuellen Eingaben",
  "outdatedReasonInputs": "seine Eingaben wurden nach dieser Berechnung geändert",
  "outdatedReasonPartJoined": "{{part}} kam in {{stock}} dazu",
  "userSpaceStorage71": "Blockbibliothek, Projektvorlagen und Bearbeitungsrezepte",
  "userSpaceStorage72": "Skizzenblöcke, Projektvorlagen und Bearbeitungsrezepte, auf diesem Computer für jeden Auftrag abgelegt.",
  // P11-1: post output and pictures that cannot be used
  "postFileUnreadable": "die Datei ist kein Postprozessor, den LienCAM lesen kann (sie ist beschädigt, abgeschnitten oder keine Postprozessor-Datei)",
  "pictureDamaged": "die Bilddatei ist beschädigt oder abgeschnitten",
  "postFeedNotPositive": "Operation „{{operation}}“ würde bei Ausgabezeile {{line}} den Vorschub F{{value}} ausgeben; ein Vorschub muss über null liegen. Stellen Sie den Vorschub für ihr Werkzeug oder die Operation ein. Es wurde kein G-Code erzeugt.",
  "postFeedMissing": "Operation „{{operation}}“ hat eine Bewegung ({{role}}) ohne Vorschub über null und würde mit dem Vorschub der vorigen Bewegung laufen. Stellen Sie den Vorschub für ihr Werkzeug oder die Operation ein. Es wurde kein G-Code erzeugt.",
  "postSpindleNegative": "Operation „{{operation}}“ würde die Spindeldrehzahl S{{value}} ausgeben; eine Spindeldrehzahl kann nicht unter null liegen. Stellen Sie die Drehzahl für ihr Werkzeug oder die Operation ein. Es wurde kein G-Code erzeugt.",
  "postToolNumberInvalid": "Werkzeug „{{tool}}“ (von Operation „{{operation}}“ verwendet) hat die Werkzeugnummer {{value}}; eine Werkzeugnummer ist eine ganze Zahl ab 0. Vergeben Sie eine in der Werkzeugbibliothek oder unter „Werkzeugnummern“ im Bildschirm Postprozessor.",
  "sectionNoOpening": "{{operation}}: Der Schnitt ist auf dieser Höhe ganz aus Material, es gibt darin keine Tasche zum Ausräumen. Es wurde nichts geschnitten. Legen Sie den Schnitt dorthin, wo die Tasche ist, wählen Sie den Taschenboden, oder stellen Sie Begrenzung auf Rohteil, um um das Teil herum auszuräumen.",
}

export default messages
