<!-- Generated from the in-app Help by tools/release/help-to-wiki.mjs. Do not edit by hand. -->

# Setup Stock and Workholding

- [Setup and WCS](#setup-wcs)
- [Fixture stack and CAM grid](#fixture-stack-cam-grid)
- [Placing the work origin](#wcs-origin-placement)
- [Work offsets G54-G59](#work-offsets)
- [Auto and fixed stocks](#stocks-auto-fixed)
- [Which stock owns a part](#stock-membership)
- [Workholding: vises and clamps](#workholding)
- [Heights explained](#height-references)
- [Generated-plane truth](#height-truthfulness)
- [Seeing height planes](#height-planes-viewport)

<a id="setup-wcs"></a>

## Setup and WCS

A Setup names the stock you machine, its work offset and work origin, the fixture stack under it, and the default heights its operations start from.

1. In Setup, click New setup in the ribbon. The Work origin card opens in Properties. To change a setup, select it in the Project tree and click Edit work origin.
2. Under Stock, choose an existing stock, Fixed, From part or Auto. From part sizes a new auto stock around the part you pick. Fixed takes a width, length and height; Auto grows around the parts added to it.
3. Under Position, choose the work offset (G54-G59) and the origin method. Pick a stock corner, snap to a vertex, type coordinates, use the gizmo or pick a circular center. The origin readout shows the zero point.
4. Set Orientation, Workholding and Default operation heights as needed, then click OK. Select the setup and click Stock to edit its margins or size later.

![The New UI Work origin card in Properties with stock source choices](images/setup-wcs/setup-modal.webp)

When you save a change to the work offset or the work origin of a setup that already has computed operations, those operations are marked Outdated and the console says how many must be regenerated. Changing the Default Operation Heights sends the operations that follow them back to be generated again.

<a id="setup-wcs-machining-direction"></a>

### Machining direction: try the saved example

Open Home \> Examples \> Setup Direction Side Hole And Tilted Face. This 40 x 30 x 20 mm part has a 6 mm side hole, 12 mm deep, and an 8 mm chamfer forming a 45 deg face. It opens with two computed preview operations. No workholding is supplied: this is a direction demonstration, not a machine-ready job.

1. In Setup select Side hole - setup Z along X, then Edit work origin. Position shows G54 at world (120, 55, 25) mm. Orientation shows Turn about Y = 90 deg. The resulting WCS basis is X = (0, 0, -1), Y = (0, 1, 0), Z = (1, 0, 0). Close with OK, then view Drill side hole in Toolpath: the drill points along world X into the side hole.
2. Return to Edit work origin. Change Turn about Y to 0 deg, click OK and regenerate Drill side hole in Toolpath. The vertical direction cannot drill this side hole, so the operation reports why it cannot generate. Restore Y = 90 deg, click OK and regenerate to recover the preview. The part Placement stays at (80, 40, 15) mm with zero rotation throughout.
3. Select Tilted face - setup Z at 45 degrees and Edit work origin. G54 is at world (100, 66, 31) mm and Turn about X = -45 deg. Its WCS basis is X = (1, 0, 0), Y = (0, 0.707107, -0.707107), Z = (0, 0.707107, 0.707107). In Toolpath, Mill tilted flat face follows that direction. Editing the direction changes this setup basis; generating the path preserves the saved basis and part Placement.
4. For a Z-only turn, temporarily set the side setup to X = 0, Y = 0, Z = 30 deg. Setup Z stays (0, 0, 1): X/Y turn in their plane, but the spindle direction stays vertical and the side hole still cannot generate. This existing yaw case is a turned WCS for posting; it does not tilt the tool or make this side hole machinable. Restore X = 0, Y = 90, Z = 0 and regenerate, or reopen the example to reset it.

| View or action | What this example means |
| --- | --- |
| Setup and Toolpath | The part stays at its authored Placement. Planning reads a temporary setup-frame view and maps the resulting moves back into the scene. The WCS origin is work zero and its X/Y/Z vectors are the machining basis; G54 is the offset label, not an indexing command. |
| Simulate | Toolpath preview shows the tilted moves. Stock simulation cannot follow a tilted setup Z yet and says so. It does not prove stock removal, machine travel, fixture clearance or tool-holder clearance for these setups. |
| Export G-code and Send to Control | Both tilted setups are refused with WCS\_ROTATED and produce no G-code. The Control machine view follows its loaded program and machine coordinates; this setup preview does not turn the machine, load a program or relocate stock in Control. |
| Supported planning | Face, Contour, Pocket, Drill and Bore can follow setup Z. Other operation families refuse tilted setup Z. Tilted stock uses an enclosing box, which may add air cutting; tilted arcs are preview chords of 0.1 mm. |

<a id="setup-wcs-physical-setup"></a>

### From a preview to a physical setup

A fixed vertical spindle cannot approach the unchanged part from world X just because a preview can. Actual cutting needs a separate physical setup: locate and secure the stock so the intended face or hole axis meets the spindle, using suitable jaws, an angle fixture or supported indexing hardware. Re-establish the work origin and tool offsets for that physical location. Check the stock, fixtures, holder, travel and approach clearances, and validate a program supported by that machine and post. No particular fixture, rotary capability or machine offsets are established by this example.

Flip side creates a related second-side setup; arbitrary machining direction supplies a setup frame at another angle. Neither this preview nor approval of its picture physically indexes or automatically re-places the stock. Tilted posting and stock simulation remain unavailable, so these paths cannot be sent for execution. The saved example does not authorize machine motion.

<a id="setup-wcs-second-side"></a>

### Second side

To machine the other side, select the first setup and click Flip side in the Setup ribbon. In the Work origin card, choose Turned about X or Y, check the stock and origin, then click OK.

See also: [Operation generation failures](Toolpaths-2.5D#generation-failures), [Model-to-CAM flow](Model#model-to-cam), [Placing the work origin](Setup-Stock-and-Workholding#wcs-origin-placement), [Work offsets G54-G59](Setup-Stock-and-Workholding#work-offsets).

<a id="fixture-stack-cam-grid"></a>

## Fixture stack and CAM grid

The Fixture Stack and CAM Grid section models what sits under your stock and picks the surface the reference grid draws at - for planning only, never for the WCS origin or a toolpath's Z.

The Fixture Stack and CAM Grid section of the Setup modal models what physically sits under your stock - one or more named layers stacked on the machine table - and picks which surface in that stack the viewport's reference grid is drawn at. It helps you see where your spoilboard, vise, or jaws actually sit relative to your stock before you cut.

1. Add a layer with "Add fixture layer". Each layer gets a name, a type - Spoilboard, Vise, Fixed jaw, Soft jaw, or Custom riser - and a height in your display units. A new layer starts as a Spoilboard with height 0.
2. Layers are ordered from the machine table upward: the first layer in the list sits directly on the table, and each later layer stacks on top of the one before it. Up and Down on a layer move it in that order, Show toggles its visibility (a hidden layer still counts toward the stack height), and Remove deletes it.
3. Pick where the reference grid itself is drawn from the "Grid support plane" dropdown: Machine table, Spoilboard top, Vise bed, Fixed-jaw shelf, or Soft-jaw step (each reads the top of the matching layer type in your stack), Stock bottom (the bottom face of the setup's bound stock), or Custom plane (a Z you type directly). "Signed plane offset" then nudges the drawn grid up or down from whichever plane you picked.
4. The readout beneath the controls shows the selected reference plane and Z, and its offset from this setup's work offset (for example "Grid: Spoilboard top at Z 19.000 mm \| G54 Z+4.000"). If the chosen plane has no matching layer, or Stock bottom has no bound stock, the readout says "Grid: machine table (plane unavailable)." You can still Create Setup or Save Setup. Your selected reference is saved, so adding its matching layer later resolves it; the planning grid never blocks a setup.

![A fixture stack with a single spoilboard layer and the CAM grid drawn at its top surface](images/fixture-stack-cam-grid/spoilboard-stack.webp)

The fixture stack and grid support plane never move anything. They do not set the WCS origin, and they do not change where any operation cuts. A setup's real Z zero comes only from how you placed the work origin (see "Placing the work origin") and each operation's own height planes (see "Heights explained"). Choosing "Spoilboard top" as the grid support plane draws a reference grid at your spoilboard's top surface so you can eyeball the relationship - it does not move your program's Z0 there.

![A fixture stack with a vise layer and the CAM grid drawn at the vise bed](images/fixture-stack-cam-grid/vise-stack.webp)

> **Warning:** Planning/reference only. Visibility and support-plane display do not change toolpaths or provide collision avoidance.

No - the fixture stack does not accept an imported 3D model of your vise, clamps, or other fixture. A layer is a named type (Spoilboard, Vise, Fixed jaw, Soft jaw, Custom riser) with a height, not a shape, and the layers are never checked against your toolpaths. To bring in the real shape of a vise or clamp, import it as a part and turn on Workholding for it (see "Workholding: vises and clamps").

See also: [Setup and WCS](Setup-Stock-and-Workholding#setup-wcs), [Placing the work origin](Setup-Stock-and-Workholding#wcs-origin-placement), [Heights explained](Setup-Stock-and-Workholding#height-references), [Workholding: vises and clamps](Setup-Stock-and-Workholding#workholding).

<a id="wcs-origin-placement"></a>

## Placing the work origin

The Setup modal offers five ways to place the work origin: a stock corner, a snapped model vertex, typed coordinates, a draggable viewport gizmo, or the center of a circular feature.

The work origin is the zero point all of a setup's toolpaths are measured from. In the Setup modal, five tabs pick how it is placed: Stock Corner, Snap, Manual, Gizmo, and Circular Center. Whichever method you use, the Origin line at the bottom of the modal shows the current X, Y, and Z in your display units.

1. Stock Corner: choose the stock from the Stock dropdown, toggle Top (Z+) or Bottom (Z0), then click one of the nine points on the 3x3 grid (corners, edge midpoints, or center). Or press "Pick stock and origin in viewport" and click the stock directly - the nearest top or bottom grid point highlights before you click, and Cancel (Esc) backs out.
2. Snap: press Pick Vertex, then click a vertex on the model in the viewport. The tab then names what you picked and the point it landed on; Re-pick Vertex picks again.
3. Manual: type the X, Y, and Z coordinates directly.
4. Gizmo: drag the gold sphere in the viewport to any position, then press Exit Gizmo.
5. Circular Center: choose the stock under "Stock containing this feature", press Pick Circle / Cylinder, then click a circular edge (its center becomes the origin) or a bore or boss wall and choose TOP or BOTTOM in the viewport. X0 Y0 lands on the center; for a bore or boss, Top and Bottom buttons switch which end is Z0.

> **Tip:** Corner, vertex and circular-center origins track their source: a stock-corner origin moves with its stock, and a snapped vertex or circular center follows the geometry it was picked on. Manual and gizmo origins stay where you put them.

![Picking a stock corner origin in the viewport with the nearest grid point highlighted](images/wcs-origin-placement/corner-pick.webp)

See also: [Setup and WCS](Setup-Stock-and-Workholding#setup-wcs), [Work offsets G54-G59](Setup-Stock-and-Workholding#work-offsets), [Auto and fixed stocks](Setup-Stock-and-Workholding#stocks-auto-fixed).

<a id="work-offsets"></a>

## Work offsets G54-G59

Each setup posts under one of six work offsets, G54 through G59, chosen in the Setup modal; setups on the same stock may share one.

1. In the Setup modal, choose the offset from the "Setup work offset" dropdown. The Browser shows each setup's offset on its row.
2. Any setup can use any of the six offsets, including one that setups on another stock already use (each load of the machine bed can be G54). When the offset you pick is also used elsewhere, the modal says where. That works when the setups post as separate files; a Combined program refuses it.

![The Setup work offset list with G54 marked in use by another stock](images/work-offsets/offset-dropdown.webp)

The post writes each setup under its offset. With "Separate files (one per setup)" in Post Process, each file is named with its offset (for example part-G54.nc, part-G55.nc). Separate files may share an offset, because each file runs on its own. A Combined program is one run, so an offset shared by two different stocks stops the export with a message naming the setups involved and suggesting separate files.

See also: [Setup and WCS](Setup-Stock-and-Workholding#setup-wcs), [Placing the work origin](Setup-Stock-and-Workholding#wcs-origin-placement), [Posting G-code](Post-Process#post-basics).

<a id="stocks-auto-fixed"></a>

## Auto and fixed stocks

A project can carry any number of named stocks: auto stocks that size themselves around their member parts, and fixed stocks you size and place yourself.

In Setup, select a setup in the Project tree and click Stock in the ribbon. Its Stock section opens in Properties. Auto sets margins around its parts; Fixed sets a block size. From part opens the New setup card with a source-part picker.

1. Auto: set Sides, Top and Bottom margins in the Stock section. The box follows its parts as they move or change. For a flat drawing, Thickness sets the stock thickness.
2. Fixed: set Width X, Depth Y and Height Z, then Place X, Y and Z. Click Move stock to drag it in the view. Parts assigned to the block move with it.
3. From part: pick the source part in the New setup card. This is auto stock around the part bounds, with margins; it does not copy the exact solid shape. Place the work origin and click OK.
4. Lock holds a fixed stock in place. Unlock it before changing its place or using Move stock. Remove stock is at the foot of the Stock section.

![The New UI setup Stock section with Auto, Fixed and From part choices](images/stocks-auto-fixed/stock-nodes.webp)

![A fixed stock with its move gizmo armed in the viewport, mid-drag](images/stocks-auto-fixed/stock-gizmo-drag.webp)

<a id="stocks-auto-fixed-stock-shape"></a>

### Stock shape: block, round bar, tube or model

In Setup, a stock has a Shape: Block, Round bar (Outside diameter), Tube (Outside diameter and Inside diameter) or Model stock. Round stock runs along Z. Model stock is captured from a closed model: choose Capture model stock and select the model ("The model has no readable closed volume" means it cannot be used); select the model again to refresh the blank. Roughing and heightmap simulation keep the upper envelope of round or model stock; voxel simulation keeps cavities.

See also: [Which stock owns a part](Setup-Stock-and-Workholding#stock-membership), [Setup and WCS](Setup-Stock-and-Workholding#setup-wcs), [Workholding: vises and clamps](Setup-Stock-and-Workholding#workholding).

<a id="stock-membership"></a>

## Which stock owns a part

A setup owns stock. A part instance in that setup shows which stock it uses and can move to another stock.

In the Setup Project tree, click a part under a setup to open its Properties card. Under Stock, the picker names the stock and setup it uses. A body marked as holding is a fixture, never a stock member.

Import part offers a stock choice when the project has more than one place for the part. Pick the stock by name or choose New stock. The part lands in that stock and its setup.

1. Choose a stock in the part card to move the part to that setup. Choose New stock to make a new auto stock and setup for it.
2. To take a part out of stock, select the setup and open Stock. Under Parts in stock, click the remove button beside the part.
3. To size stock from an imported or modeled part, choose From part in the setup Stock section, pick the part, set the work origin and click OK. The new auto stock follows the part bounds.

![The New UI part Properties card with its Stock picker](images/stock-membership/membership-dropdown.webp)

See also: [Auto and fixed stocks](Setup-Stock-and-Workholding#stocks-auto-fixed), [Setup and WCS](Setup-Stock-and-Workholding#setup-wcs), [Workholding: vises and clamps](Setup-Stock-and-Workholding#workholding).

<a id="workholding"></a>

## Workholding: vises and clamps

Import your vise, jaws or clamps as a part and turn on Workholding: the body is drawn as a fixture, is never stock or a cut, toolpaths keep clear of it, and Seat in vise places parts against it.

<a id="workholding-starter-vises"></a>

### Starter vises

In Setup, open the Workholding menu and choose Starter vises. Pick a picture to place the vise exactly as importing its workholding file: one undo step, ready to move or close on a part. Options: Low-profile vise 200 mm, Mini vise 200 mm, Modular vise 128 mm, Modular vise 134 mm, Single-station inch mounting (0-250 mm opening), Single-station metric mounting (0-250 mm opening), and Screw vise 163 mm. The generic STEP sources remain available in examples/workholding in the source download. These models describe workholding geometry and jaw travel; they do not operate a machine.

1. Import the vise or clamp model like any part, then select it and tick Workholding in the Properties card.
2. The body moves into a Workholding group in the Geometry section, is drawn in its own fixture color, and loses its stock dropdown: a workholding body is never stock and never a cut source.
3. Untick Workholding to make it an ordinary part again.

Toolpaths are kept clear of workholding bodies: the cutter, neck, shank and holder stay the Shank clearance away from them, and where that stops a cut short the operation says so (see "Tool reach: Stopped short"). Simulate also names, in the console, any move where the tool assembly would touch workholding.

<a id="workholding-seat-in-vise"></a>

### Seat in vise

1. With a workholding body selected, press Seat in vise beside its Workholding checkbox. A Seat in vise strip opens at the bottom of the viewport.
2. Choose the part or fixed stock in "Part or stock", then click a face on the workholding body (a jaw face or the floor) and the face it should touch. If the vise moves, it slides at once. If the part moves, the strip first says which operations will go outdated and waits for Apply. "Move \<name\> instead" swaps which body moves.
3. Pick a second pair of faces the same way; the first contact holds and the body only slides along it. Undo backs out either seat, one step at a time.
4. The strip says which body moves. A locked body never moves; when both are locked the strip offers to unlock one. An auto stock sizes itself to its parts, so the strip offers "Make a fixed stock this size" instead.

![An imported vise marked as Workholding: its Workholding group in the Browser and the Workholding checkbox with Seat in vise in Properties](images/workholding/workholding-props.webp)

See also: [Fixture stack and CAM grid](Setup-Stock-and-Workholding#fixture-stack-cam-grid), [Auto and fixed stocks](Setup-Stock-and-Workholding#stocks-auto-fixed), [Tool reach: Stopped short](Toolpaths-2.5D#rub-warnings).

<a id="height-references"></a>

## Heights explained

Every operation uses five height planes - clearance, retract, feed, top, and bottom - each measured from a reference you choose, and the Heights tab shows the WCS Z each one lands on.

The five values are reference planes in WCS Z, not every height the tool visits. Clearance is used for the first approach and final exit. Retract is the normal hop between features. Stock-proven local links can stay lower; a crossing over modeled workholding can rise above Retract and even Clearance. Feed is an entry reference, often replaced by a stock-aware start. Top is the requested machining start, not necessarily the material actually left; Bottom is the requested machining end. Setup Default Operation Heights provide the starting references for new operations.

1. Open the Heights tab of the operation editor. It lists Clearance Height, Retract Height, Feed Height, Top Height and Bottom Height, each with how it is figured (for example "Retract + 10.000 mm"), the WCS Z it lands on, and whether it is Smart (the app works it out) or a User Override.
2. Press the arrow on a row to change it: pick what it is measured from - for example Retract, Stock top, Model top, Stock bottom, Model bottom, Geometry plane, Picked surface or WCS Z (absolute), depending on the row - then + or - and the offset.
3. Top Height and Bottom Height start on the operation's own Smart policy. On 2D Pocket and 2D Adaptive Clearing, opening those rows also shows an End condition: Depth from stock top, To geometry datum, To stock bottom, Through stock, Stop above stock bottom, To selected surface, or Custom reference + offset.
4. The diagram below the rows shows five reference planes and a separate illustrative local route over remaining material. Expand "How these heights are used" for a short explanation, or press ? for this Help topic.

In the Properties card, an operation's Heights group shows each plane's WCS value and marks it Smart or overridden; the Clearance, Retract and Feed values can be typed over there. When an operation's safety heights no longer follow the setup, a "Reset safety to setup" button puts them back.

> **Tip:** Referenced heights follow their source: a Bottom Height measured from Stock bottom stays correct if you change the stock thickness, where a typed WCS Z (absolute) would not.

![The Heights tab of the operation editor: the collapsed explanation, five reference rows with WCS values, and the reference-plane and illustrative-route diagrams](images/height-references/heights-tab.webp)

Minimize Z travel is checked by default, including operations saved before this switch existed. Checked keeps the current stock-proven stay-downs and low local links. Uncheck it to bring non-cutting XY links back to the resolved Retract plane. Unchecked uses Clearance for first approach and final exit, Retract for feature hops, and Feed for the rapid-to-feed transition. Higher workholding crossings remain higher and cutting geometry is preserved. The same switch is in Properties. Native G98 starts/returns at Retract with R at Feed; G99 uses R at Feed, with explicit Retract hops when needed. Checked/default keeps stock-aware entries.

Most 2D entries start about 1 mm above the material proven under the entry footprint. A lower Feed can shorten that gap only while it remains above the material; raising Feed does not generally add air. Remaining-stock proof can cover a whole footprint, not just the plunge point. Ordinary hops use Retract, while proven cleared-floor links may remain lower and modeled clamp crossings lift higher. Clearance is not a ceiling on clamp avoidance.

Pocket uses Linking \> Helix start above material (normally 1 mm) for its entry gap, rather than Feed. Engraving uses Feed directly. Patterns follow the child operation, and V-carve flat clearing follows Pocket.

Drilling has controller-specific return planes. In native G98, the initial/return plane normally follows the Retract hop plane; the shared cycle R-plane is stock-aware, usually material + 1 mm. In native G99, the cycle R-plane and return use Feed directly, even when it differs from Retract. Expanded or streamed drilling uses the authored Retract for between-hole links. First approach and final exit still use Clearance; peck re-approaches and chip-break retracts have their own rules.

3D roughing can enter closer on later entries (about 0.05 mm above proven material); finishing can keep proven local links low. Particular 3D routes bound entries with Feed and traverses with Clearance. These family rules and workholding checks determine actual travel, so the five reference planes alone do not describe every generated move.

See also: [Setup and WCS](Setup-Stock-and-Workholding#setup-wcs), [Generated-plane truth](Setup-Stock-and-Workholding#height-truthfulness), [Seeing height planes](Setup-Stock-and-Workholding#height-planes-viewport).

<a id="height-truthfulness"></a>

## Generated-plane truth

A generated toolpath remembers the height planes it was cut with, and the app never shows a saved path whose inputs no longer match.

When an operation generates, it records what you asked for and the WCS Z and machine Z each plane resolved to. The Properties card Heights group shows resolved WCS reference values, not the Z of every generated entry or link. Actual travel also depends on remaining stock, the operation family and modeled workholding.

If anything the toolpath depends on changes afterward - heights, tool, geometry, stock, WCS origin or work offset, or machine - the operation is marked Outdated (amber clock icon on its row) and its saved moves are discarded rather than drawn. The same check runs when a project file is opened, so a stale saved path can never pass as current. Regenerate the operation to cut it again with the current inputs.

![The Heights group in the operation Properties card with each plane's WCS value](images/height-truthfulness/resolved-heights.webp)

See also: [Heights explained](Setup-Stock-and-Workholding#height-references), [Operation generation failures](Toolpaths-2.5D#generation-failures).

<a id="height-planes-viewport"></a>

## Seeing height planes

The viewport can draw the five height planes of the selected operation as colored planes, with a master toggle and a per-plane checklist.

1. Select a generated operation in the Browser. The colored sheets show its resolved reference planes, not every actual entry, local link or clamp-crossing height.
2. Press the Display mode button (the cube with a gear beside the view cube) to open the Display Mode flyout.
3. Check "Height planes" to turn the plane display on. Each plane is drawn as a faint tinted sheet with a dashed outline and center cross in its color.
4. Use the per-plane checkboxes - Clearance, Retract, Feed Height, Top of Stock, Bottom of Cut, each with its color dot - to show only the planes you care about.

> **Tip:** Showing just Top of Stock and Bottom of Cut is a quick way to see where an operation starts and ends.

![Height planes drawn in the viewport with the Display Mode flyout open](images/height-planes-viewport/planes-viewport.webp)

See also: [Heights explained](Setup-Stock-and-Workholding#height-references), [Generated-plane truth](Setup-Stock-and-Workholding#height-truthfulness).
