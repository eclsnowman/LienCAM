// WO-3249: circular Feature pattern controls and refusals.
const circularPattern = {
  "railTip": "Das gewählte Loch linear oder um eine Achse wiederholen.",
  "distribution": "Verteilung",
  "linear": "Linear",
  "circular": "Kreisförmig",
  "axisOrigin": "Achsenursprung",
  "axisDirection": "Achsenrichtung",
  "extent": "Umfang",
  "fullCircle": "Vollkreis",
  "arc": "Bogen",
  "angle": "Winkel (Grad)",
  "semantics": "Die Anzahl enthält das Ausgangsloch. Vollkreis: Das Winkelvorzeichen bestimmt die Drehrichtung. Bogen: Der Winkel ist der gesamte Drehwinkel.",
  "holeOnly": "Kreisförmige Muster unterstützen derzeit nur ein planares Loch. Nichts wurde geändert.",
  "axisUnsupported": "Die Kreisachse muss parallel zur Normalen der Trägerfläche sein. Nichts wurde geändert.",
  "invalid": "Endliche Achse und Winkel ungleich null, mindestens 2 Elemente und ein aktives Element erforderlich.",
  "limitations": "Rechteckige Anordnung in zwei Richtungen wird noch nicht unterstützt. Geordnete Wiederholung mehrerer Features wird noch nicht unterstützt. Folgen einer Bezugsachse wird noch nicht unterstützt."
} as const

export default circularPattern
