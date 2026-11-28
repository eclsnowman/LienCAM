# Control workspace: today's layout, the redesign, and the section rules

Status: **binding** as part of `docs/design/LIENCAM-DESIGN-SPEC.md` v1.1
(brought into the repo by WO-3382; written as WO-3095 milestone M1, part (e)).
This document extends the spec (section 5 points here) and uses its words:
**MUST** is a rule a review rejects, **SHOULD** needs a written reason to
break, **MAY** is allowed.

**v1.1 changes, which win over the text below:**

- Section 3.6 (Density): module bodies, the task views included, use the
  spec's **Control touch tier** (spec 3.1: body 14, labels 13, module titles
  15 sentence case, DRO 28 and 40 on Wide, targets at least 40 x 40) in place
  of the 26 px control height and 12 px text. COHESION 23 (density first)
  still binds: a module that cannot fit the tier folds to its read-out.
- Machine buttons use the spec's line glyphs (spec 8.0); no stock icon set.
- Tables have a capped width with each row's actions beside its label
  (spec 5.2).
- `docs/ui-ux/COHESION-STANDARD.md` section 9 (the old Control look) is
  superseded by this document and the spec.
- The mock-up scripts (`build.mjs`, `capture-current.mjs`, `html/`) and the
  M1 study files they use stay on branch `wo/WO-3095`; the pictures they made
  are here in `png/` and `current/`.

Pictures (1440 x 900, regenerate with the commands at the end):

| File | What it shows |
|---|---|
| `png/c0-map.png` | Today's Main view and the proposed Run layout, numbered section by section |
| `png/c1-run-dark.png`, `-light`, `-amber` | Proposed Control, default "Run" layout, program running, in every theme |
| `png/c2-arrange-dark.png`, `-light`, `-amber` | Arrange mode: Macros being dragged from the right column to the left; the Arrange window with column, show/hide and locked rows |
| `png/c3-compact-dark.png`, `-light`, `-amber` | The same machine on a "Compact" layout: Machine and Tool folded to their read-outs, Work offsets turned off, Macros moved left, Console folded, preview taller |
| `png/c5-model-dark.png`, `-light` | The Run layout with the Model layer switched on: the CAD model laid into the stock box under the toolpaths |
| `png/c4-parts.png` | The new Control kit parts in every theme: state chip, E-STOP two modes, transport states, input lamps, module header states, override stepper |
| `png/c6-size-<w>x<h>.png` | Run layout (dark) at the six target sizes, 1024 x 600 to 2560 x 1440; `png/c6-size-check.json` is the layout check result (section 3.8) |
| `current/*.png` | Live captures of today's Control, every view (simulator connected, Feature Tour posted) |

![Today and proposed, numbered](png/c0-map.png)

---

## 1. Today's Control layout (read from `src/components/machine/`)

Control is one page (`ControlPage.tsx`) with a view strip and six views. Main is
the at-the-machine view; the other five are task views that keep a transport
cluster. Column widths are draggable (`ControlColResizer`), every rail panel
folds (`ControlPanelCollapseToggle`, persisted in `uiPrefs`), and the program
preview/list split is draggable (`ProgramDivider`).

### 1.1 Main view, section by section

Numbers match `png/c0-map.png`.

