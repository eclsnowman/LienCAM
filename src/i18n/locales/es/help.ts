// WO-2938: Spanish machine translation of current English Help.
// Coverage matches the German pilot; omitted text falls back to English.
// UI labels still in English are quoted literally so the instructions remain usable.
import type { CatalogTree } from '../../catalogs'
const words: CatalogTree = {
  categories: {
    'getting-started': 'Primeros pasos', 'workspaces-viewport': 'Espacios de trabajo y vista',
    'import-geometry': 'Importación y geometría', sketching: 'Bocetos', modeling: 'Modelado',
    'setups-stock-wcs': 'Configuraciones, material en bruto y coordenadas', 'cam-operations': 'Operaciones CAM',
    'tools-holders': 'Herramientas y portaherramientas', nesting: 'Anidado', simulation: 'Simulación',
    'posting-gcode': 'Posprocesado y código G', machine: 'Máquina', settings: 'Ajustes', troubleshooting: 'Solución de problemas',
  },
  topics: {
    'machine-definition-catalog': { sections: {
      "3": { text: "La página Husillo contiene la definición editable del inversor de esta máquina, justo debajo de Enlace VFD." },
      "4": { text: "La definición de esta máquina es la única copia de sus ajustes del inversor. Su puente la recibe al conectar, y cada cambio aceptado se envía inmediatamente; cada cambio borra la verificación de puesta en servicio. Aplicado significa que el puente tiene este documento; verificado significa que la puesta en servicio lo comprobó contra el inversor. Los parámetros obligatorios del teclado son independientes y nunca se envían." },
      "5": { text: "Una máquina sin enlace VFD no tiene definición del inversor. Elija un enlace en Enlace VFD, o un VFD Modbus en Accionamiento, para declararlo; entonces todos los campos se pueden editar aquí. Ninguno elimina el enlace." },
    } },
    "height-references": {
    "title": "Alturas explicadas",
    "keywords": "alturas referencia seguridad retracción avance superior inferior material bridas",
},
    "height-truthfulness": {
    "title": "Planos de referencia resueltos",
    "keywords": "alturas referencia seguridad retracción avance superior inferior material bridas",
},
    "height-planes-viewport": {
    "title": "Ver planos de altura",
    "keywords": "alturas referencia seguridad retracción avance superior inferior material bridas",
},

    'welcome-overview': {
      title: 'Qué es LienCAM',
      keywords: 'bienvenida descripción introducción qué es navegador cam cad espacio trabajo inicio principiante acerca pestañas biblioteca herramientas configuración boceto modelo trayectoria simulación posprocesado control welcome overview introduction',
    sections: { '0': { text: 'LienCAM convierte dibujos 2D y modelos 3D en código G para una fresadora CNC o un router CNC. Funciona en su navegador web. Los proyectos son archivos .camproject normales que guarda y abre en su propio ordenador.' } },
},
    'first-toolpath': {
      title: 'Su primera trayectoria',
      keywords: 'primera trayectoria tutorial inicio rápido importar pieza configuración operación generar regenerar posprocesar gcode g-code principiante crear first toolpath tutorial quick start',
    },
    'work-offsets': {
      title: 'Desfases de trabajo G54-G59',
      keywords: 'g54 g55 g56 g57 g58 g59 desfase trabajo origen cero posprocesado código g material bruto configuración compartir conflicto ocupado archivos separados work offset',
    },
    'keyboard-shortcuts': { title: 'Atajos de teclado', summary: 'Los atajos siguen el espacio de trabajo activo y no interfieren mientras escribe.' },
    'projects-save-open': { title: 'Guardar y abrir proyectos', summary: 'Los proyectos se guardan como archivos .camproject autónomos que contienen sus piezas, herramientas, modelos y trayectorias.' },
    units: { title: 'mm y pulgadas', summary: 'Las unidades de visualización cambian lo que ve y escribe; las de exportación determinan si el código G posprocesado usa G21 o G20.' },
    undo: { title: 'Deshacer e historial', summary: 'Ctrl+Z deshace el último cambio, Ctrl+Y lo rehace y la aplicación conserva los últimos 50 cambios.' },
    'ui-tour': { title: 'Las cinco zonas de la pantalla', },
    'error-details': { title: 'Dónde ver los detalles de los errores', },
    'viewport-navigation': { title: 'Órbita, desplazamiento, zoom y cubo de vista', summary: 'El ratón orbita, desplaza y amplía la vista 3D según el esquema que elija en Ajustes; el cubo de vista o el menú contextual permiten ir a vistas estándar.' },
    'design-tree': { title: 'El árbol de diseño', },
    'setup-wcs': { title: 'Configuración y WCS', },
    'wcs-origin-placement': { title: 'Colocar el origen de trabajo', summary: 'La ventana de configuración ofrece cinco formas de colocar el origen: una esquina del material en bruto, un vértice del modelo capturado, coordenadas escritas, un manipulador arrastrable en la vista o el centro de un elemento circular.' },
    workholding: { title: 'Sujeción: mordazas y bridas', },
    'creating-operations': { title: 'Crear una operación', },
    contour: { title: 'Contorno 2D', },
    pocket: { title: 'Cajera 2D', summary: 'Cajera 2D vacía una región cerrada en anillos, conserva las islas, entra por hélice, rampa o penetración y realiza el acabado de la pared.' },
    drill: { title: 'Taladrado', },
    'face-op': { title: 'Planeado 2D', summary: 'Planeado 2D mecaniza la parte superior del material en bruto con pasadas que sobrepasan los bordes para que la fresa salga completamente.' },
    'adaptive-clearing': { title: 'Desbaste adaptativo', summary: 'Desbaste adaptativo 2D desbasta una región manteniendo la carga lateral de la herramienta cerca del valor establecido.' },
    'feeds-speeds': { title: 'Jerarquía de avances y velocidades', },
    'tool-library': { title: 'La biblioteca de herramientas', summary: 'La ventana Biblioteca de herramientas contiene todas las fresas en bibliotecas con nombre, con búsqueda, filtros y un editor por pestañas con un diagrama de herramienta en vivo.' },
    'tool-holders': { title: 'Portaherramientas', summary: 'Los portaherramientas son conjuntos de segmentos cónicos o cilíndricos guardados en su propia lista; asigne uno a una herramienta y la vista dibujará todo el conjunto sobre la longitud que sobresale.' },
    'stock-simulation': { title: 'Simulación del material en bruto', },
    'post-basics': { title: 'Posprocesar código G', summary: 'La ventana Posprocesado convierte las trayectorias calculadas en archivos de código G para su controlador, con una vista previa en vivo de lo que se escribirá exactamente.' },
    'control-tab-overview': { title: 'La pestaña Control', summary: 'Control convierte la aplicación en un emisor para la máquina: la vista previa de trayectoria sigue siendo el elemento principal, rodeada de paneles de conexión, movimiento manual, programa y seguridad.' },
    'control-jog-zero': { title: 'Movimiento manual y ajuste del cero', summary: 'El panel Movimiento manual mueve la máquina por pasos o continuamente y el panel Work offsets define X0/Y0/Z0 mediante botones o mediante la placa de palpado para Z.' },
    'control-run-job': { title: 'Ejecutar un trabajo', summary: 'Posprocese una configuración directamente al emisor o cargue un archivo, recorra primero el contorno del trabajo si lo desea y ejecute con pausa, reanudación y ajustes porcentuales en vivo.' },
    'probing-tab': { title: 'La pestaña Palpado', summary: 'Palpado encuentra aristas, esquinas, agujeros, salientes, superficies y longitudes de herramienta con un palpador de contacto y muestra el plan en un diagrama. Z0 se escribe inmediatamente; Z de herramienta registra su medida inmediatamente. Revise los demás resultados antes de aplicarlos.' },
    'control-tool-setter': { title: 'El medidor fijo de herramientas', summary: 'Un medidor fijo mide una herramienta en una posición de máquina conocida; la tabla de herramientas conserva el contacto y lo compara con una herramienta de referencia medida para aplicar la longitud.' },
    'settings-tour': { title: 'La ventana Ajustes', summary: 'Ajustes reúne las preferencias de toda la aplicación en una ventana desplazable con secciones tituladas; se guardan en este ordenador, no en el archivo de proyecto.' },
    'outdated-after-open': { title: 'Todo aparece desactualizado al abrir', },
  },
}
export default words
