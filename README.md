<p align="center">
  <img src="site/media/mark.svg" alt="LienCAM logo" height="72">
  <img src="site/media/wordmark.svg" alt="LienCAM" height="72">
</p>

<p align="center">
  <a href="https://github.com/eclsnowman/LienCAM/releases"><img src="https://img.shields.io/github/v/release/eclsnowman/LienCAM?include_prereleases&label=release" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-Apache--2.0-blue" alt="Licence: Apache-2.0"></a>
  <a href="https://github.com/eclsnowman/LienCAM/actions"><img src="https://img.shields.io/github/actions/workflow/status/eclsnowman/LienCAM/ci.yml?label=CI" alt="CI status"></a>
  <img src="https://img.shields.io/badge/status-beta-yellow" alt="Status: beta">
</p>

<p align="center">
  <img src="docs/media/hero.webp" alt="LienCAM taking a part from a sketch to toolpaths to a simulated cut">
</p>

LienCAM takes a part from a sketch to a running CNC machine in one program: draw it, model it, make the toolpaths, watch the simulated cut, post the G-code and run the machine. It runs on your own computer with no account and no cloud, and it is free and open source. It is a beta: it works, and it still has rough edges. Some features inside it are still labelled ALPHA (works, expect gaps); the tables below say which.

## Try it