| # | Section | Every control and read-out | Source | Why it is first-order at the machine |
|---|---|---|---|---|
| 1 | View strip | Main, Offsets, Tools, Probing, Routines, Machine | `ControlTransportBar` (`sections="nav"`) | One click to any task without leaving Control |
| 2 | Machine choice | Machine used by Control: "Follow CAM setup (machine)" or a library machine; "simulated" suffix | `ControlTransportBar` `control-machine-select` | The operator must know which definition drives motion |
| 3 | State + next step | State chip (Idle, Running, Held, Alarm, E-STOP, Door...), datum chip "NO DATUM - HOME FIRST", one next-action sentence, Unlock, bridge Reconnect, WCS rotation chips and surface-mesh chip with Clear | `ControlTransportBar` `control-state-chip`, `control-datum-chip`, `control-next-action` | The one fact that cannot be folded away: an alarm or E-STOP is always visible here (WO-116) |
| 4 | Machine | Connection kind select (USB serial, Simulate, Machine bridge, LinuxCNC gateway), Connect / Disconnect, connect error, controller version, input lamps (PROBE, PROBING, LIMIT X Y Z, DOOR, HOLD; unavailable shown as such), HOME lamp, Pendant (phone pairing: enable, code, URL, copy, disable), gear to Controller setup; folded read-out "controller baud - Connected"; bridge READ ONLY notice forces the panel open | `ControlPage`, `PendantPanel`, `ProbeLamp` | "Connect, clear, home, then move": every session starts here; lamps are tested by touch |
| 5 | Position (DRO) | Units Auto / mm / in (sends G21 / G20), active tool T#, active WCS chip, Work and Machine columns per axis (X, Y, Z, rotary A/B/C when declared), per-axis zero (G10 L20), typing a value moves (with confirm, "do not ask again") or sets machine position when not homed, Feed and Spindle actuals, modal facts, override flag, Zero all (G54), Go to XY0; compact DRO mode | `ControlPage` `PositionPanel` | Where the tool is, in both frames, at a glance from arm's length |
| 6 | Work offsets | Active system row (or all six: G54-G59), X Y Z, rotation deg, TLO, probe note | `OffsetsPanel` | Confirms the zero the program will cut against |
| 7 | Tool | Tool in the spindle, table description, TLO, tools used, next tool and its line, Change tool (opens Tools), folded read-out "T# desc TLO" | `ToolGlance` | Wrong tool or wrong length is the most expensive mistake |
| 8 | Program bar | Load menu (each setup, All setups, Continue through setups, Open file, Recent), program name, program context (CURRENT / STALE / UNVERIFIED / other project), setup notes (view, edit, add), program insight (commanded feed, spindle, tools, bounds, estimate), program editor (edit, staged changes, apply, discard), mesh chip (opens flatness viewer), From line + Plan (mid-program start plan with tool question) | `ProgramPanel`, `SetupNotesButton`, `ProgramInsight`, `MeshViewerModal` | Load and check before a single line is sent |
| 9 | Preview | Toolpath with remaining/all moves, tool marker, follow tool (FOL/FIX), views TOP FRT RGT ISO, fit machine (MCH) / program (PGM), coordinate grid (Off / Machine), intended stock card (setup, stock size, WCS, CURRENT/STALE), envelope mismatch, fit verdict to console | `ProgramPreview`, `ProgramPreviewGridControl`, `ProgramFitStatusLine` | "Will this cut where I think?" before and during the run |
| 10 | G-code list | Line numbers, current line follow, run-from-here per line, insert line, line menu, markers (tool change, park, pause, air, TLO) | `ProgramListing`, `ProgramPanel` | The operator reads the line that is running |
| 11 | Progress row | Park + clamp (mid-run), Fit trace (material fit trace card), operation headline with expandable operation list (status per op), progress bar, lines acked / total, next tool change, run clock (elapsed, estimate remaining) | `ProgramPanel`, `RunClock` | How far, how long, what is next |
| 12 | Transport | E-STOP (two modes: armed stops, latched clears), CYCLE START, Feed Hold, Stop/Reset, Re-arm (from start or line) with refusal | `ControlTransportBar` (`sections="transport"`) | Motion authority; exactly one mount exists at a time (WO-068) |
| 13 | Step row | Single Block toggle, Back, Step, mode explainer | `ControlStepRow` | Prove-out of a new program |
| 14 | Console + MDI | Timestamped rows (every reason, refusal and status), fold to latest line, clear, MDI with recall (20), locked while a program runs | `ControlPage` console | Ruled the one place for messages (U1, WO-414) |
| 15 | Jog | XY pad, Z+ / Z-, rotary jog in degrees when declared, step / continuous, step size, jog feed, Home All (machine's own order), Home X / Y / Z, Safe Z, Unlock; keyboard: arrows X/Y, PgUp/PgDn Z | `JogPanel`, `useControlJogKeys` | Setting up a job is mostly jogging |
| 16 | Overrides | Feed and Spindle -10 / -1 / value / +1 / +10, Rapid 25 / 50 / 100; "waiting for report" or "not on this controller" | `OverridePanel` | Live tuning while cutting |
| 17 | Spindle & coolant | RPM entry, CW, CCW, Off, telemetry (rpm, torque, up to speed, ramping), Mist, Flood, Vacuum, extra outputs, gear to Machine actions | `SpindlePanel` | Start, stop and cool by hand |
| 18 | Macros | User macro buttons (colour, ask-twice, M-code, TC), park buttons, Cycle Start / Stop while a macro holds, edit, gear to Machine actions | `MacroPanel`, `MacroAskDialog`, `MachineActionsModal` | Shop-specific actions: vacuum, dust boot, lights |

Overlays that appear only when needed: guided tool change card (park, swap,
probe new tool, re-arm, Retry measure), mid-program start plan and tool
question, fit-trace card, Go-to confirm, macro ask dialog, setup notes window,
mesh flatness viewer, machine actions window. None of them adds a page-wide
banner.

### 1.2 The other views

| View | Contents | Transport it carries |
|---|---|---|
| Offsets | Quick offsets card beside the Work offset setup: six fixtures, label, X Y Z, rotation, Set from position, Push / Push changed; resizable split | E-STOP, Feed Hold, Stop/Reset (+ step row) |
| Tools | Tool table (ref tool, setter Z, diameter, note), Add tool, Apply length, Clear; probe settings (fast, fine, retract, max travel); Probe work Z0 (probe or plate), Measure TO; mini Jog | E-STOP, Feed Hold, Stop/Reset beside its own actions |
| Probing | Position, routine picker (Z0, edge, outside/inside corner, angle, bore, boss, rect pocket/boss, Z surface, tool Z, calibrate), routine setup fields, step-by-step picture with numbered steps, Start probing / Pause / Stop, picture key, Jog | Its own E-STOP beside Run (WO-385) |
| Routines | Routine library (new, import, restore factory), editor, preview, check, Run | Only one E-STOP while a routine moves; no other motion buttons (WO-411) |
| Machine | Definition (overview, machine, spindle, outputs & coolant, probing, controller, all settings; built-in commands; GRBL settings table; setup walkthrough; apply / save / revert), Macros (the full macro panel), Diagnostics (cycle log, simulated part) | E-STOP, Feed Hold, Stop/Reset |

### 1.3 Rulings that bind any Control redesign

| Ruling | Where | Consequence for the design |
|---|---|---|
| "Use the console. Use the console. Use the console. Don't add UI elements unless absolutely required." | Owner ruling U1 | Reasons and refusals go to the console, not to new notices |
| "Do not ever apply a huge vertical pixel stealing banner across the entire screen" | WO-416, WO-414 comments in `ControlPage.tsx` | No full-width banners; mesh state is a chip; fit verdict is a console row |
| A folded panel keeps its identity read-out | WO-184 | Every module folds to a summary of its live values |
| An active alarm is never hidden by a fold | WO-116 | The state chip lives in a part that cannot fold or hide |
| "Don't make the e-stop float over the top" | U2 | Normal centred windows may cover E-STOP; no z-index tricks |
| Per-axis Home is three explicit buttons, not a modifier key | WO-931 | Keep Home X / Y / Z as buttons |
| Routines: "no motion buttons on the page" | WO-411 | Transport module rules differ per view (section 3.4) |
| Both editing locations write the same data | U3 | Macros in Main and in Machine > Macros are the same module, not a copy |
| Transport directly under the program list; macros close the right rail | WO-048 (approved layout) | Kept in the Run layout |

---

## 2. The redesign

### 2.1 Frame

Control uses the shared frame (app bar, ribbon card, cards) with two
Control-specific choices, both made to keep vertical pixels for the machine:

- **Machine bar instead of tool groups.** Control's ribbon card keeps the
  workspace tab row (same as every workspace, key 7) and replaces the 86 px
  group band with a 46 px **machine bar**: view switcher, machine choice, state
  chip, next-step sentence, layout menu. It is the same height as today's view
  strip, so the redesign costs no rows. Commands that are not on screen are
  reached by command search (`/`), like everywhere else.
- **No bottom strip.** The run's sequence (operations, progress, clock) lives
  in the Program module's progress row, as today. A strip would cost 52 px
  under the console for information already shown.

### 2.2 Run layout (default)

`png/c1-run-*.png`. The same three columns and the same places as today
(`png/c0-map.png`), so an operator who knows today's screen finds every
section where it was:

- **Left:** Machine, Position, Work offsets, Tool.
- **Centre:** the Program module. Its bar runs across the top. Under the bar,
  the **preview takes the full height of the column** on the left. On the right
  is a 300 px stack: the G-code list, and under it the **Run section**
  (E-STOP across the full width, then CYCLE START, Feed Hold and Stop/Reset,
  then the step row). That is today's approved place (WO-048). The progress
  row runs along the bottom, and Console + MDI sits under the module.
- **Right:** Jog, Overrides, Spindle & coolant, Macros.

What changes is the language, not the places: one module header, one button,
one control height, theme colours only, the DRO in the display style, and Fit
trace / Park + clamp moved up into the Program bar beside Load and From line
(they are program actions, and the progress row gets its full width for the
operation headline, bar and clock).

**Owner review, 2026-10-28** (first Control mock-up), and what changed:

| Owner said | Change |
|---|---|
| Putting E-STOP in the centre makes the preview too small | The Run section moved back under the G-code list, beside the preview. The preview is now about 540 x 600 (it was 540 x 330), and the console defaults to one read-out row plus MDI |
| Did not like the look of the jog panel; reimagine our triangular box style | Jog is today's pad again: one square split by its diagonals into four triangular keys (Y+, X+, Y-, X-), ruled edge ticks, the step read-out in the centre, and two Z boxes with ruled ends. It is drawn in the kit's control ground, border and type, and a pressed key takes the accent |
| The preview should not show the model by default; an operator cares about the stock box and the toolpaths | The preview draws the **stock box** and the **toolpaths** (cut, rapid, plunge; done moves dim, remaining bright) and the tool. **Model** is a layer toggle beside Stock, Toolpath and Grid, off by default, offered when the program was posted from this project (`png/c5-model-*.png`) |

### 2.3 Every feature in one step

| Today | New place | Steps |
|---|---|---|
| View tabs | Machine bar view switcher | 1 |
| Machine choice | Machine bar select | 1 |
| State chip, datum chip, next action, Unlock, Reconnect, WCS rotation / mesh chips | Machine bar (chips sit after the state chip) | 0 (always visible) |
| Connect kind, Connect / Disconnect, lamps, version, Pendant, Controller setup gear | Machine module | 1 |
| DRO, units, T#, WCS chip, per-axis zero, typing to move, Zero all, Go to XY0, feed / spindle actuals, modal facts | Position module | 1 |
| Work offsets active / all six | Work offsets module (segmented Active / All 6) | 1 |
| Tool glance, next tool, Change tool, open tool table | Tool module | 1 |
| Load menu, name, context, notes, insight, editor, mesh chip, From line + Plan | Program bar | 1 |
| Fit trace, Park + clamp | Program bar (moved from the progress row) | 1 |
| Preview, view buttons, follow, remaining, fit, grid, intended stock | Preview, view buttons in one floating column | 1 |
| G-code list, run from here, insert line | G-code list | 1 |
| Operation headline and list, progress, next tool change, run clock | Program progress row | 0 |
| E-STOP, CYCLE START, Feed Hold, Stop/Reset, Re-arm | Run section (locked), under the G-code list | 1 |
| Single Block, Back, Step, explainer | Run section step row, explainer under it | 1 |
| Console, MDI | Console module: latest line in the header, MDI row; expands on demand | 1 |
| Jog pad, step, continuous, feed, Home All / X / Y / Z, Safe Z, Unlock, keyboard jog | Jog module | 1 |
| Feed / Rapid / Spindle overrides | Overrides module (a changed value shows in the status warn tint) | 1 |
| RPM, CW, CCW, Off, telemetry, Mist, Flood, Vacuum, outputs | Spindle & coolant module | 1 |
| Macro buttons, parks, edit, machine actions | Macros module | 1 |
| Offsets, Tools, Probing, Routines, Machine views | Same views, same transport rules, drawn in the kit | 1 (view switcher) |

### 2.4 Modularity: move, hide, turn off

`png/c2-arrange-*.png` and `png/c3-compact-*.png`.

- Every section is a **module**. A module can be folded to its read-out,
  moved to another column or reordered (drag its grip in Arrange mode, or pick
  Left / Centre / Right in the Arrange window), hidden (turned off), and shown
  again.
- **Arrange mode** is entered from the Layout menu in the machine bar. Modules
  show a dashed outline and a grip; a drop line shows where the dragged module
  lands; the Arrange window lists every module with its column and a show
  switch. Locked modules are listed with a lock and cannot be dragged or
  hidden.
- **Layouts** are named sets of (module, column, order, folded, shown). LienCAM
  ships "Run" (today's arrangement); the operator saves others ("Compact",
  "Setup", ...) and switches them from the Layout menu. A layout is stored per
  machine, so a laser and a router can each open on their own.
- A module that is not used in a workflow is turned off, not deleted. Cycle
  log and Simulated part, today only under Machine > Diagnostics, become
  modules that are off by default and MAY be shown on Main.

---

## 3. Spec extension: Control sections

### 3.1 Module

- A Control section MUST be a **module**: the kit card at column width with
  the 32 px **module header** (grip shown only in Arrange mode, title in the
  section style, live summary read-out, header actions, fold chevron).
- A folded module MUST show its live identity read-out in the header (the
  values, not a label). It MUST NOT keep a control and lose its information
  (WO-184).
- A module MUST NOT grow a full-width banner or push other modules down to
  report an event; its reasons go to the console (U1, WO-414, WO-416).
- A module's content MUST be drawn from kit parts and the Control parts below;
  a module MUST NOT carry its own frame, shadow or colours.

### 3.2 Locked parts

- The **Run section** (E-STOP, CYCLE START, Feed Hold, Stop/Reset, step row)
  sits in the Program module under the G-code list. It and the **machine bar
  state chip** with its next-step sentence MUST be locked: never folded, hidden, or moved off screen. Their place MAY change
  only in the shipped layout, by review.
- Exactly one Run section MUST be mounted at a time (WO-068), and every E-STOP
  MUST be the one two-mode E-STOP part (WO-469).
- A hidden module MUST keep its behaviour that is not a button: keyboard jog
  still jogs, alarms still reach the console and the state chip, macros still
  run from their M-codes. Hiding is a display choice, never a capability
  switch.

### 3.3 Arrange and layouts

- Arrange mode MUST NOT be enterable while a program, macro, probe cycle or
  routine is moving the machine; the Layout menu says why in its tooltip and
  the console.
- Moving a module MUST NOT change what it does or which data it edits (U3).
- Layouts SHOULD be stored per machine and travel with the machine profile;
  "Reset to default" MUST restore the shipped Run layout.
- The shipped Run layout MUST keep today's order (section 2.2) until an
  operator review changes it.
- A new Control feature MUST land in an existing module or as a new module that
  is off by default in shipped layouts unless it is first-order (used in
  normal machining of most jobs).

### 3.4 Views

- Task views (Offsets, Tools, Probing, Routines, Machine) SHOULD use the same
  module parts. Their transport follows today's rules: Offsets and Machine carry
  the Run section; Tools and Probing carry their own E-STOP beside their run
  action (WO-385); Routines carries only the E-STOP while a routine moves
  (WO-411).

### 3.5 Machine colours

- E-STOP (armed fill, latched CLEAR outline), the ALARM / E-STOP state chip
  and a triggered input lamp MUST use the fixed safety token **`--stop`**
  (`#d7191c`, owner ruling C2 2026-11-18) with **`--on-stop`** text. `--stop` is emitted in `:root`, not per
  theme (spec 2.4): no theme may restyle a machine stop, so it reads the same
  red in every theme. `--stop` is a fill or an edge, never text (spec 2.4):
  the ALARM chip is a solid `--stop` fill like the E-STOP chip, and the latched
  CLEAR control is a `--stop` edge with `--tx` text and its glyph.
- The other machine colours are status colours with fixed meaning:
  Stop/Reset `--err`, Feed Hold `--warn`, CYCLE START `--ok`. They MUST NOT be
  replaced by the accent, and the accent MUST NOT be used for a machine stop.
  This is the one place a status colour fills a button (spec 2.3 otherwise
  keeps status colours to status).
- Text on an `--err` fill MUST use **`--on-err`** (`onErr` in
  `m1/tokens.mjs`). `contrast.mjs` checks both text pairs.

### 3.6 Density

- Control MAY use the display size (`--f-display`, 28 mono 500) only for the
  DRO work position.
- Machine buttons SHOULD use the monochrome glyph set (16 unit, 1.5 stroke,
  `currentColor`), not the oblique command icons: a machine button is read at
  arm's length and its colour is its state. The oblique family appears in
  Control only where it names a thing (the tool in the Tool module).
- Module bodies use the spec's control height (26) and gaps. The E-STOP (52
  high), the transport buttons (56 high), the 168 px jog pad and the 72 x 80 Z
  boxes are the only Control sizes outside the scale, and they are sized for
  gloved use.
