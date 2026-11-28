// WO-3248: shared Feature pattern cut labels.
const cutPattern = {
  "railTip": "Das gewählte Loch oder den blinden Extrusionsschnitt linear wiederholen.",
  "noSeed": "Ein Loch oder eine blinde Extrusion mit Abtragen im Feature-Baum wählen.",
  "unsupported": "Feature-Muster kann {{detail}} nicht wiederholen. Unterstützt: ein planares Loch oder eine blinde Extrusion mit Abtragen und genau einem Ziel; Mehrfachauswahl, Verrundungen, Fasen und Direktbearbeitungen werden nicht unterstützt. Nichts wurde geändert.",
  "previewReady": "Vorschau: {{count}} weitere Schnitte in {{body}}.",
  "failed": "Musterelement {{member}}: Der Extrusionsschnitt konnte nicht erstellt werden ({{detail}}). Nichts wurde geändert."
} as const

export default cutPattern
