<!-- Generated from the in-app Help by tools/release/help-to-wiki.mjs. Do not edit by hand. -->

# Getting around

- [What LienCAM is](#welcome-overview)
- [Your first toolpath](#first-toolpath)
- [Saving and opening projects](#projects-save-open)
- [mm and inch](#units)
- [Undo and history](#undo)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [The five screen regions](#ui-tour)
- [CAM and Model workspaces](#cam-vs-model-workspace)
- [New Model](#new-model)
- [Setup, Sketch, Toolpath, Simulate](#viewer-modes)
- [Orbit, pan, zoom, view cube](#viewport-navigation)
- [Shading and display modes](#display-modes)
- [The Browser](#design-tree)
- [The Properties card](#properties-panel)
- [Where error details live](#error-details)
- [Reading the toolpath view](#toolpath-view)
- [What the eye toggles control](#visibility-toggles)
- [Recovering from a crash](#blank-or-crashed)
- [GPU capability fallbacks](#gpu-limits)
- [Machine alarms](#machine-alarms)

<a id="welcome-overview"></a>

## What LienCAM is

A CAM and CAD app that turns drawings and models into G-code and saves self-contained project files.

LienCAM turns 2D drawings and 3D models into G-code for a CNC router or mill. It runs in your web browser. Projects are ordinary .camproject files you save to and open from your own computer.

The four workspace tabs are Setup, Design, Toolpath and Control. Setup arranges parts, stock and work origins. Design holds sketching and solid modeling. Toolpath creates operations, generates paths, simulates them and posts G-code. Control runs the program on the machine.

Each workspace has its own ribbon, Browser card, 3D view and Properties cards. Home opens projects and shared libraries. The console pill in the bottom strip opens Messages; its tooltip shows the current job status. See The five screen regions for the interface tour.

See also: [The five screen regions](Getting-around#ui-tour), [Your first toolpath](Getting-around#first-toolpath), [Saving and opening projects](Getting-around#projects-save-open).

<a id="first-toolpath"></a>

## Your first toolpath

Import a part, add a setup, create an operation, check the toolpath, and post G-code.

1. In Setup, click Import part in the ribbon and pick a DXF, SVG, STL, OBJ, STEP or IGES file. The part gets auto stock and a setup.
2. Click Stock to choose Auto or Fixed and set margins or size. From part opens a new setup with stock sized around a part you pick. Click Work origin to choose the work offset and zero point in the Properties card, then click OK.
3. Open Toolpath and click an operation in the ribbon, such as Face, Pocket, Contour or Drill. In Properties, pick a tool under Tool and a source under Geometry. Set Heights, then click Create. The toolpath is generated at once.
4. Check the path in the view. Click Simulate to play it. After an edit, click Generate for the selected operation or Generate all for the whole job.
5. In Toolpath, click Post in the Output group. Review the G-code and use Export G-code to save the file for your machine.

> **Tip:** Read the state on each operation in the Operations tree and its Properties card. A failed operation shows a reason in the card. Fix the cause, then click Generate.

![New UI Setup stock card and Toolpath ribbon](images/first-toolpath/first-toolpath-strip.webp)

See also: [What LienCAM is](Getting-around#welcome-overview), [Setup and WCS](Setup-Stock-and-Workholding#setup-wcs), [Operation generation failures](Toolpaths-2.5D#generation-failures), [Saving and opening projects](Getting-around#projects-save-open).

<a id="projects-save-open"></a>

## Saving and opening projects

Projects save as self-contained .camproject files that carry your parts, tools, models, and toolpaths inside them.

1. Click Save in the header. The project is saved as a .camproject file named after the project, with spaces turned into underscores. In a browser it goes to your normal download folder; when LienCAM runs as a desktop program, a Save window asks where to put it.
2. Click Open in the header to open the project picker. Choose an example, a recent project in the desktop app, or Browse... to pick a .camproject file. While it opens, the header and the status bar show "Opening" with what is being loaded.
3. Click New in the header to start a fresh project. Your machines, tool library, and settings stay as they are - only the project is replaced.

A .camproject file is self-contained. It carries the imported STL and STEP parts, the tools your operations use (with their libraries and holders), and any models built in the Model workspace. You can move the file to another computer or send it to someone else and it opens complete - the original import files are not needed again.

Computed toolpaths are saved in the file too, so a saved project reopens with its operations ready. When a project uses tools your tool library does not have, opening it adds them to your library and the status bar says how many were added; tools you already have are never replaced. Settings and your machine library belong to this computer, not to the file.

The desktop picker shows recent projects with their folder and last-opened time. Remove from list removes only the recent entry; a moved or missing file stays listed but cannot be opened from that entry. Examples show part previews and open with the sample hobby router. Help \> Open an example project opens the Examples section again. Tick Always go straight to the file browser in the picker or Settings \> Opening projects to make Open go straight to Browse instead.

![The New, Open, and Save buttons in the header](images/projects-save-open/file-buttons.webp)

When the project is empty, the picker offers Start with an empty project. Choose it to close the picker and begin drawing; it does not replace a project that already has work in it.

See also: [Your first toolpath](Getting-around#first-toolpath), [Operation generation failures](Toolpaths-2.5D#generation-failures), [The machine prompt when opening a project](Control#machine-choice).

<a id="units"></a>

## mm and inch

Display units change what you see and type; export units set whether posted G-code uses G21 or G20.

1. Click Settings in the header and find the Units section below STL Projection.
2. Set Display units to mm or in. This changes the units shown and typed everywhere in the app, and the status bar shows the current choice. Values are kept in millimeters inside the app, so switching back and forth never changes your part.
3. Set Export units to mm or in. This controls the posted G-code only: G21 for millimeters, G20 for inches.

The two settings are independent, so you can design in one unit system and post in the other - for example, work in millimeters on screen while posting inch G-code for your machine.

![The Units section of the Settings window with Display units and Export units](images/units/units-settings.webp)

See also: [What LienCAM is](Getting-around#welcome-overview), [The Settings window](Settings#settings-tour).

<a id="undo"></a>

## Undo and history

Ctrl+Z undoes the last change, Ctrl+Y redoes it, and the app keeps the last 50 changes.

Press Ctrl+Z to undo and Ctrl+Y (or Ctrl+Shift+Z) to redo, or use the Undo and Redo buttons at the right of the header. The app keeps the last 50 changes. Making a new edit after undoing discards the redo steps, as in most programs.

The buttons act on whichever workspace is active: in the CAM workspace they step through project changes, and in the Model workspace they step through modeling changes. The Control tab has no Undo or Redo. While you are typing in a text or number field, Ctrl+Z is the normal text undo for that field.

> **Tip:** Toolpaths are not kept in the undo history, so an operation that was ready comes back from an undo marked outdated. Press G to regenerate the selected operation or Shift+G to regenerate all of them.

See also: [Keyboard shortcuts](Getting-around#keyboard-shortcuts), [Operation generation failures](Toolpaths-2.5D#generation-failures).

<a id="keyboard-shortcuts"></a>

## Keyboard shortcuts

Shortcuts follow the active workspace and stay out of the way while you are typing.

1. CAM: N opens a new operation on the active setup; G regenerates the selected operation; Shift+G regenerates all; Delete or Backspace deletes the selected part, operation, or setup after you confirm; F2 renames the selected tree row.
2. Setup: while dragging a selected part by a plane or center handle, hold Shift to lock the move to the axis you are moving along most. The single-axis arrow handles always move along their own axis.
3. F4 repeats the last tool in Setup or Design with its current settings. Each workspace remembers its own tool. Change the key in Settings \> Keyboard shortcuts. Machine commands are never repeated.
4. Sketch drawing tools: L line, R rectangle, C circle, A arc, S spline, G text, D dimension. Sketch editing tools: T trim, K split, E extend, O offset, M mirror, F fillet, H chamfer, V move, W rotate, X scale; 1, 2, and 3 make linear, circular, and along-a-path patterns. I shows or hides the Measure readout and Q switches construction on or off. Tab turns a rectangle into an angled rectangle while drawing it. Enter finishes the current chain; Escape cancels or returns to Select; Delete removes the selected sketch items.
5. Everywhere: Ctrl+Z undoes and Ctrl+Y or Ctrl+Shift+Z redoes in the active workspace. Single-key shortcuts do nothing while a text field, dropdown, or window has the keyboard.

See also: [Where error details live](Getting-around#error-details), [Undo and history](Getting-around#undo), [Drawing entities](Sketch#sketch-draw-tools).

<a id="ui-tour"></a>

## The five screen regions

The workspace tabs and ribbon, Browser, view, Properties cards and console strip each have one job.

1. The app bar holds Home, Save, Undo, Redo and the Setup, Design, Toolpath and Control tabs. Settings and Help are at the right. The ribbon below changes with the active workspace.
2. The Browser card on the left lists the objects for this workspace. Select a row to show its Properties; right-click it for the commands that apply to it.
3. The central view shows the parts, sketches, toolpaths or machine program. Its view controls change with the workspace.
4. Properties cards on the right edit the selected object or the operation in progress. A folded card or rail button opens it again.
5. The bottom strip holds workspace status and the console pill. Click the pill, or Help \> Messages, for events, warnings and errors.

![Setup in the current four-workspace interface at 1920 pixels](images/ui-tour/workspace.png)

See also: [What LienCAM is](Getting-around#welcome-overview), [Your first toolpath](Getting-around#first-toolpath), [Where error details live](Getting-around#error-details), [Keyboard shortcuts](Getting-around#keyboard-shortcuts).

<a id="cam-vs-model-workspace"></a>

## CAM and Model workspaces

Setup arranges the job, Design edits sketches and solids, Toolpath prepares the program, and Control runs it.

Use Setup for parts, stock and work origins. Use Design for sketches and solid modeling. Use Toolpath for machining operations, simulation and Post. Use Control for the loaded program and controller. The four tabs share the same project; changing tabs preserves the view and editing state.

Tool library is an app-bar action and a Home library. Post and Play are actions in Toolpath. They are not separate workspace tabs.

See also: [Model-to-CAM flow](Model#model-to-cam), [Setup, Sketch, Toolpath, Simulate](Getting-around#viewer-modes), [Editing an import as a model](Importing-files#edit-import-as-model), [The Control tab](Control#control-tab-overview).

<a id="new-model"></a>

## New Model

The Design tab opens the New Model window: Create Model starts a new, empty model, or choose an existing model to open it in the Model workspace.

Click the Design tab and the New Model window opens. Create Model adds a new model to the project and opens it in the Model workspace, ready to build. Below it, Or choose an existing model lists the models in the project; click one to open it. An imported STEP or STL part in that list opens as a model, the same as Edit as model in the Browser. Cancel, the X or Escape closes the window and leaves you where you were; nothing is added.

To change a model you already have, use its Edit model button (the pen) in the Browser, or right-click its row under Geometry and choose Edit model. That opens the existing model, not a new one.

See also: [CAM and Model workspaces](Getting-around#cam-vs-model-workspace), [Model-to-CAM flow](Model#model-to-cam).

<a id="viewer-modes"></a>

## Setup, Sketch, Toolpath, Simulate

Setup, Design, Toolpath and Control are the workspace tabs; sketch, simulation and Post tools live inside them.

Setup arranges the physical job. Design offers sketch and solid modeling tools. Toolpath holds operations and their toolpaths, with Play for simulation and Post for output. Control is the program and controller workspace.

Choose a tab in the app bar, then use its ribbon. The Browser and Properties cards follow that workspace and the current selection.

See also: [CAM and Model workspaces](Getting-around#cam-vs-model-workspace), [Reading the toolpath view](Getting-around#toolpath-view), [Stock simulation](Simulate#stock-simulation), [Starting a sketch](Sketch#sketch-entry).

<a id="viewport-navigation"></a>

## Orbit, pan, zoom, view cube

The mouse orbits, pans, and zooms the 3D view under a scheme you pick in Settings, and the view cube or the right-click menu snaps to standard views.

With the default mouse scheme, LienCAM default (right-orbit), the left button is always for selecting and tools: right-drag orbits, middle-drag pans, Shift + middle-drag also orbits, and the wheel zooms. Settings \> Navigation shows the mapping on a drawn mouse and offers seven other schemes, among them Left-button orbit (the former default: left-drag orbits, right-drag pans, middle-drag zooms). Two checkboxes there reverse the zoom and pan directions. A plain right-click, without dragging, opens the view menu. If your browser opens it as you press the right button, dragging more than 10 pixels dismisses it while the drag continues; the menu does not stay over the moving view. On a touch screen, one finger orbits and two fingers pinch-zoom and pan. The same scheme applies in every view: the CAM 3D view, the Model workspace, sketches, simulation, the Control preview and the mesh flatness viewer. Inside a sketch the left button belongs to the sketch tools, and the CAM sketch view stays looking straight down.

1. Click a face of the view cube in the bottom-left corner (TOP, FRONT, RIGHT, BACK, LEFT, BOT) to turn the view to that side. The X, Y, and Z arrows on the cube show which way the axes point.
2. Or right-click an empty spot in the 3D view: Fit all zooms to fit the imported 3D parts (STL and STEP) in view, Isometric view gives the three-quarter overview, and Top view looks straight down.

> **Tip:** The CAM view uses a flat (orthographic) projection, so parallel edges stay parallel and lengths on screen do not shrink with distance.

![The view cube with labeled faces and XYZ axis arrows, and the right-click view menu](images/viewport-navigation/view-cube.webp)

See also: [Setup, Sketch, Toolpath, Simulate](Getting-around#viewer-modes), [Shading and display modes](Getting-around#display-modes), [Projection, DXF import, nesting, and navigation](Settings#settings-defaults).

<a id="display-modes"></a>

## Shading and display modes

The Display Mode flyout beside the view cube picks how bodies are shaded and holds the grid, height-plane, and section-view controls.

1. Click the Display mode button (a small cube with a gear) beside the view cube in the bottom-left corner of the 3D view to open the Display Mode flyout.
2. Pick a shading mode: Shaded with edges, Shaded, no edges, Unshaded (wireframe), or Translucent - useful for seeing pockets and toolpaths through the part.
3. Below that: Grid spacing sets the spacing of the floor grid, Nest seed outline shows or hides the outline box drawn around each nest's seed part, and Height planes shows the operation height planes, with a checkbox for each one (Clearance, Retract, Feed Height, Top of Stock, Bottom of Cut).

At the bottom sits Section view: a checkbox that slices the scene with a cutting plane. Choose the Axis (X, Y, or Z), move the Pos slider, or click Drag plane and drag up or down in the 3D view. Flip side keeps the other half instead, and Clear turns section view off and resets its controls. The slice is for looking inside only - it never changes your geometry.

![The Display Mode flyout open beside the view cube](images/display-modes/shading-compare.webp)

In Unshaded (wireframe), a curved face such as a sphere or a cylinder is drawn with its outline, so a round body reads as round and not as a bare grid of edges, from any angle in Perspective or Orthographic.

![A sphere, a cylinder and a block in Unshaded (wireframe) with the curved faces outlined](images/display-modes/wireframe-outline.webp)

See also: [Seeing height planes](Setup-Stock-and-Workholding#height-planes-viewport), [What the eye toggles control](Getting-around#visibility-toggles), [Orbit, pan, zoom, view cube](Getting-around#viewport-navigation).

<a id="design-tree"></a>

## The Browser

The Browser card lists the objects for the current workspace and offers their context commands.

The left Browser card changes with the workspace: Setup lists the job and its objects, Design lists the part being edited, and Toolpath lists operations. Select a row to show its Properties. Right-click for commands that apply to that object.

Use the Browser search to find an object. Use the visibility controls to show or hide it. F2 renames a selected object when that action is available. In Toolpath, select an Outdated operation to read its reason in the Properties card, then Generate it again.

See also: [Operation folders and suppression](Toolpaths-2.5D#operation-folders), [Which stock owns a part](Setup-Stock-and-Workholding#stock-membership), [The Properties card](Getting-around#properties-panel), [Edited, stale and approx badges](Importing-files#provenance-badges).

<a id="properties-panel"></a>

## The Properties card

Properties cards follow the selection and the editing task in the current workspace.

Select an object in the Browser or view to open its Properties card. Setup edits placement, stock and work origins. Design shows the current modeling or sketch tool. Toolpath shows the operation, a selected move, simulation results or Post.

Card headers show the object or task, its status and available actions. An Outdated operation shows its reason below the status in the Operation card. Expand a section to edit its fields. Use the card footer to confirm or cancel an editing task; the selected object stays in the same project.

See also: [The Browser](Getting-around#design-tree), [Operation generation failures](Toolpaths-2.5D#generation-failures), [Generated-plane truth](Setup-Stock-and-Workholding#height-truthfulness).

<a id="error-details"></a>

## Where error details live

Troubleshoot and Help \> Messages list every event, warning and error of the current session.

The console pill in the bottom strip opens a small card with the newest warnings and errors, each with a bug icon to report it (and Save a copy where the app kept your project). Troubleshoot on that card, or Help \> Messages, opens this page with the whole log below: events with their severity, source and time. Use the severity filters to narrow the list, Clear to empty it, and the bug icon on a warning or error to report it with its diagnostic context.

A failure remains visible in the relevant card or view. The console pill shows unread errors. Help offers an alarm or unread error first when one needs attention.

See also: [Operation generation failures](Toolpaths-2.5D#generation-failures).

<a id="toolpath-view"></a>

## Reading the toolpath view

Toolpath moves are colored by type, and the Legend chip opens a list where each type can be hidden or shown on its own.

Every drawn move has a type, and each type has its own color: Cut, Rapid (drawn dashed), Helix, Ramp, Plunge, Stepover, Fast Traverse, Wall Follow, Finish, Lead-in, and Lead-out. The legend uses the same colors as the lines in the 3D view.

1. Click the Legend chip in the bottom-right corner of the Toolpath or Simulate view. The number on it counts how many move types are showing.
2. The list shows only the move types the toolpaths on screen actually use. Click a row to hide or show that type - the eye icon changes and the lines disappear or come back.
3. In the Toolpath view the legend also holds the Roughing stock preview checkbox, which shades the material a roughing pass leaves behind.
4. Click a single move in the 3D view to see its numbers in the Properties card.

> **Tip:** Hiding Rapid is the quickest way to declutter a busy path and look at just the cutting moves; showing only Lead-in and Lead-out is a quick check of your entry moves.

![A colored toolpath with the open legend listing move types, Rapid hidden](images/toolpath-view/legend.webp)

See also: [Setup, Sketch, Toolpath, Simulate](Getting-around#viewer-modes), [Creating an operation](Toolpaths-2.5D#creating-operations), [Stock simulation](Simulate#stock-simulation), [Cut-time estimates](Toolpaths-2.5D#cut-time).

<a id="visibility-toggles"></a>

## What the eye toggles control

Four buttons at the top of the 3D view show or hide the stock, parts, grid, and WCS marker, and finer eyes live in the Display Mode flyout, the Browser, and the toolpath legend.

1. The four buttons at the top of the 3D view: Toggle stock, Toggle geometry (all parts at once), Toggle grid, and Toggle WCS (the work-origin axis marker). A lit button means the item is showing.
2. Right-clicking an empty spot in the 3D view offers the same switches as words - Hide stock, Hide parts, Hide toolpaths, Hide grid (or Show ..., when hidden).
3. The Display Mode flyout by the view cube holds the height planes, with a checkbox for each one, and the nest seed outline.
4. Each part and each layer in the Browser has its own eye, and each move type has its own eye in the toolpath legend.

All of these only change what you see. Hiding something never removes it from the project or from toolpath generation, posting, or simulation.

![The four show/hide buttons at the top of the 3D view with a tooltip showing](images/visibility-toggles/toolbar-toggles.webp)

See also: [Shading and display modes](Getting-around#display-modes), [Reading the toolpath view](Getting-around#toolpath-view), [The Browser](Getting-around#design-tree).

<a id="blank-or-crashed"></a>

## Recovering from a crash

A drawing error shows an error screen with the real error message; Reload opens the same saved project, and a failure in the 3D view alone leaves the rest of the app working.

If the whole window is replaced by a screen titled "LienCAM encountered an error", something stopped the app from drawing. The screen says "Something went wrong while rendering. Your saved project has not been touched -- reloading is usually all that is needed.", shows the error message itself in a red box, and offers two buttons. Reload reloads the page and opens the same saved project. Below it, "Reset Project Data & Reload (last resort)" clears everything the app has saved in this browser - the current project, your tool library, holder library, machine library, app settings and imported fonts - and reloads.

If only the 3D view shows "This view failed to render", the Browser, the Properties card and the other tabs keep working, and the error message is shown under the heading. Press "Retry this view", or click another tab (Setup, Sketch, Toolpath, Simulate) - changing tabs clears the error and draws the view again.

1. Whole window: press Reload.
2. Only the 3D view: press "Retry this view", or click another tab.
3. If Reload brings the same error back every time, "Reset Project Data & Reload (last resort)" clears the saved data and reloads.

> **Warning:** Reset Project Data & Reload cannot be undone: the project, tool library, holder library, machine library, app settings and imported fonts saved in this browser are cleared. A .camproject file saved to disk is not touched and can be opened again afterwards.

See also: [Where error details live](Getting-around#error-details), [Saving and opening projects](Getting-around#projects-save-open).

<a id="gpu-limits"></a>

## GPU capability fallbacks

The 3D stock simulation needs a GPU feature not every computer has; without it the app runs the 2.5D simulation and says so in the console.

Stock removal simulation has two engines. The 3D engine ("3D - smooth, true undercuts") shows true material removal, including undercuts, and needs WebGL2 with linear filtering of floating-point 3D textures. The 2.5D engine ("2.5D - fast (low-end GPUs)") follows only the top surface of the stock and runs on any GPU. The choice is in Settings, under Stock Simulation, "Simulation engine"; the default is "Auto (3D, falls back to 2.5D)".

When the 3D engine cannot run - on Auto, or with 3D picked on a computer that lacks the feature - the simulation runs on the 2.5D engine and the bottom console shows a warning: "Voxel simulation unavailable (GPU lacks WebGL2 + float-3D-texture linear filtering); using 2.5D heightmap." If the carved stock never shows undercuts, that line says why.

See also: [Stock simulation](Simulate#stock-simulation).

<a id="machine-alarms"></a>

## Machine alarms

What each controller alarm means and how to get going again. The Help button lights up when an alarm happens and opens its row here.

An alarm stops the machine and locks it until you clear it. The ALARM chip in the transport bar and the console say what happened, and a red dot lights on the Help button. In the Help menu, the first row opens this table at the alarm's own row.

Some alarms keep the machine position, so Unlock is enough. Others lose it: then press Home All before you run anything, and check the work offset. On GRBL, Unlock is $X and Home All is $H.

| Code | What happened | What to do |
| --- | --- | --- |
| <a id="machine-alarms-alarm-1"></a>ALARM:1 | A hard limit switch was hit. The machine position is probably lost. | Find what drove the axis into the switch (the program, the work offset or a jog). Press Home All, then check the work offset before you run again. |
| <a id="machine-alarms-alarm-2"></a>ALARM:2 | The move would go past the machine travel (soft limit). The position is still good. | Press Unlock. Check that the program fits the machine travel from this work offset (Simulate shows it), or move the work offset. |
| <a id="machine-alarms-alarm-3"></a>ALARM:3 | The controller was reset while the machine was moving. The position is probably lost. | Press Home All, then check the work offset. |
| <a id="machine-alarms-alarm-4"></a>ALARM:4 | Probing failed: the probe was not in the state the probe move expects at its start (for example, already touching). | Check that the probe is clear and its input reads open. Press Unlock, move clear, then probe again. |
| <a id="machine-alarms-alarm-5"></a>ALARM:5 | Probing failed: the probe never touched anything within the distance it was allowed to travel. | Press Unlock. Start closer, or allow a longer probe travel, and check that the probe is connected. |
| <a id="machine-alarms-alarm-6"></a>ALARM:6 | Homing failed: the controller was reset while homing was running. | Press Home All again. |
| <a id="machine-alarms-alarm-7"></a>ALARM:7 | Homing failed: the safety door was opened while homing was running. | Close the door, then press Home All. |
| <a id="machine-alarms-alarm-8"></a>ALARM:8 | Homing failed: the machine could not back off the limit switch. | Check the switch and the homing pull-off distance ($27), then press Home All. |
| <a id="machine-alarms-alarm-9"></a>ALARM:9 | Homing failed: no limit switch was found within the search distance. | Check the switch wiring and the homing travel, then press Home All. |
| <a id="machine-alarms-alarm-10"></a>ALARM:10 | Homing failed: the second limit switch of a dual-axis pair never triggered. | Check both switches of the pair, then press Home All. |
| <a id="machine-alarms-alarm-other"></a>No number | A controller without alarm numbers (the simulator, or the machine bridge) names the fault in the console instead. | Read the console line and make the machine safe. If it says the position is lost, press Home All; otherwise press Unlock. |

See also: [Connecting to the machine](Control#control-connect), [The Control tab](Control#control-tab-overview).