- The preview SHOULD keep the full height of the centre column. A section MUST
  NOT be added under the preview in the shipped layout.
- The preview MUST draw stock and toolpaths by default; the model is a layer
  that is off by default.

### 3.7 New kit parts (for `kit.mjs` and spec section 6)

| Part | Anatomy | Built in |
|---|---|---|
| Module header | 32 high, grip (arrange only), section title, mono read-out, actions, chevron or lock | `build.mjs` `mod()` |
| Machine bar | Ribbon band variant, 46 high: view switcher, select, state chip, sentence, layout menu | `machineBar()` |
| State chip | 32 high, dot + caps label, tinted by status; ALARM and E-STOP filled `--stop` with `--on-stop` text | `c4-parts` |
| Transport button | 56 high, glyph over a two-line caps label, status outline and tint; lit (held) and disabled states | `runSection()` |
| E-STOP | Filled `--stop` with `--on-stop` text (armed) / CLEAR: `--stop` edge, `--tx` text and glyph (latched); one part | `c4-parts` |
| Input lamp | 18 high mono caps; clear, triggered (`--stop` fill), unavailable (dashed) | `c4-parts` |
| DRO row | Axis badge, display value, machine value, zero key | `M.position()` |
| Jog pad | 168 square split by its diagonals into four triangular keys, ruled edge ticks, step read-out pill in the centre; Z+ / Z- boxes 72 x 80 with ruled ends | `jogPad()`, `zBox()` |
| Preview layers | Segmented toggles over the preview: Stock, Toolpath, Model (off by default), Grid; path legend | `preview()` |
| Override stepper | -10 -1 value +1 +10; value in accent at 100 %, warn when changed | `M.overrides()` |
| Arrange window | Card with section rows: grip, name, column segmented, show switch; locked rows | `SCREENS.arrange` |
| Token `--on-err` | Text on `--err` fill | `m1/tokens.mjs` |
| Control glyphs | 36 monochrome 16-unit glyphs (`C` in `build.mjs`) | `build.mjs` |

