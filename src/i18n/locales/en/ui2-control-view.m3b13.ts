// M3 B13: words of the Control preview's view furniture (camera bar, Show card rows), the
// program-vs-machine note and the Connect note.
const ui2ControlView = {
  "cameraBar": "Preview camera",
  "followOn": "Following the tool: click to keep the view still",
  "followOff": "Follow the tool",
  "fitMachine": "Fit the machine table",
  "fitProgram": "Fit the program",
  "intendedStockUnavailable": "The loaded program has no intended stock.",
  "row": {
    "intendedStock": "Intended stock",
    "stock": "Stock",
    "toolpath": "Toolpath",
    "model": "Model",
    "doneMoves": "Moves already run",
    "grid": "Grid"
  },
  "mismatchWcs": "This program cuts in {{program}}; {{active}} is active now.",
  "connectPickPort": "Pick the controller's port in the list the browser opened.",
  "connectNoPort": "No machine connected: no port was picked. Plug in the controller's USB cable, press Connect and pick its port."
}

export default ui2ControlView

declare module 'i18next' {
  interface ResourceNamespaceMap {
    'ui2-control-view.m3b13': typeof ui2ControlView
  }
}
