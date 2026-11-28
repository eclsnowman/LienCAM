// Owner 11-13 (c): the one line a Pocket shows when its square corners overload the cutter.
const pocketCornerLoad = {
  line: 'Corners cut up to {{width}}x the stepover. Adaptive keeps the load even.',
  switch: 'Switch to Adaptive',
} as const

export default pocketCornerLoad

declare module 'i18next' {
  interface ResourceNamespaceMap {
    'pocket-corner-load': typeof pocketCornerLoad
  }
}