---

### 3.8 Sizes (spec section 5.1)

Control follows the spec's size classes: width Compact (< 1280), Regular
(1280 to 1919), Wide (>= 1920), and Short when the height is under 760. The
four Control rules hold at every size. `build.mjs sizes` checks each render
with the shared spec check, `checkLayout(page, 'control')` from
`src/tests/evidence/WO-3095/m1/layout-check.mjs`, plus two Control extras
(no overflow-hidden box cuts its content short, no column overflows its
height). Results are in `png/c6-size-check.json`; all six sizes pass.

1. The preview is the largest region (22 % of the window at 1280 x 720,
   32 % at 1024 x 600 where the G-code list becomes a drawer, 46 % at
   2560 x 1440).
2. Extra space goes to the preview first: the side columns grow by at most 36
   px from 1440 to 2560; the rest goes to the centre.
3. E-STOP, Feed hold and Stop are fully on screen, not scrolled, covered or
   clipped.
4. No page scroll; text that does not fit ends in an ellipsis or sits in a
   scrolling list (the G-code list scrolls, as in the app); every hit target
   is at least 20 px.

5. Modules keep their places. A size class may fold a module, stack it in a
   tab stack with its neighbours, or narrow it, but never moves it to another
   column or above a module that sits over it in the layout. Jog's home is the
   top of the right column at every size. Only the operator moves modules
   (Arrange mode, 3.3).

