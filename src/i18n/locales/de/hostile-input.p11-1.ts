// P11-1: German, machine-translated.
import type { Translation } from '../../index'

const hostileInput: Translation<'hostile-input.p11-1'> = {
  stlEmpty: "die Datei ist leer",
  stlTooShort: "die Datei ist zu kurz für eine STL-Datei ({{bytes}} Bytes)",
  stlNoTriangles: "die Datei enthält keine Dreiecke",
  stlCutShort: "die Datei gibt {{count}} Dreiecke an, endet aber nach {{bytes}} Bytes, sie ist also abgeschnitten oder keine STL-Datei",
  stlBadCorner: "Dreieck {{number}} hat eine Ecke, die keine Zahl ist",
  stlTextBadCorner: "Ecke {{number}} der Text-STL ist keine Zahl",
  stlTextBadFacet: "Facette {{number}} der Text-STL hat {{corners}} Ecken; eine Facette braucht genau 3",
  stlTextNoTriangles: "die Datei enthält keine Dreiecke, die LienCAM lesen kann",
  toolFileUnreadable: "die Datei ist keine Werkzeugbibliothek, die LienCAM lesen kann (sie ist beschädigt, abgeschnitten oder keine Werkzeugdatei)",
  fontFileUnreadable: "„{{name}}“ ist keine Schrift, die LienCAM lesen kann (sie ist beschädigt, abgeschnitten oder keine Schriftdatei)",
  drawingEmpty: "die Zeichnung enthält keine Linien, Bögen oder Kurven, die LienCAM lesen kann",
  drawingEmptySkipped: "die Zeichnung enthält keine Linien, Bögen oder Kurven, die LienCAM lesen kann ({{skipped}} nicht importiert)",
  toolDiameterMissing: "Operation „{{operation}}“ kann nicht erzeugt werden: ihr Werkzeug „{{tool}}“ hat keinen Durchmesser, der eine Zahl ist. Ein Werkzeugdurchmesser muss eine Zahl über null sein; stellen Sie ihn in der Werkzeugbibliothek ein.",
  toolDiameterInvalid: "Operation „{{operation}}“ kann nicht erzeugt werden: ihr Werkzeug „{{tool}}“ hat den Durchmesser {{value}}. Ein Werkzeugdurchmesser muss eine Zahl über null sein; stellen Sie ihn in der Werkzeugbibliothek ein.",
  toolDiameterTooLarge: "Operation „{{operation}}“ kann nicht erzeugt werden: ihr Werkzeug „{{tool}}“ hat den Durchmesser {{value}} mm, mehr als die {{limit}} mm, die eine Maschine verfahren kann. Stellen Sie ihn in der Werkzeugbibliothek ein.",
  operationNotNumber: "Operation „{{operation}}“ kann nicht erzeugt werden: {{field}} ist keine Zahl. Geben Sie eine Zahl dafür ein.",
  operationLengthTooLarge: "Operation „{{operation}}“ kann nicht erzeugt werden: {{field}} ist {{value}} mm, mehr als die {{limit}} mm, die eine Maschine verfahren kann. Geben Sie eine kleinere Zahl ein.",
  operationCountTooLarge: "Operation „{{operation}}“ kann nicht erzeugt werden: {{field}} ist {{value}}, mehr als die {{limit}}, die sie ausführen kann. Geben Sie eine kleinere Zahl ein.",
}

export default hostileInput
