// WO-3245: words for Mirror's "New body" result - the original stays and the
// reflection becomes a second, independent body.
const bodyMirrorCopy = {
  railTip: 'Mirror one body across a plane. The reflection replaces the original, or is added as a new body.',
  keepOriginal: 'Keep the original (new body)',
  keepOriginalTip: 'Keep the original body and add the reflection as a separate body. Overlapping bodies stay separate until you join them with a Boolean.',
  newBody: 'New body',
  newBodyTip: 'The original stays as it is; the reflection is a separate body with its own row, colour, export and machining.',
} as const

export default bodyMirrorCopy

declare module 'i18next' {
  interface ResourceNamespaceMap {
    'body-mirror-copy.wo3245': typeof bodyMirrorCopy
  }
}
