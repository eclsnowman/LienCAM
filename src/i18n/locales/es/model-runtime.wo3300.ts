// WO-3300: Spanish, machine-translated and checked against docs/i18n/GLOSSARY.md.
import type { Translation } from '../../index'

const modelRuntime: Translation<'model-runtime.wo3300'> = {
  card: {
    input: 'Entrada',
    extent: 'Extensión',
    options: 'Opciones',
    edges: 'Aristas',
    faces: 'Caras',
    size: 'Tamaño',
  },
  label: {
    exportStl: 'Exportar STL',
  },
  reason: {
    openModel: 'Abra primero el espacio de trabajo Modelo.',
    featureBeingApplied: 'Espere a que termine de aplicarse la operación.',
    finishForm: 'Termine o salga de Form primero.',
    finishRelief: 'Termine o salga de Relief primero.',
    pickInProgress: 'Termine o cancele primero la selección en curso.',
    selectSketchToReattach: 'Seleccione un croquis situado sobre una cara para volver a anclarlo.',
    drawSketchFirst: 'Dibuje primero un croquis.',
    drawTwoSketches: 'Loft necesita dos croquis. Dibuje primero otro croquis.',
    makeBodyFirst: 'Cree o importe primero un cuerpo.',
    needTwoBodies: 'Boolean necesita dos cuerpos. Cree o importe primero otro cuerpo.',
    makeBodyOrFinishPick: 'Cree o importe primero un cuerpo, o termine el croquis o la selección en curso.',
    needBodyWithHole: 'Cree o importe primero un cuerpo con un agujero, o termine la selección en curso.',
    selectBodyFirst: 'Seleccione primero un cuerpo.',
    selectEditableFeature: 'Seleccione primero en el árbol una operación que se pueda editar.',
    nothingToUndo: 'Todavía no hay nada que deshacer.',
    nothingToRedo: 'No hay nada que rehacer.',
  },
}

export default modelRuntime
