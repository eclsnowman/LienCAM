// WO-2938: Spanish machine translation of application messages only.
// Controller replies remain verbatim and are not part of this catalog.
import type { Translation } from '../../index'
const words: Translation<'console-and-operator-messages'> = {
  // PR #610: explain Control load regeneration before it starts.
  "emissionRegenerating": "Recalculando {{name}}: {{reason}}.",
  // Review A-09: why an IGES file could not be read.
  "importUnreadable": "No se pudo leer \"{{name}}\": {{reason}}.",
  "igesStopsPartway": "el archivo IGES se corta a mitad (falta su secci\u00f3n final), as\u00ed que parece incompleto o da\u00f1ado; vuelva a exportarlo desde el programa que lo cre\u00f3",
  "igesNoShapes": "el n\u00facleo geom\u00e9trico no ley\u00f3 ninguna forma de este archivo IGES",
  "igesNoShapesDetail": "el n\u00facleo geom\u00e9trico no ley\u00f3 ninguna forma de este archivo IGES ({{detail}})",
  "softLimitReopenJogOffAdvice": "Pulse Stop/Reset o Unlock para volver a abrir la conexi\u00f3n con el controlador y despu\u00e9s mueva el eje fuera del l\u00edmite. No hace falta Home All.",
  // WO-3360: the stand-up offer's console lines (WO-3348), wording unchanged.
  "standUpMovedAfterImport": "\"{{name}}\" se movi\u00f3 despu\u00e9s de la importaci\u00f3n - no se levant\u00f3; g\u00edrela a mano si a\u00fan la necesita.",
  "standUpPartGone": "Esa pieza ya no est\u00e1 en el proyecto - no se levant\u00f3 nada.",
  "standUpDone": "Se levant\u00f3 \"{{name}}\" (Y arriba -> Z arriba).",
  "postToolNumberAssigned": "Se asignó T{{number}} a «{{name}}» para este programa.",
  "g53BottomOfTravel": "«{{name}}», línea {{line}}: {{code}} va a Z de máquina {{z}}, el extremo inferior del recorrido Z de esta máquina. Se ejecuta tal como está escrito.",
  "g53BottomOfTravelMore": "«{{name}}»: {{count}} líneas más también van al extremo inferior del recorrido Z; la siguiente es la línea {{line}}.",
  "interpreterHandover": "«{{name}}»: la línea {{line}} ({{word}}) la lee el intérprete de archivos que usa el puente de la máquina, así que todo el archivo se lee allí.",
  "interpreterHandoverNoLine": "«{{name}}»: este archivo lo lee el intérprete de archivos que usa el puente de la máquina, así que todo el archivo se lee allí.",
  "index40": "{{value1}}: se comprobaron {{value3}} enlaces; {{value2}} movimientos rápidos permanecen por debajo de la altura de seguridad sobre material ya retirado.",
  outdatedReasonEarlierChanged: '{{name}} se modificó después de este cálculo',
  outdatedReasonEarlierRemoved: '{{name}} se eliminó después de este cálculo',
  outdatedReasonEarlierEnabled: '{{name}} se activó después de este cálculo',
  outdatedReasonEarlierDisabled: '{{name}} se desactivó después de este cálculo',
  outdatedReasonOrder: 'se cambió el orden de las operaciones después de este cálculo',
  outdatedReasonTool: 'se modificó su herramienta', outdatedReasonGeometry: 'se modificó su geometría',
  outdatedReasonSettings: 'se modificaron sus ajustes', outdatedReasonStock: 'se modificó el material en bruto',
  outdatedReasonOrigin: 'se modificó el origen de la configuración', outdatedReasonParts: 'se modificaron las piezas usadas para el cálculo',
  outdatedReasonWorkholding: 'se modificaron los elementos de sujeción', outdatedReasonMachine: 'se modificó la máquina',
  outdatedReasonNest: 'es necesario recalcular su anidado', outdatedReasonChangedWhileComputing: 'se modificaron sus datos durante el cálculo',
  outdatedReasonHistory: 'Deshacer la restauró sin su trayectoria', outdatedReasonInterrupted: 'aún se estaba calculando al cerrar la aplicación',
  outdatedReasonNoToolpath: 'no tiene trayectoria guardada', outdatedReasonOpened: 'su trayectoria guardada no coincide con sus datos actuales',
  outdatedReasonInputs: 'se modificaron sus datos después de este cálculo', outdatedReasonPartJoined: '{{part}} se añadió a {{stock}}',
  "userSpaceStorage71": "Biblioteca de bloques, plantillas de proyecto y recetas de mecanizado",
  "userSpaceStorage72": "Bloques de boceto, plantillas de proyecto y recetas de mecanizado guardados en este equipo para cualquier trabajo.",
  // P11-1: post output and pictures that cannot be used
  "postFileUnreadable": "el archivo no es un postprocesador que LienCAM pueda leer (está dañado, cortado o no es un archivo de postprocesador)",
  "pictureDamaged": "el archivo de imagen está dañado o cortado",
  "postFeedNotPositive": "La operación \"{{operation}}\" publicaría el avance F{{value}} cerca de la línea de salida {{line}}; un avance debe ser mayor que cero. Ajuste el avance de su herramienta u operación. No se generó código G.",
  "postFeedMissing": "La operación \"{{operation}}\" tiene un movimiento ({{role}}) sin avance mayor que cero, así que usaría el avance del movimiento anterior. Ajuste el avance de su herramienta u operación. No se generó código G.",
  "postSpindleNegative": "La operación \"{{operation}}\" publicaría la velocidad de husillo S{{value}}; una velocidad de husillo no puede ser menor que cero. Ajuste la velocidad de su herramienta u operación. No se generó código G.",
  "postToolNumberInvalid": "La herramienta \"{{tool}}\" (usada por la operación \"{{operation}}\") tiene el número de herramienta {{value}}; un número de herramienta es un número entero desde 0. Asígnele uno en la biblioteca de herramientas o en \"Números de herramienta\" de la pantalla Postprocesar.",
  "sectionNoOpening": "{{operation}}: la sección es sólida de lado a lado a esta altura, así que no tiene ningún bolsillo que vaciar. No se cortó nada. Tome la sección donde está el bolsillo, elija el fondo del bolsillo o ponga Contorno en Bruto para vaciar alrededor de la pieza.",
}
export default words