- [Download](https://eclsnowman.github.io/LienCAM/download.html)
- [Try it in your browser](https://eclsnowman.github.io/LienCAM/app/)
- [Read the docs](https://github.com/eclsnowman/LienCAM/wiki)

## What's new in the beta

- **Drive the machine with a gamepad.** Jog with the sticks of an Xbox-style controller: X and Y together on the diagonal, the machine follows the angle you hold, and how far you push sets the speed on a curve, so half a stick is a quarter of the speed and you can creep up on a part. A deadman button stops motion the moment you let go, and spare buttons can run Home, Safe Z, Unlock, Goto XY0 or any macro.
- **Tool changes that can't cut at the wrong height.** On a machine with no tool setter, every tool change stops until you set the new tool's Z zero, and the program will not resume on the old tool's zero.
- **Safer stops.** Held jogs also stop before a soft limit, and you can back off one without re-homing.
- **Cleaner, faster toolpaths.** 2D and 3D operations share one safe-link system with fewer retracts. 3D planning is much faster, and stock simulation updates only what changed, so scrubbing stays smooth.
- **A rebuilt interface and Control screen.** One new layout for Design, Setup, Toolpath, Simulate, Post and Machine, with big boxed readouts, a clear probe and limit status, and macros you can reach from the screen at the machine.
- **Still one program, still yours.** Sketch, model, toolpaths, simulated cut, G-code and machine control in one app on your own computer. No account, no cloud, free and open source.

<p align="center">
  <img src="docs/media/beta-control-gamepad-1680x979.png" alt="The gamepad setup panel over the Control screen" width="49%">
  <img src="docs/media/beta-simulate-knob-1680x979.png" alt="Simulate halfway through a 3D finish on the Knob example" width="49%">
</p>
<p align="center">
  <img src="docs/media/beta-toolchange-z-1680x979.png" alt="The Control screen on a multi-setup project, with the whole toolpath loaded and the machine asking for the first tool's Z zero before it starts" width="49%">
  <img src="docs/media/beta-chamfer-auto-1680x979.png" alt="Chamfer's Auto tip offset kept shallow beside a floor, with a warning icon" width="49%">
</p>

Full list in the [beta release notes](https://github.com/eclsnowman/LienCAM/releases/tag/v0.38.0-beta.1).

### CAM improvements

- **Fewer lifts.** Waterline finish on the Knob example now makes 1 lift where it made 21. A NEMA17 motor-plate pocket drops from 15 lifts to 5 and from 613.9 s to 574.3 s. Links stay low or ride surface that is already cut, and never cross standing stock or clamps.
- **Pocket and Face cut the hand you pick.** Pocket now cuts the Climb or Conventional you choose: contact with the right hand went from 0.04% to 99.97%. Face Offset, One way and Spiral went from 0% to 100%.
- **Chamfers that don't gouge.** A chamfer on a modelled part now cuts its whole loop (it cut 0 mm before). A wide V-bit beside a tall boss no longer drives its cone 2.9 mm into the wall, and a chamfer next to a boss keeps off it (1.50 mm in became 1.03 mm clear).
- **Chamfer finds its own tip offset.** Auto sets how far the tip sits from the edge: 0.9 mm for a 6 mm 90° bit on an open edge, and shallower near floors and walls so the cone stays clear. Type a number to override it; a warning icon marks a typed value that would cut into something.
- **Faster 3D, same moves.** Waterline slicing, stock replay and link proving are much faster with identical output, and 3D Adaptive plans in less memory so big jobs fit an 8 GB PC.
- **Smoother Adaptive.** Tangent lead-in and lead-out, round fillets posted as real G2/G3 arcs, entry through a hole you already cleared instead of a plunge, and a second Adaptive skips what an earlier one already cleared.
- **Simulation you can trust.** Stock playback re-draws only what changed, scrubbing stays in sync with the tool and path, and final deviation measures true distance from the part.

## What it does

| Capability | Status |
|---|---|
| Sketch (constraints, dimensions, text, SVG/DXF import) | SUPPORTED |
| Model: extrude, revolve, sweep, loft, fillet, chamfer, shell, draft, hole, booleans; STEP/IGES/STL import; STEP/STL export | SUPPORTED |
| Form (SubD organic modelling) | ALPHA |
| Relief from an image (raise / emboss / engrave) | ALPHA |
| Mesh lab (STL/OBJ/3MF edit, mesh booleans) | EXPERIMENTAL |
| 2.5D ops: face, contour, pocket, adaptive, drill, bore, thread mill, engrave, V-carve, chamfer | SUPPORTED |
| 3D ops: adaptive rough, parallel, waterline, scallop, steep/shallow, pencil | ALPHA |
| Nesting | EXPERIMENTAL |
| Simulate (stock removal) | SUPPORTED |
| Post: UCCNC, GRBL, grblHAL, LinuxCNC and Generic dialects | SUPPORTED |
| Control on the built-in simulator | SUPPORTED |
| Control on AXBB-E / UC100 (Windows bridge; needs the controller's own software installed for its DLL) | ALPHA - one machine proven |
| Control on AXBB-E from Linux (native bridge) | ALPHA - one machine proven |
| Control on LinuxCNC (gateway) | EXPERIMENTAL - simulator only |
| Control on GRBL / grblHAL (Web Serial) | EXPERIMENTAL - not hardware-verified |
| Probing routines, tool setter, guided M6, Z surface map, rotated work offsets, pause-move-resume | ALPHA |
| Phone pendant | ALPHA - tested on one machine |

See [Features](https://eclsnowman.github.io/LienCAM/features.html) for the full list and [ROADMAP.md](ROADMAP.md) for planned work.

### Also in the beta

| Capability | Status |
|---|---|
| Gamepad jogging (Xbox-style controller): diagonal, angle-following, throw sets speed, deadman, bindable buttons | ALPHA - tested on one machine |
| Technical drawings: dimensions, balloons, detail views, Letter/A4 sheets, PDF and DXF export | ALPHA |
| Vise and clamp placement, shop library | ALPHA |

## Open by design

**Open by design.** Everything you make in LienCAM is yours, and it leaves with you. Models export as STEP and STL, sketches as DXF and SVG, programs as plain G-code, and your tools, machines, post-processors, macros, settings and projects as documented JSON. Inside, LienCAM uses whatever formats work best for it - but the way out is always an open, standard format that other software can read. No account, no cloud, no lock-in.

## Machines and controllers

| Machine or controller | Status |
|---|---|
| UCCNC with a UC100 or AXBB-E controller (Windows) | ALPHA - proven on one machine |
| AXBB-E controller from Linux (LienCAM's own native bridge, no Wine) | ALPHA - proven on one machine |
| GRBL over Web Serial | EXPERIMENTAL - not hardware-verified |
| grblHAL over Web Serial | EXPERIMENTAL - not hardware-verified |
| LinuxCNC (gateway) | EXPERIMENTAL - simulator only |
| Built-in simulator | SUPPORTED |

> **What has been tested on real hardware.** I've tested LienCAM on my own router, which runs UCCNC with an
> AXBB-E controller. I don't own a GRBL, grblHAL or LinuxCNC machine, so those routes have only been tested
> against simulators (grbl-sim and the LinuxCNC simulator), not on real hardware yet. If you run one of those
> machines, your test reports are exactly what we need - and once people have confirmed them on real machines,
> this note comes off.

## Quick start

On first launch, **Home** appears. Under **Samples**, turn on **Show examples** if needed and choose **Full Suite**, the first example. If you have already closed Home, click **Home** in the header to reopen it.

Check the stock, tools and machine in Setup, open **Toolpath** and use **Generate all**, then **Play** to preview the toolpaths and **Post** to export G-code. Follow [First part in 15 minutes](https://github.com/eclsnowman/LienCAM/wiki/First-part-in-15-minutes) for a walkthrough, or [Set up your machine](https://github.com/eclsnowman/LienCAM/wiki/Set-Up-Your-Machine) to connect a controller.

## Why I built this

I'm a hobbyist. I've been designing and building 3D printers and CNC machines since 2013 - never for money,
just because I love building things and sharing them with other people.

LienCAM started the same way. I wanted software for my machine that I actually own, from the sketch to the
G-code to running the job - where no company can later decide that features I rely on, like rapid moves or a
multi-tool job posted as one program, aren't mine to use anymore. I've been working on it since the end of
April 2026 - well over 1,000 hours of my own time - and I held the first release back
until I could run real jobs with it on my own machine, because I wanted it to be genuinely useful to you from
day one.

I'm sharing it under the Apache-2.0 licence, so anyone can use it, change it, fork it and make it fit their
own machine - the same way I've always shared my printer and CNC designs, native source files included.

It was built with a lot of help from AI coding assistants. I set the direction, made the design decisions,
judged the results and tested it on real hardware; the AI wrote much of the code.

This is a passion project. I have a day job and a family, so I can't be a full-time developer on it. If it
turns out to be as useful to you as I hope, and you're able to help, I'd love to build it with you.

[More about LienCAM and why](https://eclsnowman.github.io/LienCAM/about.html)

## Built with help

Much of LienCAM's code was written with AI coding assistants. A person set the direction, made the design decisions, judged the results and tested it on a real machine. The assistants are credited in [CREDITS.md](CREDITS.md) alongside everything else it stands on.

## Credits

LienCAM stands on the shoulders of a great many open-source projects, and it exists because their authors chose to share their work. The ones it leans on most are Open CASCADE Technology, occt-wasm, brepjs, PlaneGCS, Manifold, Clipper2, FreeCAD's Adaptive2d and three.js. Every project, font and paper, with its licence and a thank-you, is in [CREDITS.md](CREDITS.md).

## Contributing

Bug reports, ideas and test reports from real machines are all welcome: see [CONTRIBUTING.md](CONTRIBUTING.md), and join the conversation in [Discussions](https://github.com/eclsnowman/LienCAM/discussions). Contributions are accepted under the Developer Certificate of Origin: sign off each commit with `git commit -s` (a `Signed-off-by:` line). Developer setup is in [Build from source](https://github.com/eclsnowman/LienCAM/wiki/Build-from-source) and in CONTRIBUTING.md.

## Licence

LienCAM is free software under the Apache License 2.0 ([LICENSE](LICENSE)); third-party components and their licences are listed in [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md). There is no warranty; keep a hand near the E-STOP.
