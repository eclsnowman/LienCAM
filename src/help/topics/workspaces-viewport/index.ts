import { localizeHelpTopics } from '../catalog'
import type { HelpTopic } from '../../types'

export const topics: HelpTopic[] = localizeHelpTopics([
  {
    id: 'cam-vs-model-workspace',
    title: 'CAM and Model workspaces',
    category: 'workspaces-viewport',
    summary: "Setup arranges the job, Design edits sketches and solids, Toolpath prepares the program, and Control runs it.",
    sections: [
  {
    "kind": "paragraph",
    "text": "Use Setup for parts, stock and work origins. Use Design for sketches and solid modeling. Use Toolpath for machining operations, simulation and Post. Use Control for the loaded program and controller. The four tabs share the same project; changing tabs preserves the view and editing state."
  },
  {
    "kind": "paragraph",
    "text": "Tool library is an app-bar action and a Home library. Post and Play are actions in Toolpath. They are not separate workspace tabs."
  }
],
    images: [],
    keywords: 'workspace cam model part tab header switch mode setup sketch toolpath simulate control tool library post process body flow between edit wrap promote choose model item chooser',
    contextKeys: ['workspace:cam', 'workspace:part', 'modal:model-entry'],
    relatedTopicIds: ['model-to-cam', 'viewer-modes', 'edit-import-as-model', 'control-tab-overview'],
    sinceVersion: '0.36.0',
  },
  {
    id: 'new-model',
    title: 'New Model',
    category: 'workspaces-viewport',
    summary: "The Design tab opens the New Model window: Create Model starts a new, empty model, or choose an existing model to open it in the Model workspace.",
    sections: [
      {
        kind: 'paragraph',
        text: "Click the Design tab and the New Model window opens. Create Model adds a new model to the project and opens it in the Model workspace, ready to build. Below it, Or choose an existing model lists the models in the project; click one to open it. An imported STEP or STL part in that list opens as a model, the same as Edit as model in the Browser. Cancel, the X or Escape closes the window and leaves you where you were; nothing is added.",
      },
      {
        kind: 'paragraph',
        text: "To change a model you already have, use its Edit model button (the pen) in the Browser, or right-click its row under Geometry and choose Edit model. That opens the existing model, not a new one.",
      },
    ],
    images: [],
    keywords: "new model create model tab window empty start build edit existing open Browser pen cancel",
    contextKeys: ['modal:new-model'],
    relatedTopicIds: ['cam-vs-model-workspace', 'model-to-cam'],
    sinceVersion: '0.36.0',
  },
  {
    id: 'viewer-modes',
    title: 'Setup, Sketch, Toolpath, Simulate',
    category: 'workspaces-viewport',
    summary: "Setup, Design, Toolpath and Control are the workspace tabs; sketch, simulation and Post tools live inside them.",
    sections: [
  {
    "kind": "paragraph",
    "text": "Setup arranges the physical job. Design offers sketch and solid modeling tools. Toolpath holds operations and their toolpaths, with Play for simulation and Post for output. Control is the program and controller workspace."
  },
  {
    "kind": "paragraph",
    "text": "Choose a tab in the app bar, then use its ribbon. The Browser and Properties cards follow that workspace and the current selection."
  }
],
    images: [],
    keywords: 'viewer mode view tab setup sketch toolpath simulate simulation badge four views switch what each shows enter sketch mode stock removal playback',
    contextKeys: ['mode:setup', 'mode:toolpath', 'mode:simulation', 'mode:sketch'],
    relatedTopicIds: ['cam-vs-model-workspace', 'toolpath-view', 'stock-simulation', 'sketch-entry'],
    sinceVersion: '0.36.0',
  },
  {
    id: 'viewport-navigation',
    title: 'Orbit, pan, zoom, view cube',
    category: 'workspaces-viewport',
    summary: 'The mouse orbits, pans, and zooms the 3D view under a scheme you pick in Settings, and the view cube or the right-click menu snaps to standard views.',
    sections: [
      {
        kind: 'paragraph',
        text: 'With the default mouse scheme, LienCAM default (right-orbit), the left button is always for selecting and tools: right-drag orbits, middle-drag pans, Shift + middle-drag also orbits, and the wheel zooms. Settings > Navigation shows the mapping on a drawn mouse and offers seven other schemes, among them Left-button orbit (the former default: left-drag orbits, right-drag pans, middle-drag zooms). Two checkboxes there reverse the zoom and pan directions. A plain right-click, without dragging, opens the view menu. If your browser opens it as you press the right button, dragging more than 10 pixels dismisses it while the drag continues; the menu does not stay over the moving view. On a touch screen, one finger orbits and two fingers pinch-zoom and pan. The same scheme applies in every view: the CAM 3D view, the Model workspace, sketches, simulation, the Control preview and the mesh flatness viewer. Inside a sketch the left button belongs to the sketch tools, and the CAM sketch view stays looking straight down.',
      },
      {
        kind: 'steps',
        steps: [
          'Click a face of the view cube in the bottom-left corner (TOP, FRONT, RIGHT, BACK, LEFT, BOT) to turn the view to that side. The X, Y, and Z arrows on the cube show which way the axes point.',
          'Or right-click an empty spot in the 3D view: Fit all zooms to fit the imported 3D parts (STL and STEP) in view, Isometric view gives the three-quarter overview, and Top view looks straight down.',
        ],
      },
      {
        kind: 'tip',
        text: 'The CAM view uses a flat (orthographic) projection, so parallel edges stay parallel and lengths on screen do not shrink with distance.',
      },
      { kind: 'image', slot: 'view-cube' },
    ],
    images: [
      {
        slot: 'view-cube',
        file: 'view-cube.webp',
        alt: 'The view cube with labeled faces and XYZ axis arrows, and the right-click view menu',
        captureNotes: 'Close crop of the bottom-left view cube with its face labels, axis arrows and letters, and the Display mode button beside it; a second crop shows the right-click menu of the 3D view with Fit all, Isometric view, and Top view.',
        status: 'done',
      },
    ],
    keywords: 'navigate orbit pan zoom rotate mouse scheme preset middle button wheel touch pinch view cube iso isometric top fit all right click axis invert orthographic',
    contextKeys: ['workspace:cam', 'workspace:part'],
    relatedTopicIds: ['viewer-modes', 'display-modes', 'settings-defaults'],
    sinceVersion: '0.36.0',
  },
  {
    id: 'display-modes',
    title: 'Shading and display modes',
    category: 'workspaces-viewport',
    summary: 'The Display Mode flyout beside the view cube picks how bodies are shaded and holds the grid, height-plane, and section-view controls.',
    sections: [
      {
        kind: 'steps',
        steps: [
          'Click the Display mode button (a small cube with a gear) beside the view cube in the bottom-left corner of the 3D view to open the Display Mode flyout.',
          'Pick a shading mode: Shaded with edges, Shaded, no edges, Unshaded (wireframe), or Translucent - useful for seeing pockets and toolpaths through the part.',
          'Below that: Grid spacing sets the spacing of the floor grid, Nest seed outline shows or hides the outline box drawn around each nest\'s seed part, and Height planes shows the operation height planes, with a checkbox for each one (Clearance, Retract, Feed Height, Top of Stock, Bottom of Cut).',
        ],
      },
      {
        kind: 'paragraph',
        text: 'At the bottom sits Section view: a checkbox that slices the scene with a cutting plane. Choose the Axis (X, Y, or Z), move the Pos slider, or click Drag plane and drag up or down in the 3D view. Flip side keeps the other half instead, and Clear turns section view off and resets its controls. The slice is for looking inside only - it never changes your geometry.',
      },
      { kind: 'image', slot: 'shading-compare' },
      {
        kind: 'paragraph',
        text: 'In Unshaded (wireframe), a curved face such as a sphere or a cylinder is drawn with its outline, so a round body reads as round and not as a bare grid of edges, from any angle in Perspective or Orthographic.',
      },
      { kind: 'image', slot: 'wireframe-outline' },
    ],
    images: [
      {
        slot: 'wireframe-outline',
        file: 'wireframe-outline.webp',
        alt: 'A sphere, a cylinder and a block in Unshaded (wireframe) with the curved faces outlined',
        captureNotes: 'Design, Display mode set to Unshaded (wireframe): a sphere, a cylinder and a block, perspective view.',
        status: 'done',
      },
      {
        slot: 'shading-compare',
        file: 'shading-compare.webp',
        alt: 'The Display Mode flyout open beside the view cube',
        captureNotes: 'The Display Mode flyout open beside the view cube, showing the four shading modes, Grid spacing, Nest seed outline, Height planes with its per-plane checkboxes, and the Section view controls.',
        status: 'done',
      },
    ],
    keywords: 'display mode shading shaded edges wireframe unshaded translucent transparent section view slice cut plane axis flip drag plane grid spacing height planes nest seed flyout',
    contextKeys: ['workspace:cam'],
    relatedTopicIds: ['height-planes-viewport', 'visibility-toggles', 'viewport-navigation'],
    sinceVersion: '0.36.0',
  },
  {
    id: 'design-tree',
    title: "The Browser",
    category: 'workspaces-viewport',
    summary: "The Browser card lists the objects for the current workspace and offers their context commands.",
    sections: [
  {
    "kind": "paragraph",
    "text": "The left Browser card changes with the workspace: Setup lists the job and its objects, Design lists the part being edited, and Toolpath lists operations. Select a row to show its Properties. Right-click for commands that apply to that object."
  },
  {
    "kind": "paragraph",
    "text": "Use the Browser search to find an object. Use the visibility controls to show or hide it. F2 renames a selected object when that action is available. In Toolpath, select an Outdated operation to read its reason in the Properties card, then Generate it again."
  }
],
    images: [],
    keywords: "Browser browser left panel stock geometry setups section folder drag reorder rename f2 double click context menu right click eye visibility lock suppress badge outdated ready error pending filter search collapse expand regen all",
    contextKeys: ['workspace:cam'],
    relatedTopicIds: ['operation-folders', 'stock-membership', 'properties-panel', 'provenance-badges'],
    sinceVersion: '0.36.0',
  },
  {
    id: 'properties-panel',
    title: "The Properties card",
    category: 'workspaces-viewport',
    summary: "Properties cards follow the selection and the editing task in the current workspace.",
    sections: [
  {
    "kind": "paragraph",
    "text": "Select an object in the Browser or view to open its Properties card. Setup edits placement, stock and work origins. Design shows the current modeling or sketch tool. Toolpath shows the operation, a selected move, simulation results or Post."
  },
  {
    "kind": "paragraph",
    "text": "Card headers show the object or task, its status and available actions. An Outdated operation shows its reason below the status in the Operation card. Expand a section to edit its fields. Use the card footer to confirm or cancel an editing task; the selected object stays in the same project."
  }
],
    images: [],
    keywords: "Properties card right side inspector selection edit inline value height pass parameter feed outdated regenerate collapsible group smart user override sketch toolbox move",
    contextKeys: ['panel:properties:operation'],
    relatedTopicIds: ['design-tree', 'generation-failures', 'height-truthfulness'],
    sinceVersion: '0.36.0',
  },
  {
    id: 'error-details',
    title: 'Where error details live',
    category: 'workspaces-viewport',
    summary: "Troubleshoot and Help > Messages list every event, warning and error of the current session.",
    sections: [
  {
    "kind": "paragraph",
    "text": "The console pill in the bottom strip opens a small card with the newest warnings and errors, each with a bug icon to report it (and Save a copy where the app kept your project). Troubleshoot on that card, or Help > Messages, opens this page with the whole log below: events with their severity, source and time. Use the severity filters to narrow the list, Clear to empty it, and the bug icon on a warning or error to report it with its diagnostic context."
  },
  {
    "kind": "paragraph",
    "text": "A failure remains visible in the relevant card or view. The console pill shows unread errors. Help offers an alarm or unread error first when one needs attention."
  }
],
    images: [],
    keywords: 'error details console warning refusal event log filter info success linked select troubleshoot clear unread',
    contextKeys: ['error:recent'],
    relatedTopicIds: ['generation-failures'],
    sinceVersion: '0.16.1',
  },
  {
    id: 'toolpath-view',
    title: 'Reading the toolpath view',
    category: 'workspaces-viewport',
    summary: 'Toolpath moves are colored by type, and the Legend chip opens a list where each type can be hidden or shown on its own.',
    sections: [
      {
        kind: 'paragraph',
        text: 'Every drawn move has a type, and each type has its own color: Cut, Rapid (drawn dashed), Helix, Ramp, Plunge, Stepover, Fast Traverse, Wall Follow, Finish, Lead-in, and Lead-out. The legend uses the same colors as the lines in the 3D view.',
      },
      {
        kind: 'steps',
        steps: [
          'Click the Legend chip in the bottom-right corner of the Toolpath or Simulate view. The number on it counts how many move types are showing.',
          'The list shows only the move types the toolpaths on screen actually use. Click a row to hide or show that type - the eye icon changes and the lines disappear or come back.',
          'In the Toolpath view the legend also holds the Roughing stock preview checkbox, which shades the material a roughing pass leaves behind.',
          "Click a single move in the 3D view to see its numbers in the Properties card.",
        ],
      },
      {
        kind: 'tip',
        text: 'Hiding Rapid is the quickest way to declutter a busy path and look at just the cutting moves; showing only Lead-in and Lead-out is a quick check of your entry moves.',
      },
      { kind: 'image', slot: 'legend' },
    ],
    images: [
      {
        slot: 'legend',
        file: 'legend.webp',
        alt: 'A colored toolpath with the open legend listing move types, Rapid hidden',
        captureNotes: 'Toolpath view of an operation with several move types, the legend open with Rapid hidden (struck through, eye off) and the chip number visible.',
        status: 'done',
      },
    ],
    keywords: 'toolpath view colors move type role legend chip cut rapid dashed helix ramp plunge stepover fast traverse wall follow finish lead-in lead-out hide show eye roughing preview pick move',
    contextKeys: ['mode:toolpath'],
    relatedTopicIds: ['viewer-modes', 'creating-operations', 'stock-simulation', 'cut-time'],
    sinceVersion: '0.36.0',
  },
  {
    id: 'visibility-toggles',
    title: 'What the eye toggles control',
    category: 'workspaces-viewport',
    summary: "Four buttons at the top of the 3D view show or hide the stock, parts, grid, and WCS marker, and finer eyes live in the Display Mode flyout, the Browser, and the toolpath legend.",
    sections: [
      {
        kind: 'steps',
        steps: [
          'The four buttons at the top of the 3D view: Toggle stock, Toggle geometry (all parts at once), Toggle grid, and Toggle WCS (the work-origin axis marker). A lit button means the item is showing.',
          'Right-clicking an empty spot in the 3D view offers the same switches as words - Hide stock, Hide parts, Hide toolpaths, Hide grid (or Show ..., when hidden).',
          'The Display Mode flyout by the view cube holds the height planes, with a checkbox for each one, and the nest seed outline.',
          "Each part and each layer in the Browser has its own eye, and each move type has its own eye in the toolpath legend.",
        ],
      },
      {
        kind: 'paragraph',
        text: 'All of these only change what you see. Hiding something never removes it from the project or from toolpath generation, posting, or simulation.',
      },
      { kind: 'image', slot: 'toolbar-toggles' },
    ],
    images: [
      {
        slot: 'toolbar-toggles',
        file: 'toolbar-toggles.webp',
        alt: 'The four show/hide buttons at the top of the 3D view with a tooltip showing',
        captureNotes: 'Crop of the four buttons at the top of the 3D view (stock, geometry, grid, WCS) with the pointer on Toggle geometry so its tooltip shows.',
        status: 'done',
      },
    ],
    keywords: 'visibility toggle eye show hide stock geometry parts grid axes wcs marker toolbar toolpaths height planes seed outline layer per-part right click display only',
    contextKeys: ['mode:setup', 'workspace:cam'],
    relatedTopicIds: ['display-modes', 'toolpath-view', 'design-tree'],
    sinceVersion: '0.36.0',
  },
])
