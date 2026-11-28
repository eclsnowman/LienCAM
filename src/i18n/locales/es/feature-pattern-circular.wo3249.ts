// WO-3249: circular Feature pattern controls and refusals.
const circularPattern = {
  "railTip": "Repetir el taladro seleccionado en fila o alrededor de un eje.",
  "distribution": "Distribución",
  "linear": "Lineal",
  "circular": "Circular",
  "axisOrigin": "Origen del eje",
  "axisDirection": "Dirección del eje",
  "extent": "Extensión",
  "fullCircle": "Círculo completo",
  "arc": "Arco",
  "angle": "Ángulo (grados)",
  "semantics": "La cantidad incluye el original. Círculo completo: el signo del ángulo indica el sentido. Arco: el ángulo es el barrido total.",
  "holeOnly": "Los patrones circulares solo admiten un taladro plano. No se modificó nada.",
  "axisUnsupported": "El eje circular debe ser paralelo a la normal de la cara de soporte. No se modificó nada.",
  "invalid": "Use un eje y un ángulo finitos y no nulos, al menos 2 elementos y un miembro activo.",
  "limitations": "La disposición rectangular en dos direcciones aún no está disponible. La repetición ordenada de varias operaciones aún no está disponible. El seguimiento de un eje de referencia aún no está disponible."
} as const

export default circularPattern
