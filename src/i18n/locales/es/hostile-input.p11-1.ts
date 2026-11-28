// P11-1: Spanish, machine-translated.
import type { Translation } from '../../index'

const hostileInput: Translation<'hostile-input.p11-1'> = {
  stlEmpty: "el archivo está vacío",
  stlTooShort: "el archivo es demasiado corto para ser un archivo STL ({{bytes}} bytes)",
  stlNoTriangles: "el archivo no contiene triángulos",
  stlCutShort: "el archivo indica que contiene {{count}} triángulos pero termina tras {{bytes}} bytes, así que está cortado o no es un archivo STL",
  stlBadCorner: "el triángulo {{number}} tiene un vértice que no es un número",
  stlTextBadCorner: "el vértice {{number}} del STL de texto no es un número",
  stlTextBadFacet: "la faceta {{number}} del STL de texto tiene {{corners}} esquinas; una faceta necesita exactamente 3",
  stlTextNoTriangles: "el archivo no contiene triángulos que LienCAM pueda leer",
  toolFileUnreadable: "el archivo no es una biblioteca de herramientas que LienCAM pueda leer (está dañado, cortado o no es un archivo de herramientas)",
  fontFileUnreadable: "\"{{name}}\" no es una fuente que LienCAM pueda leer (está dañada, cortada o no es un archivo de fuente)",
  drawingEmpty: "el dibujo no tiene líneas, arcos ni curvas que LienCAM pueda leer",
  drawingEmptySkipped: "el dibujo no tiene líneas, arcos ni curvas que LienCAM pueda leer ({{skipped}} sin importar)",
  toolDiameterMissing: "La operación \"{{operation}}\" no se puede generar: su herramienta \"{{tool}}\" no tiene un diámetro que sea un número. Un diámetro de herramienta debe ser un número mayor que cero; ajústelo en la biblioteca de herramientas.",
  toolDiameterInvalid: "La operación \"{{operation}}\" no se puede generar: su herramienta \"{{tool}}\" tiene el diámetro {{value}}. Un diámetro de herramienta debe ser un número mayor que cero; ajústelo en la biblioteca de herramientas.",
  toolDiameterTooLarge: "La operación \"{{operation}}\" no se puede generar: su herramienta \"{{tool}}\" tiene el diámetro {{value}} mm, más que los {{limit}} mm que puede recorrer una máquina. Ajústelo en la biblioteca de herramientas.",
  operationNotNumber: "La operación \"{{operation}}\" no se puede generar: {{field}} no es un número. Escriba un número.",
  operationLengthTooLarge: "La operación \"{{operation}}\" no se puede generar: {{field}} es {{value}} mm, más que los {{limit}} mm que cualquier máquina puede recorrer. Escriba un número menor.",
  operationCountTooLarge: "La operación \"{{operation}}\" no se puede generar: {{field}} es {{value}}, más que los {{limit}} que puede ejecutar. Escriba un número menor.",
}

export default hostileInput