Marks used by the check: every module `data-lc="card"`, the preview
`data-lc="preview"`, each locked stop button `data-lc="stop"`.

What folds at each class (the operator's own layout still wins where it
fits; these are the defaults and the fallbacks when it does not):

| Size | Class | What changes |
|---|---|---|
| 1024 x 600 | Compact, Short | Ribbon is one row (tabs, view select, state chip, search). Jog stays at the top of the right column, sharing one tab stack with Overrides, Spindle and Macros. The G-code column is gone at this width, so Run sits under that stack, still fully visible beside a full-width preview. The G-code list becomes a drawer behind a "G-code" button; program actions go to a ⋯ menu. Machine, Work offsets and Tool fold to their read-outs; Position keeps the DRO without the unit switch. Console folds to its last line. |
| 1280 x 720 | Regular, Short | One-row ribbon. Machine folds to its read-out (the machine choice moves into it). Position drops the unit switch. Fit trace and Park become icon buttons. Overrides, Spindle and Macros share a tab stack under Jog. Run stays under the G-code list. |
| 1366 x 768 | Regular | Full two-row ribbon. Machine folds (the left column is under 650 px tall). Overrides, Spindle and Macros share a tab stack. |
| 1440 x 900 | Regular (reference) | Everything open, as in c1. |
| 1920 x 1080 | Wide | Columns 300 px, G-code list 340 px, everything open; the rest goes to the preview. |
| 2560 x 1440 | Wide | Columns 320 px, G-code list 380 px; the rest goes to the preview. |

