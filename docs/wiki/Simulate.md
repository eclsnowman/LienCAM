<!-- Generated from the in-app Help by tools/release/help-to-wiki.mjs. Do not edit by hand. -->

# Simulate

- [Playing back a toolpath](#simulation-playback)
- [Stock simulation](#stock-simulation)
- [3D and 2.5D simulation engines](#sim-engines)
- [What simulation shows and skips](#sim-accuracy)

<a id="simulation-playback"></a>

## Playing back a toolpath

The Play action in Toolpath plays the computed toolpath against a clock, with transport buttons, a draggable timeline, speed presets, and live position and move readouts.

What plays depends on the selection: with an operation selected in the Browser, playback covers just that operation, and every enabled operation before it is already carved into the starting stock, so you see the material state it actually begins from. With no operation selected, all enabled operations in the active setup play in order, with rapid links between them and the 3D tool (and its holder) swapping at each tool change. Suppressed operations are skipped. If nothing is generated yet, the panel says so and names the operation to compute.

1. Use the transport buttons: rewind to start, play/pause, and skip to end. The times on either side of the timeline show the current and total clock as minutes:seconds.
2. Drag the timeline to scrub to any point. While dragging, the carved stock shows a nearby snapshot for speed and settles to the exact frame when you release; a very large jump shows a "Simulating" progress bar while it catches up.
3. Click the Speed chip to open the preset flyout: 0.1x, 0.5x, 1x, 5x, 10x, 50x, and 100x.

> **Tip:** Playback at 1x is feed-true: each move is timed from its programmed feed rate, and rapids run at the machine rapid rate, so the clock approximates real cutting time. The readouts on the right show the tool position as WCS X, Y, Z in your display units, plus the current move role and its feed rate (for example CUT @ 1200 mm/min).

With one operation selected, a feed estimate sits above the timeline: the Operation, its Commanded feed, the Estimated real feed (min / typical) the machine can reach through corners and short moves, the Theoretical cycle time and the Estimated cycle time, and the Chipload (commanded / estimated). The estimate uses the axis acceleration from the machine definition; when none is set, it reads "Acceleration not set in the machine definition" and shows only the commanded numbers.

![The Play action in Toolpath partway through playing a setup, with the speed flyout open](images/simulation-playback/playback-bar.webp)

See also: [Stock simulation](Simulate#stock-simulation), [Cut-time estimates](Toolpaths-2.5D#cut-time), [Operation folders and suppression](Toolpaths-2.5D#operation-folders).

<a id="stock-simulation"></a>

## Stock simulation

The Play action in Toolpath plays generated toolpaths and, with Simulate Stock Removal on, carves them out of the setup's stock.

1. Generate the operations you want to inspect, then open the Play action in Toolpath.
2. Tick Simulate Stock Removal and use the playback controls to step through the toolpath. The dropdown beside it sets the cell size of the simulated stock: 1.000 mm (fast), 0.500 mm (normal), 0.250 mm (fine), or 0.100 mm (very fine).
3. Stock is carved only for operations that have a generated toolpath in a setup with stock. The simulation engine is chosen in Settings.

For planar stepdown operations, the path overlay shows the complete current Z layer instead of letting uncut stock hide its far side. As playback begins the next descent, the previous layer disappears and the complete upcoming layer takes its place. Operations without stable Z layers keep their normal full-path view, and Hide Toolpath applies to either presentation.

![Carved stock at the end of a setup's simulation, with the playback bar](images/stock-simulation/carved-stock.webp)

The simulated stock is shaded so it reads like machined metal: floors the cutter has cut are brighter and glossier, cut walls are a little cooler in tone, and stock you have not cut yet (the top and the outer sides) stays matte. This is shading only; it works the same on both simulation engines, and it does not change what is cut, the stock colours or the colour modes.

![Full Suite played to the end in the Rendered look: bright glossy cut floors, cooler walls and matte uncut stock](images/stock-simulation/machined-stock.webp)

See also: [Operation generation failures](Toolpaths-2.5D#generation-failures).

<a id="sim-engines"></a>

## 3D and 2.5D simulation engines

Stock removal can run on a full 3D engine that carves a true volume or a lighter 2.5D engine that tracks only the top surface, and Auto picks per your graphics hardware.

The choice lives in Settings under the Stock Simulation section, as the "Simulation engine" dropdown: Auto (3D, falls back to 2.5D), 3D - smooth, true undercuts, and 2.5D - fast (low-end GPUs).

The 3D engine carves a true volume, so material can remain under overhangs and the carved shape stays honest in all three axes. It needs a GPU with WebGL2 and linear filtering of floating-point 3D textures. The 2.5D engine stores one height per point of the stock surface, so it only ever shows the top surface - it is much lighter and runs on almost any machine, but it cannot represent an undercut.

Auto uses the 3D engine whenever the GPU supports it. If the GPU cannot run it - even when 3D is forced - the simulation falls back to 2.5D and notes the fallback in the console rather than failing or degrading silently.

> **Tip:** The 3D engine keeps its cell lattice out of the shaded and translucent views so the simulated surface stays readable. To inspect the cell grid, open the Display Mode flyout on the viewport and choose Unshaded (wireframe).

![The same carved setup shown by the 3D engine and the 2.5D engine side by side, with the engine dropdown](images/sim-engines/engine-comparison.webp)

See also: [Stock simulation](Simulate#stock-simulation), [GPU capability fallbacks](Getting-around#gpu-limits).

<a id="sim-accuracy"></a>

## What simulation shows and skips

The simulated cut uses each tool's real cutting shape and only carves moves that actually cut; the 2.5D engine cannot show undercuts or threads, and a very fine resolution may be coarsened to fit.

Every tool type carves with its real bottom profile - flat, ball, bull nose, V, taper, and the rest - derived from the same tool geometry that drives the tool diagram and the 3D tool marker. Only moves that engage material remove stock: rapids and repositioning moves over already-cleared areas carve nothing, while lead moves and finishing passes do carve, so a thin wall-finish skim shows up in the result.

Undercut-style tools (lollipop, dovetail, and slot/disc cutters) carve only the space the tool body takes up: the full head, and above it only the neck. The 3D engine shows the undercut this leaves under the overhang. A thread mill carves its thread form, so the 3D engine shows the thread groove in the hole wall. The 2.5D engine keeps one height per point, so it cannot show an undercut or a thread.

The resolution dropdown sets the cell size of the simulated stock. A very fine resolution on a large stock can exceed the 3D engine's memory budget; when that happens the simulation coarsens the cell size to fit and logs the effective size in the console instead of failing.

When the setup has workholding (a vise, jaws or clamps marked as workholding), the simulation checks every move against it. Imported vise and clamp components use their actual shapes once loaded, so an open gap between vise ledges is not treated as solid workholding. While a shape is loading, or if it cannot be read, the check uses its bounding box. Each contact writes one line in the console naming the operation and move, the part of the tool that touches (cutter, neck, shank or holder) and where - for example "Pocket 2, moves 40-52: holder contacts workholding at X 12.00 Y 3.50 Z 20.00." Playback carries on.

To judge the result against the part, use the display buttons that appear with stock removal enabled: Cut Stock shows only the carved stock, Compare overlays translucent stock on the target part with a Stock opacity slider, and Target hides the carved stock to show the part alone. Hide Toolpath clears the path lines out of the way while comparing; it only affects the Simulate view.

<a id="sim-accuracy-deviation-skipped-cutter"></a>

### Operations the deviation check cannot measure

Final Part Deviation checks flat, ball, bull nose, face, drill, V-bit, chamfer, countersink and tapered cutters, each cut as its own shape, so a V-carve or a chamfer shows in the check instead of reading as uncut stock. It shows a warning icon when an operation's cutter has no removal shape in the check (for example a dovetail mill, lollipop cutter, saw, thread mill or tap). Hover the icon: "Not checked: \<operation\>. Its cutter has no removal shape here, so its cuts are missing from this check." Those cuts are missing from the stock the check compares, so treat leftover stock beside them with care.

A bull-nose cutter is measured as a bull nose - a flat centre with its corner radius - not as a ball of the full diameter, so it no longer shows false leftover stock beside its pass.

![The Deviation section of the Simulation card with the warning icon hovered: Not checked, its cutter has no removal shape here](images/sim-accuracy/skipped-cutter.webp)

See also: [Stock simulation](Simulate#stock-simulation), [3D and 2.5D simulation engines](Simulate#sim-engines), [GPU capability fallbacks](Getting-around#gpu-limits).
