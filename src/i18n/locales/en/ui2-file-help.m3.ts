// M3 File/Help: the words of the File and Help menus of the New UI app bar.
const ui2FileHelp = {
  capProject: "Project",
  capBringIn: "Bring in",
  capSendOut: "Send out",
  newProject: "New project",
  open: "Open...",
  openRecent: "Open recent",
  recentAll: "All recent on the Start page",
  startPage: "Start page and examples",
  save: "Save",
  projectsInBrowser: "Projects in this browser...",
  importPart: "Import part (STEP, IGES, STL, OBJ, DXF, SVG)...",
  importSketch: "Import into a sketch (DXF, SVG)...",
  importPost: "Import post processor...",
  exportGcode: "Export G-code...",
  setupSheet: "Setup sheet...",
  exportSketch: "Export sketch (DXF, SVG)...",
  exportProject: "Export project...",
  libraries: "Libraries",
  machines: "Machines...",
  toolLibrary: "Tool library...",
  shopLibrary: "Shop library...",
  sharePost: "Share post processor...",
  savePostAs: "Save post processor as...",
  settings: "Settings...",
  shortcuts: "Keyboard shortcuts...",
  helpCenter: "Help center",
  guidedSetup: "Guided setup tour",
  messages: "Messages...",
  reportProblem: "Report a problem...",
  connectAssistant: "Connect an AI assistant...",
  about: "About LienCAM",
  helpOn: "Help: {{topic}}",
  contextHelp: "Help for what you are doing",
  alarmRow: "Alarm {{code}}: what to do",
  alarmRowNoCode: "Alarm: what to do",
  errorRow: "New error: read it",
  whatsThis: "What's this?",
  whatsThisHint: "Click anything for its Help. Esc leaves.",
  clickForHelp: "{{topic}} · click for Help",
}

export default ui2FileHelp

declare module 'i18next' {
  interface ResourceNamespaceMap {
    'ui2-file-help.m3': typeof ui2FileHelp
  }
}
