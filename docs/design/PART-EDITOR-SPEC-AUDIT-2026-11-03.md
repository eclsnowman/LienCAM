# Part editor against spec v1.1: capture audit, 2026-11-03

**What:** the part editor on `ui/m2-team` (dev server, Full Suite > Setup > *Modeled Part Test1* > Edit part),
dark theme, at 1920x1080 and 3840x2160. Covered: Model ribbon and rest state, Fillet and Extrude cards, Hole,
view context menu, the Construct caption menu, New sketch plane pick, Sketch mode (rest, Line armed, Dimension
armed, Rectangle family menu, context menu), and the Form ribbon. The Form card and the Discard/Done pair are
listed for their owners only.

**Captures:** `<name>-1920.png` and `<name>-3840.png` in [`src/tests/evidence/part-editor-audit/`](../../src/tests/evidence/part-editor-audit/) (3840 copies are
256-colour to keep the folder small). "Spec" is the section of `docs/design/LIENCAM-DESIGN-SPEC.md` v1.1.

## A. Part editor only (part editor lane fixes these, small PRs with captures, held for the Architect)

| # | What breaks | Spec | Capture |
|---|---|---|---|
| A1 | **Stale status pill.** After Fillet is cancelled with Esc, the bottom-right pill keeps "Fillet: select edges in the viewport." through Extrude, Hole and the context menu, at both sizes. | 7.2 (status says what is true now) | `extrude-card`, `model-context-menu` |
| A2 | **Hole does nothing after Fillet then Extrude.** Root cause is the same as A1: the Fillet edge pick stayed armed under Extrude and held every dress-up tool disabled, with no reason shown. Hole works from a clean start. **Fixed:** test `src/tests/model3d/dressUpPickEndsOnToolSwitch.a1.test.tsx`. | 7.2, 9 | `hole-no-response-1920`, `fixes/a1-*` |
| A8 | **Esc doesn't close Fillet or Chamfer** unless focus is in the value field, though the prompt bar shows an Esc cap. Shell already closed from anywhere. **Fixed:** test `src/tests/model3d/dressUpEscCloses.a8.test.tsx`. | 9 | `fixes/a8-*` |
| A3 | **Extrude preview z-fights** with the existing body when the profile is the one that already made it (stripes over the whole top and walls). | 9 (preview legible) | `extrude-card` |
| A4 | **Two names for one tool:** the ribbon says *Dimension*, the prompt bar says *Smart Dimension*. | 1 (concise, one name) | `sketch-dimension-armed` |
| A5 | **Extrude card shows the sketch twice:** *Profile: Sketch on XY* and *Sketch: Sketch on XY* on adjacent rows. | 6.3 (property rows) | `extrude-card` |
| A6 | **Prompt texts are long:** "Click a base plane, visible construction plane, or flat face to start the sketch"; the status pill then repeats it, cut off with an ellipsis. | 1, 9 | `new-sketch-pick` |
| A7 | **The two view context menus differ.** Model: header row ("Part view"), icons, chevron glyph `>`. Sketch: no header, no icons, small `›` chevron, and the shortcut in the label ("Paste (Ctrl+V)") instead of a right-aligned key hint. | 6.8 (menus are one card style) | `model-context-menu`, `sketch-context-menu` |

## B. Shared chrome seen in the part editor (owner lane in brackets)

| # | What breaks | Spec | Owner | Capture |
|---|---|---|---|---|
| B1 | Discard / Done in the header are red and green fills; the view context menu also shows *Discard* in red text. | 2.3, 6.5 (no status colours on commands) | design lane, W2b WO-3384 | `model-rest`, `model-context-menu` |
| B2 | **Three prompt bar styles.** Fillet: top centre, *Esc* cap, Cancel / OK. New sketch: bottom centre, bordered Cancel, no Esc cap. Sketch tools: bottom centre, tool chip + "Step 1 of 2" + Cancel Esc. | 9 (one component, top centre) | W2d WO-3386 | `fillet-card`, `new-sketch-pick`, `sketch-line-armed` |
| B3 | **Bottom prompt bars sit on top of the view toolbar** (Fit / Iso / Look are hidden under them, at both sizes). | 4 (cards never overlap) | W2d WO-3386 (goes away when B2 moves the bar to the top) | `sketch-line-armed`, `sketch-dimension-armed` |
| B4 | **Ribbon buttons have two looks.** Model band: no frame. Sketch band: every button framed. The Model band turns framed while a caption menu is open. | 6.2 (one ribbon button) | W2d WO-3386 (caption styles) | `model-rest`, `construct-caption-menu`, `sketch-line-armed` |
| B5 | Fillet and Extrude cards: number fields stretch the full card width, so the unit (`mm`) sits ~400 px from its label at 3840. The Extrude section summary ("Blind, Up") is pinned to the far right. | 5.2 (nearness) | W2c WO-3385 | `fillet-card-3840`, `extrude-card-3840` |
| B6 | Card section headers are upper-case (INPUT, EXTENT, RESULT, OPTIONS) with a collapse chevron; the Form card uses a third style. | 6.3 (one section header style per card) | W2b WO-3384 | `extrude-card`, `form-ribbon` |
| B7 | Browser rows show the eye and `...` actions at rest on Origin, Sketches, Construction and Bodies rows. | 6.7 (row actions on hover only) | W2d WO-3386 | `model-rest` |
| B8 | Fillet: OK appears twice (prompt bar and card footer), with Cancel twice as well. | 9 (the prompt bar replaces separate confirm bars) | W2d WO-3386 | `fillet-card` |

## C. Form (ribbon belongs to the part editor lane, card belongs to the restore lane)

| # | What breaks | Spec | Owner | Capture |
|---|---|---|---|---|
| C1 | About 40 Form ribbon buttons have no icon (Box, Cylinder, Sphere, Move, Loop, Delete...), mixed with icon buttons on the same band. | 6.2, 8.0 (full-size buttons with icons) | part editor lane, with W2a WO-3383 icons | `form-ribbon` |
| C2 | Two exits: *Finish Form* is the first group and *Exit Form* is the last. Exit group goes last, once. | 6.2 | part editor lane | `form-ribbon` |
| C3 | Single-button groups whose caption repeats the button name (Symmetry/Symmetry, Display/Display, History/History). | 6.2 | part editor lane | `form-ribbon-3840` |
| C4 | Form card: native `<select>` and slider, inputs not in the property-row anatomy, units as loose text, two help paragraphs. | 6.3, 6.4 | restore lane (Form card) | `form-ribbon` |

## What is fine
Context menus open at the cursor. Menu rows are 26 px. The Rectangle family menu sits under its button. The
sketch Finish / Cancel group is last. The anchored Distance value beside the Extrude arrow follows spec 9.

## Next from the part editor lane
A1/A2 and A8 are fixed, each with a test that fails on the team head and before/after captures at 1920 and 3840 in [`src/tests/evidence/part-editor-audit/fixes/`](../../src/tests/evidence/part-editor-audit/fixes/). Next: A4 to A7, then C1 to C3.
B rows are for their owners.
