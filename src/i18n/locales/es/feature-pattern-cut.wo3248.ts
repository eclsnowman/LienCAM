// WO-3248: shared Feature pattern cut labels.
const cutPattern = {
  "railTip": "Repetir en línea el taladro o corte ciego por extrusión seleccionado.",
  "noSeed": "Seleccione un taladro o una extrusión ciega de eliminación en el árbol.",
  "unsupported": "El patrón no puede repetir {{detail}}. Admite un taladro plano o una extrusión ciega de eliminación con un único destino explícito; no admite selección múltiple, redondeos, chaflanes ni edición directa. No se cambió nada.",
  "previewReady": "Vista previa: {{count}} cortes más en {{body}}.",
  "failed": "Miembro {{member}}: no se pudo crear el corte por extrusión ({{detail}}). No se cambió nada."
} as const

export default cutPattern
