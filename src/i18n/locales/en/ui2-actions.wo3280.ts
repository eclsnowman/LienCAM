// WO-3280: English words of the New UI kit actions (Prompt bar, View cube, unavailable lock).


const ui2Actions = {
  cancel: 'Cancel',
  escKey: 'Esc',
  locked: 'Locked',
  viewMenu: 'View',
  homeView: "Home view",
  displayStyles: "Display styles",
  floorGrid: "Floor grid",
  floorGridTip: "Show or hide the floor grid",
  setHomeView: "Set as home view",
  faceTip: '{{view}} view',
} as const

export default ui2Actions

declare module 'i18next' {
  interface ResourceNamespaceMap {
    'ui2-actions.wo3280': typeof ui2Actions
  }
}
