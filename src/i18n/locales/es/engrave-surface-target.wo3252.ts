// WO-3252: Spanish, machine-translated and checked against docs/i18n/GLOSSARY-es.md.
// The screen name Engrave stays in English so the text matches what is on screen.
import type { Translation } from '../../index'

const engraveSurfaceTarget: Translation<'engrave-surface-target.wo3252'> = {
  target: 'Objetivo',
  sceneTop: 'Parte superior de la escena (actual)',
  missingTarget: 'Sólido que falta ({{id}})',
  targetHint: 'La profundidad se mide solo desde este sólido. Todos los demás sólidos se comprueban para que la punta de la herramienta nunca los corte.',
  targetMissing: 'No se puede seguir la superficie: el objetivo elegido "{{id}}" ya no está en el proyecto. Elija otro sólido o Parte superior de la escena.',
  targetNotSolid: 'No se puede seguir la superficie: "{{name}}" no es un sólido que el grabado pueda seguir. Elija otro sólido o Parte superior de la escena.',
  targetUnread: 'No se puede seguir la superficie: no se pudo leer el objetivo elegido "{{name}}".',
  checkUnread: 'No se pudo leer {{names}}, así que la herramienta no se comprobó contra ello.',
  targetBlocked: 'No se puede seguir la superficie de "{{name}}": en X{{x}} Y{{y}} la punta de la herramienta (Z{{z}}) cortaría otro sólido cuya parte superior está en Z{{solidZ}}, así que no se generó ninguna trayectoria.',
}

export default engraveSurfaceTarget