Two rules carry over unchanged at every size: a folded module keeps its
read-out (WO-184), and an alarm is never hidden by a fold (WO-116); the
state chip and the Run section are never folded.

## 4. Features that do not map cleanly, and the proposal for each

| Feature | Why it does not map cleanly | Proposal |
|---|---|---|
| Macros cut off at the bottom of the right rail (WO-103: the rail overflows at 900 px; Machine > Macros exists so every macro is reachable) | Four content-sized panels exceed the rail | Modules fold to read-outs and move; a shop with many macros puts Macros in the left column (`c3-compact`). Machine > Macros stays as the full view |
| Rotary axes (A/B/C jog in degrees, DRO rows) | The mock-ups show a 3-axis machine | Jog adds a rotary row under the pad (A- / A+ with degree step); Position adds a DRO row per declared axis. Both modules grow; neither moves |
| Guided tool change, mid-program start plan, fit trace card | Today they are overlay cards inside the program column | Same: an overlay card inside the Program module, kit card anatomy, never a page banner |
| Bridge READ ONLY notice forces the Machine panel open | A rule that a fold cannot hide it | Rule kept: the notice is the Machine module's read-out when folded, and the state chip shows READ ONLY |
| Re-arm from start / line | Appears only after a stop | A ghost button in the Run section header (`c1`); never a new row |
| Spindle module on a laser, plasma or knife machine | RPM, CW / CCW and coolant do not apply | Machine kind picks the module's content from the definition (laser power and air assist, torch, none); the module keeps its place and anatomy. Needs the inventory owner's confirmation of what each kind declares today |
| Pendant pairing | Today a chip in the Machine panel opens a pairing panel | Stays in the Machine module as a pill; pairing opens a normal window |
| Task views' own transport (Tools, Probing, Routines) | Different rules per view | Kept as rules (3.4), not as layout choices; Arrange does not apply to them in v1 |
| Cycle log and Simulated part | Only under Machine > Diagnostics | Become modules, off by default |
| Column width drag and preview / list split drag | Today persisted per user | Kept; widths become part of a layout |
| Keyboard Cycle Start (S) and jog keys | Must work whatever is hidden | Rule 3.2: hiding never removes behaviour |

## 5. Open for M2 (implementation plan), not decided here

- How layouts are stored (machine profile field vs app settings) and how they
  migrate when a module is added.
- Whether Arrange applies to the task views in a later version.
- The Compact layout (section 3.8) needs an operator review on the real
  1024 x 600 touch panel.

## Rebuild

From the repo root, after `npm ci`:

- Mock-ups: `node docs/design/control/build.mjs [run|arrange|compact|parts|map|sizes]`
  (Playwright; Chromium at `/opt/pw-browsers/chromium` or `CHROMIUM=<path>`).
  Writes `html/` and `png/`. Uses the M1 tokens, icons, scene and kit from
  `src/tests/evidence/WO-3095/m1/`.
- Live captures: `npx vite --port 5199`, then
  `node docs/design/control/capture-current.mjs` (Feature Tour example,
  simulator connection, computes toolpaths, loads Setup 1, runs and holds it).
