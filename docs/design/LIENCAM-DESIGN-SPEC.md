# LienCAM Design Spec v1.1

Status: **binding.** The New UI (`src/ui2/`, `src/components/kit/`,
`src/theme/`) is built to this spec, and it is the Beta default; Classic is
frozen (WO-3381, `docs/ui/RULES.md`). Every screen, panel, window and icon
follows this document, and a change that cannot follow it changes this
document first, in the same review.

v1.1 (2026-11-03, WO-3382; the owner: "Run all waves before Beta", and on icons:
"One look per surface ... We want it to look like the UI was designed
intentionally, not haphazardly or hodgepodge"). What changed from v1, each
traced to `docs/design/STANDARDS-RECON-2026-11-03.md` section A3:

- The Control spec and the M1 pictures now live in the repo
  (`docs/design/control/`, `docs/design/reference/m1/`).
- Four workspaces, not seven (5); the full-size ribbon (6.2).
- New rules: one icon look per surface (8.0); one theme across surfaces (15);
  nearness on wide screens and 3840 x 2000 as a target (5.1, 5.2); captions
  (6.2); one section header per card (6.3); property row anatomy (6.5);
  buttons, links, chips and segments (6.6); tree rows (6.7); what goes in a
  window (6.11); empty states (7.2); decimals (3); the Control touch tier
  (3.1, 6.10).
- Section 14 now agrees with section 8.
- Superseded (and archived by WO-3393): `docs/ui-ux/COHESION-STANDARD.md` sections 8 and 9 (now `docs/archive/ui-ux/COHESION-sections-8-9.md`),
  `docs/archive/ui-ux/standard/UI-STANDARD.md` with its `tokens.css`,
  `docs/archive/ui-ux/COLOR-ROLES.md` and `docs/archive/ui-ux/DESIGN-REVIEW-CHECKLIST.md`.
  Where any older UI document disagrees with this one, this one wins. The
  other numbered COHESION rulings (13 console, 16 fits its space, 17 read
  from a step back, 22 one control one look, 23 density first, 27 machine
  decimals) still bind and are restated here where they touch the look.

The reference implementation of every value below is the app itself:

| What | Where |
|---|---|
| The token set and themes | `src/theme/tokens.ts` |
| The kit parts | `src/components/kit/`; the kit sheet is the gallery at `?newui=1&gallery=1` |
| The command icons | `src/components/icons/ui2/iconData.ts`, drawn from `src/tests/evidence/WO-3286/icons/source.mjs` |
| The line glyphs | `src/components/kit/actions/chromeGlyphs.ts` |
| The layout rules as tests | `src/tests/ui2-layout/` |
| The reference pictures (M1) | `docs/design/reference/m1/` |
| The Control spec and pictures | `docs/design/control/CONTROL-LAYOUT.md`, `docs/design/control/png/` |

The M1 study code (`tokens.mjs`, `icons.mjs`, `kit.mjs`, `contrast.mjs`,
`build.mjs`) stays on branch `wo/WO-3095`; the app's own files above replaced
it. Where this text, the app and a reference picture disagree, this text wins
and the other is fixed in the same change, or the disagreement is listed in
section 16 with the order that owns it.

Words: **MUST** is a rule a review rejects; **SHOULD** is the default that
needs a written reason to break; **MAY** is allowed.

Contents:

1. Principles
2. Themes and colour
3. Type
4. Space, size and density
5. Layout
6. Components
7. States
8. Icons
9. Viewport
10. Accessibility
11. Motion
12. Words
13. Adding a feature without breaking uniformity
14. Identity: what is ours
15. One theme across surfaces
16. Where the app differs today

---

## 1. Principles

1. **One source.** Every colour, size, gap, radius, weight and duration is a
   named token. A value without a name does not ship.
2. **The theme owns colour.** A theme sets every colour on screen, including
   the accent and every icon colour. No workspace, panel, feature or icon
   picks a hue of its own. The fixed exceptions are the viewport toolpath and
   axis colours and the safety red `--stop` (2.4), which no theme may change.
3. **One kit.** Cards, rows, controls, buttons, menus and windows come from the
   kit. A feature composes kit parts; it never draws its own frame, shadow,
   checkbox or button.
4. **Meaning by shape and place, colour by theme.** Users tell a sketch tool
   from a solid tool, and a toolpath from a check, by the icon's shape and by
   where it sits, never by a workspace colour.
5. **Front and centre without clutter.** What the operator needs in normal
   work is one click or one glance away. Rarely used options are folded, never
   removed, and folded sections show their values.
6. **The operator is not refused what the software can do** (LIENCAM.md rule
   11). The UI never greys out a command without saying why, and never hides a
   capability to make a screen look tidy.

## 2. Themes and colour

### 2.1 Roles

A theme is a complete set of the roles below. Adding a role is a spec change.
Every theme MUST fill every role.

| Group | Role (CSS variable) | Use | Never |
|---|---|---|---|
| Surface | `--app` | App bar, behind the document tabs | Card bodies |
| | `--panel` | Card body | |
| | `--head` | Card header and footer, tab row | Body rows |
| | `--view`, `--view-grid`, `--view-grid2` | Viewport ground and grid | Chrome |
| | `--ctl`, `--ctl-hover` | Control fields; hovered row or button | Card grounds |
| Border | `--b1` | Outer edge of a card or window | Inside a card |
| | `--b2` | Header, footer and tab-row rules | Rows |
| | `--b3` | Rows, sections, group dividers | Card edges |
| | `--ctl-bd` | Control outline | Containers |
| Text | `--tx` | Primary text, values | |
| | `--tx2` | Labels, meta, captions | Values the operator reads to act |
| | `--tx3` | Hints, prompts, disabled text, units | Anything the operator must read |
| Accent | `--acc` | Active-tool border, selected row edge, focus ring, primary button fill, checkbox fill, tab underline | Decoration, headings, numbers |
| | `--acc-soft` | Tinted ground of the active tool, selected row, active pick field, active segment | Large areas |
| | `--acc-ink` | Text on panel or soft ground in the accent (selected row name, active tab, pill text) | Body text |
| | `--on-acc` | Text and glyphs on an `--acc` fill | |
| Status | `--ok`, `--warn`, `--err` | Status dots, status pills, check results, destructive confirms; Control's Cycle start, Feed hold and Stop/Reset (control spec 3.5) | Accents, decoration, branding |
| | `--on-err` | Text and glyphs on an `--err` fill (dark text in the dark themes, white in Light) | |
| Safety | `--stop`, `--on-stop` | E-STOP and the ALARM state only. **Fixed: the same red in every theme; no theme may set it** (2.4) | Anything that is not a machine stop or alarm |
| Icon | `--ic-line`, `--ic-top`, `--ic-front`, `--ic-side`, `--ic-edge`, `--ic-acc`, `--ic-acc-fill`, `--ic-acc-fill2`, `--ic-acc-side`, `--ic-guide`, `--ic-bg` | Icons only (section 8) | Chrome |
| Model | `--m-top`, `--m-front`, `--m-side`, `--m-edge`, `--m-floor`, `--m-hole`, `--stock-top`, `--stock-front`, `--stock-side` | Shaded part and stock in pictures and viewport | Chrome |

Fixed across themes and reserved for the viewport, as `docs/archive/ui-ux/COLOR-ROLES.md` already rules:

| Variable | Use |
|---|---|
| `--vp-cut` (`#00e5ff`) | Cut moves |
| `--vp-rapid` (`#ff4444`, dashed) | Rapid moves |
| `--vp-plunge` (`#ff44ff`) | Plunges |
| `--axis-x`, `--axis-y`, `--axis-z` | The axes |

No chrome element may use them. Live cyan stays the live-state marker for
Control as that document says.

### 2.2 Themes in v1

| Theme | Character | Accent |
|---|---|---|
| Default (dark) | Cool graphite, the viewport lighter than the cards | Blue |
| Amber (dark) | Warm graphite (today's Amber theme, carried over) | Amber, with dark text on the accent fill |
| Light | Paper white cards on a light grey ground | Deep blue |

A new theme is a new column in `tokens.mjs`; it MUST pass `contrast.mjs` and
render the kit sheet before it ships. A theme MAY also change the icon roles,
which recolours the whole family at once.

### 2.3 Accent rules

- The accent marks **place and focus**: the active workspace tab, the active
  tool, the selected row, the active pick field, the focused control, the
  primary button. Nothing else.
- One accent per theme. Workspaces do not get their own hues.
- Sketch mode is shown by its context tab and its Exit group (section 6.2),
  not by a colour.
- At most **one primary button** per card or window.
- Status colours never stand in for the accent, and the accent never stands in
  for a status.
- A status colour MUST sit at least 20° of hue from the theme's accent and from
  the other status colours. A warning must never read as a selection: in Amber,
  where the accent is amber, warn is orange and err a true red, never pink.
  `contrast.mjs` checks this.
- Control's run controls take status colours, not the accent: Stop/Reset with
  `--err`, Feed hold with `--warn`, Cycle start with `--ok`
  (`docs/design/control/CONTROL-LAYOUT.md` 3.5).
- **No status colour on any other command.** A Done, Finish, Probe or Apply
  button is a primary or secondary button (6.6), never green or red, filled or
  outlined. Only the transport controls above and the Danger button (6.6) carry
  a status colour.

### 2.4 The safety token

- `--stop` (#d7191c) with `--on-stop` (#ffffff) is the one colour no theme
  owns. It lives in `:root`, beside the fixed viewport colours, and a theme
  that sets it is a bug. (The owner, 2026-11-18, card C2: "Use #d7191c
  everywhere"; it was #e5484d with #13161b text.)
- It is worn by E-STOP (armed and latched) and by the ALARM state chip and
  lamp, and by nothing else. An operator who has seen E-STOP in one theme
  knows it in every theme.
- `--stop` is a **fill or an edge, never text**: a stop label is `--on-stop`
  on a solid `--stop` fill (E-STOP, the ALARM chip), or theme text `--tx`
  inside a `--stop` edge (the latched CLEAR control). That keeps one red that
  reads in Light, where red text on the pale ground falls below 4.5:1.
- Every theme's `--warn` MUST sit at least 20° of hue from `--stop`, so an
  orange warning seen alone (Feed hold, an edited or unsaved dot) never reads
  as a stop. `contrast.mjs` checks this together with the label (4.5:1) and
  the fill edge against the panel (3:1).

## 3. Type

Fonts: **DM Sans** for the interface and **JetBrains Mono** for numbers with
units, coordinates, G-code and key caps. Both already ship in `public/fonts`.
No other family.

| Token | Size | Weight | Use |
|---|---|---|---|
| `--f-display` | 28 | 500 mono | Machine position read-out (Control only) |
| `--f-title` | 14 | 600 | Card and window titles |
| `--f-val` | 13 | 400 to 500 mono | Read-out values in stat rows |
| `--f-body` | 12 | 400 | Body, labels, rows, control text |
| `--f-sec` | 11.5 | 600, caps, +0.06em (the caption token) | Section captions |
| `--f-cap` | 11 | 400 | Ribbon labels, meta, captions, pills |
| `--f-micro` | 10 | 400 to 600 | Key caps, badges, tab key numbers |

Rules:

- Weight carries meaning:
  - 600 for titles, selected names, the active tool label and group rows;
  - 700 only on the primary button;
  - 500 for tabs and filled pick fields.
  - Never bold for emphasis inside a sentence.
- Every number with a unit is mono, tabular, with the unit in `--tx3` inside
  the field or after the value.
- **Decimals are fixed per quantity** and come from the units service
  (`src/lib/units/`), never from a component's own `toFixed`:

  | Quantity | Shown |
  |---|---|
  | Length in mm | 2 decimals |
  | Length in inches | 3 decimals (COHESION 27, the owner 2026-10-02) |
  | Tool diameter | As many as it needs, at most 3 in mm and 4 in inches (a 1/8 in cutter is 3.175 mm) |
  | Angle | 2 decimals, trailing zeros dropped |
  | Feed, speed (rpm) | 0 decimals |
  | Time | mm:ss, or h:mm:ss over an hour |

  Only what is shown is rounded; stored values and everything sent to the
  controller keep full precision. W5 checks it.
- Sentence case everywhere, in the words as written. Captions (section, group,
  strip and table captions) are shown in caps, as M1 draws them, through the
  caption token only: `text-transform: var(--cap-case)` and
  `letter-spacing: var(--cap-track)` (uppercase, +0.06em). No other uppercase,
  and no small caps, apart from the view cube's face letters and the Control
  exceptions in 3.1. (Architect, 2026-11-04: M1 wins over the v1.1 small caps.)
- No font size outside the table. Code that sets a numeric font size is
  rejected.

### 3.1 The Control touch tier

Control is read from a step back with busy hands (COHESION 17) and is used on a
machine-side touch panel, so it has its own row of sizes. These apply in the
Control workspace only, to every view (Main, Offsets, Tools, Probing,
Routines, Machine). Nothing else may use them.

| Token | Size | Weight | Use |
|---|---|---|---|
| `--fc-title` | 15 | 600, sentence case | Module titles |
| `--fc-body` | 14 | 400 | Body text, values in fields, table cells |
| `--fc-label` | 13 | 400 | Labels and meta |
| `--fc-dro` | 28, 40 on Wide | 500 mono | DRO work position (replaces `--f-display` in Control) |
| `--fc-dro-machine` | 16 | 500 mono | DRO machine column, beside the work position (#484, readability at the machine) |

- Targets: every control at least 40 x 40 (44 x 44 in the Compact class);
  jog step chips 32 high.
- E-STOP (52), the transport buttons (56), the 168 px jog pad and the 72 x 80
  Z boxes keep their sizes.
- Caps only on the transport labels and the state chip
  (`CONTROL-LAYOUT.md` 3.7). Module titles are sentence case.
- Machine lengths keep the decimals above (mm 2, inches 3).
- **Density first still binds (COHESION 23).** Larger type and targets never
  cost a visible row, control or read-out at any size class. Where a module
  cannot fit them, it folds to its one-line read-out (3.1 of CONTROL-LAYOUT);
  it never drops a control. Each Control order shows before/after captures at
  1024 x 600, 1600 x 1000 and 3840 x 2000, and the owner decides from them.
- The probing picture keeps its locked text sizes (`PROBING-SCREEN-V2.md`); the
  tier applies to the controls around it.

## 4. Space, size and density

| Kind | Values | Notes |
|---|---|---|
| Spacing ramp | 2, 4, 6, 8, 12, 16, 24 | Nothing between |
| Card inset | 12 | |
| Gap between related controls | 6 | |
| Gap between cards and from the window edge | 8 | |
| Radius `--r-sm` (4) | Checkbox, key cap, segment, badge | |
| Radius `--r-md` (6) | Every control, button, row highlight, chip, card, menu | |
| Radius `--r-lg` (8) | Multi-pane window, pill | |

Fixed heights:

| Element | Height |
|---|---|
| App bar | 36 |
| Ribbon tab row | 30 |
| Ribbon group band | 86 (big button 60, small button 20, caption 20) |
| Control | 26 |
| Row | 26 |
| Card header | 40 |
| Card footer | 48 |
| Strip | 44 |
| Navigation bar | 40 (buttons 32) |
| Button | 28 |

Fixed widths:

| Element | Width |
|---|---|
| Browser card | 264 (user-resizable 220 to 400) |
| Properties card | 316 (resizable 280 to 440) |
| Label column | 76, grows to fit the longest label in that card up to 112, never more than 40% of the card |
| Row content in a window or home | At most 640 for a field row; a list row's name at most 24em (`--kit-row-name-max`) so its details follow it (5.2) |

Density: one density in v1. Interface scale (the existing auto UI scale)
multiplies every size token together; nothing is scaled on its own.

## 5. Layout

![Every workspace shares one layout (M1 reference, Toolpath)](reference/m1/4-toolpath-dark.png)

**Four workspaces**, one flat tab each, keys 1 to 4:

| Tab | Holds |
|---|---|
| Setup | Beds, stock, workholding, setups and where each part sits |
| Design | Parts. One part editor for every part (2D and 3D edit the same way); the sketch and the model are its modes |
| Toolpath | Operations; **Simulate** and **Post** are modes inside it, entered from its ribbon and left by their Exit group |
| Control | The machine |

The M1 pictures show seven tabs (Setup, Sketch, Model, Toolpath, Simulate,
Control and the windows); they are the reference for anatomy, not for the tab
list. Every part is a **part**, never a "model".

The window is one full-bleed viewport with floating cards over it. The parts
and their positions are the same in every workspace:

| Part | Place | Holds |
|---|---|---|
| App bar | Top, full width | File (folder glyph), save, undo, redo, document tabs, machine status pill, Tool library, settings (gear), help |
| Ribbon card | Under the app bar, 8 from each side | Workspace tabs, command search, the active workspace's tool groups |
| Browser card | Left, under the ribbon, down to the strip | The tree of the active workspace (setups, sketch entities, bodies, operations) |
| Properties card | Right, same height as the browser | The running command or the current selection, never both |
| Strip | Bottom, full width | The workspace's sequence: setups, profiles, feature history with rollback marker, operations, playback |
| Navigation bar | Bottom centre of the view, above the strip | Orbit, pan, zoom, fit, view cube, grid, visibility |
| View cube | Lower left of the clear view, above the strip, beside the Browser card | View orientation; its button opens the View style flyout (shading, grid spacing, height planes, nest seed outline) |
| Show card | Bottom right of the clear view, beside the Properties card (Toolpath and Simulate); its header is the button and the list opens upward | What is drawn in the view (stock, model, fixtures, tool, grid, work origin) and the toolpath move colour key, one checkbox (kit Toggle) per row; folds to its header |
| Viewport overlays | Over the view, anchored to geometry | Dimensions, handles, cursor read-outs, labels |

Rules:

- Workspace tabs stay **flat and one click apart**, with number keys 1 to 4.
  This is where LienCAM is faster than a nested workspace menu, and it stays.
- Libraries (Tool library, machines) and Settings are **windows**, opened from
  the app bar, never workspace tabs.
- A card MAY be collapsed to its header or docked (a "docked" layout setting
  places the same cards edge to edge with the same anatomy). A card MUST NOT
  change its anatomy between floating and docked.
- Window sizes are governed by section 5.1.
- **One sketch environment for 2D and 3D**, inside Design's part editor.
  There is no separate 2D-only workflow. The sketch carries every tool of the
  old 2D environment and of the 3D sketch, and it is where DXF and SVG come in: an import is cleaned up
  (gaps closed, duplicates merged, the report shown) and becomes native sketch
  geometry, saved in the project's JSON. A part drawn only in 2D goes straight
  to Toolpath for flat stock; nobody has to model it. Sketch exports DXF as it
  does today.
- **Sketch geometry is an input like any other.** Every toolpath operation's
  Geometry section takes model faces and edges, or sketch curves and
  profiles, or both, picked the same way. The operation does not care which
  workspace made its input.
- Control uses the same frame (app bar, ribbon card, cards) with two
  deliberate departures, argued in `docs/design/control/CONTROL-LAYOUT.md` 2.1:
  - its ribbon band is a 46 px **machine bar** (connection, state chip, view tabs, layout) in place of the tool-group band;
  - it has **no bottom strip**, so the run controls and console keep the height.

  Its rules for modules that can be moved, hidden or turned off, locked parts
  (stops never move or hide), arrange mode and saved layouts are in that
  document's section 3, which extends this spec with the same MUST/SHOULD
  force.

### 5.1 Window sizes (binding, checked)

![Model at the six target sizes, drawn to the same pixel scale](reference/m1/sizes-model.png)

The layout MUST work at every target below. Sizes are logical px after
interface scale.

**Auto scale above 2560.** With interface scale on Auto, a window whose
physical width (CSS width x device pixel ratio) is 3200 or more at a pixel
ratio of 1.1 or less draws at 1.5, so a 4K screen at 100 % system scale lays
out as 2560 x 1333 (`resolveUiScale` in `src/store/uiPrefs.ts`). A 4K screen
with Windows scaling already at 150 % stays at 1. The New UI root MUST apply
this scale (`--ui-scale`); it is measured, not assumed.

| Target | Typical screen | Class |
|---|---|---|
| 1024 × 600 | Machine-side touch panel | Compact, short |
| 1280 × 720 | Small laptop; 1080p at 150 % | Regular, short |
| 1366 × 768 | Common laptop | Regular |
| 1440 × 900 | Reference for every picture in this spec | Regular |
| 1920 × 1080 | Desktop monitor | Wide |
| 2560 × 1440 | QHD; 4K at auto scale 1.5 | Wide |
| 3840 × 2000 | 4K at 100 % system scale (the owner's screen), checked as captured | Wide |

Classes come from the window, never from the screen being shown: **Compact**
under 1280 wide, **Regular** 1280 to 1919, **Wide** 1920 and up; **short**
under 760 tall. The values live in `src/theme/tokens.ts` (`sizeClassFor`).

What changes per class, and nothing else does:

| Class | Change |
|---|---|
| Wide | Browser 300, Properties 360 (still user-resizable). Every other extra pixel goes to the view. |
| Regular | Default widths (section 4). |
| Compact | Browser becomes a 44 px icon rail that opens over the view; Properties 280; command search folds to its icon. |
| short | Group captions hide (the band drops to 72); strip 36; chips 28. |

Folding order when the ribbon does not fit, applied one step at a time until
it fits: (1) small-button columns lose their labels, right to left; (2) whole
groups fold to one button (first icon, group name, menu chevron), right to
left. The group holding the primary or Exit button never folds.

Rules, each enforced by `m1/layout-check.mjs` at every target:

1. **No page scroll.** Card bodies scroll inside themselves; the window never does.
2. **Cards never overlap** each other and never leave the window.
3. **No text is cut off** unless it ends in an ellipsis with the full text in
   a tooltip, or sits inside a scrolling body.
4. **Hit targets** are at least 20 px in both directions.
5. **The ribbon fits** after folding.
6. **The view keeps its share:** the clear view between the side cards,
   under the ribbon and over the strip is at least 50 % of the window width
   and 55 % of its height.
7. **Control:** the preview is the largest region, extra space goes to the
   preview first, and E-STOP, Feed hold and Stop are fully shown and on top
   at every size, the preview never loses area as the window grows, and a size
   class never reorders modules: Jog stays at the top right unless the
   operator moves it
   (`docs/design/control/CONTROL-LAYOUT.md`). Every size picture is labelled
   with the clear view's or the preview's size in pixels.
8. **Interface scale** multiplies every size token together; nothing is
   scaled on its own, and classes are read after scaling. Scale runs from
   75 % to 150 % with Auto: below 100 % fits more on a small or
   low-resolution screen (at 80 % a 1024 x 600 panel lays out as 1280 x 750),
   and the 20 px hit-target floor is checked after scaling.

The app's Playwright suite `src/tests/ui2-layout/` holds these rules
(`layout.wo3285` for 1 to 8, `proximity.sweep` for 5.2). A layout change MUST
pass it before review, with captures at 1600 x 1000 and 3840 x 2000 (Control
also 1024 x 600).

### 5.2 Nearness on wide screens (binding)

The owner, 2026-11-03: things tied to a label get lost when they are pushed to the
far right of a wide row; it is worst on a 3840 px screen.

- A value, a detail or an action that belongs to a label sits **beside** that
  label, after a gap of 6 to 12, never pinned to the far edge of a row.
  `margin-left: auto`, `justify-content: space-between` and right-aligned
  columns are not used to separate a label from what belongs to it.
- Rows in windows and homes have a capped content width (4); the extra width
  of a wide window stays empty at the right or goes to more columns of
  items, never into the gap between a name and its details.
- The exceptions are the card header's close and overflow buttons (6.3), the
  footer's primary action (6.3) and the menu key hints (6.9), which sit at
  the card's edge because the card itself is narrow.
- Check: at 3840 x 2000 and 1600 x 1000, the gap from any label to its value,
  detail or action is under 48 px (`proximity.sweep`; W5 extends it to every
  surface).

**Dense tools are windows.** The Tool library, machine definitions, post
processors, settings and other information-dense tools open as full-screen or
partial-screen windows (section 6.11) with their own navigation, instead of
being squeezed into the cards. They follow the same classes and rules.

**Tool profile.** A tool is drawn and simulated from its profile: steps from
the tip up, each with a lower diameter, an upper diameter and a length, so a
step with two diameters is a taper (a 1/4 in cutter on a 3/8 in shank). The
Tool library edits the steps the way it already edits holder segments. Today
the app stores holders as segments but tools only as shank diameter, shoulder
length and neck (with a transition angle for thread mills); the general tool
profile is an M2 data change.

## 6. Components

### 6.1 App bar
- 36 high, `--app` ground, `--b2` bottom rule.
- Icon buttons 26 square, monochrome glyphs in `--tx2`.
- The document tab sits on the bar's bottom edge in `--panel` with a `--b1` outline.
- The machine status pill shows the connection state with a status dot. It is the only place a connection state shows outside Control.

### 6.2 Ribbon

**Tab row (30).** Workspace tabs, each with its number key in `--f-micro`.
The active tab is `--acc-ink`, weight 600, with a 2 px `--acc` underline.
Command search sits at the right end, 22 high with a `/` key cap. Search runs
any command by name and shows its ribbon place.

**Group band (86).** Groups of tools, separated by `--b3` hairlines. Each group
has a caption row (20).

**Captions, one style.** Every caption is `--f-cap` `--tx2`, sentence case,
centred under its group, with no ground or border. A group that has less-used
tools or variants shows a ▾ after the caption and the whole caption opens the
group's menu. A group with nothing more to show has the same caption with no
▾ and no hover; a caption never looks like a button unless it is one.

**Every ribbon tool is a full-size button** (the owner 2026-11-01): 60 high, 54 to
76 wide, icon 32 above a label of at most two lines in `--f-cap`. There are no
small stacked buttons. A tool the group uses less often is marked "less used"
and is the first to move into the caption menu when the band is short of room.

- A tool with variants shows a small ▾ after its label; the variants open in a menu, and the last used variant becomes the button.
- Labels never wrap inside a word and never wrap a one-word label.
- **Active tool:** `--acc-soft` ground, 1 px `--acc` border, label in `--acc-ink` 600.
- **Primary command of a group** (Generate, New setup, Finish): label 600, no colour.
- Every button has a tooltip: its name, and its key if it has one.

**Overflow, in this order** (`src/ui2/shell/ribbonLook.ts`):
1. Less-used tools move into their group's caption menu, right to left.
2. Whole groups fold into their caption button, which opens the full group.
3. Groups fold into a » menu at the right.

Buttons never shrink. A group marked `keep` (an Exit or Finish group) never
trims or folds. A tool is never dropped, and never greyed out to save room.

**Context mode (Sketch).** Entering a sketch swaps the band to sketch tools.
The Sketch tab shows "Editing Sketch 2" in the tab's own place. **Finish** and
**Cancel** are always the last group, captioned "Exit". The same pattern
applies to every other edit mode, each with its own Exit group. The v1 context
modes are:

| Mode | Where |
|---|---|
| Sketch | Design, Setup |
| Form | Design |
| Relief | Design |
| Drawing | Design; the sheet takes the view |
| Nest | Setup |
| Block edit | Inside Sketch |
| Simulate | Toolpath |
| Post | Toolpath |

Each was mapped in the M1 inventory (M08, M09, M10, M27, on branch `wo/WO-3095`).

A mode is not a tab: Exit returns to the workspace it was entered from. No
feature adds a workspace tab; every feature lives in Setup, Design,
Toolpath, Control, a window or the Home menu (the M1 placement study,
`MISFIT-HOMES.md`, stays on branch `wo/WO-3095`).

### 6.3 Card
- `--panel` ground, `--b1` 1 px outline, `--r-md` (as built and approved; sweep 2026-11-18), the theme's single shadow.
- Header (40), `--head` ground with a `--b2` rule below. Left to right:
  - command icon 20;
  - title (`--f-title` 600);
  - an optional status pill;
  - space;
  - the overflow menu (⋯);
  - close.
- Body: section list, no extra padding around sections.
- Footer (48), `--head` ground with a `--b2` rule above. Left to right:
  - at most one ghost action (Preview, Probe…, Reset);
  - space;
  - Cancel;
  - the one primary action.
- Cards never nest. A card inside a card is a section.
- **One section header per card.** Every section in a card uses the one header
  of 6.4. A card does not mix caption-token captions, bold titles, ruled headings
  and plain labels as headers.
- **An empty card keeps its size** and shows the empty state of 7.2; it does
  not collapse to a one-line "Nothing selected" strip.

### 6.4 Sections
- Header row 26: chevron (down when open, right when closed), caption in
  `--f-sec` caps (the caption token) `--tx2`, then, after a gap of 8, a one-line summary of
  the section's values in `--f-cap` `--tx3` (beside the caption, 5.2; in a
  narrow card it may end at the card edge with an ellipsis).
- The summary is always shown, open or closed, so a folded section still tells
  its state ("helix 2°", "8 000 rpm · 1 600 mm/min").
- Body: inset 12 on the sides and bottom, 6 between rows. Sections are divided
  by `--b3`.
- Order inside an operation: **Tool, Geometry, Heights, Passes, Linking,
  Feeds**, then type-specific sections. Order inside a feature: **Input, Extent,
  Result**, then options. Rarely changed sections start folded.

### 6.5 Property row and controls
A property row is the label column plus one control, 26 high. Controls:

| Control | Anatomy | When |
|---|---|---|
| Number field | `--ctl` ground, `--ctl-bd` outline, `--r-md`, mono value left, unit right in `--tx3`. Accepts expressions and parameters. | Any quantity |
| Axis pair or trio | Two or three number fields, each with an X, Y or Z prefix in `--tx3` 700 | Coordinates, offsets |
| Select | Field with a chevron | More than four choices |
| Segmented | 2 to 4 options in one field; the active option is `--acc-soft` with an `--acc` inset line | 2 to 4 exclusive choices. **No radio buttons.** |
| Checkbox | 14 square, `--r-sm`; on = `--acc` fill with a `--on-acc` check. Two per row in dense sections. | Independent on/off |
| Pick field | See below | Any geometry input |
| Tool row | Tool icon, name (600), one line of meta, chevron | Tool choice in an operation |
| Figure slot | A `--head` ground, `--b3` outline, `--r-md` frame holding a small diagram | Heights, lead-in, tool shape |
| Stat row | Label `--tx2` left, value mono `--f-val` right, `--b3` divider | Read-only results |

**Pick field, three states:**

| State | Look | Meaning |
|---|---|---|
| Active | `--acc` border, `--acc-soft` ground, `--acc-ink` text, count badge on `--acc` | Waiting for picks now |
| Filled | `--ctl-hover` ground, neutral count badge, clear (×) button | Has picks, not active |
| Empty | `--ctl` ground, prompt in `--tx3` italic | Optional or not started |

Only one pick field is active at a time. Clicking a filled field makes it
active. A geometry input is always a pick field, never a button that opens a
picker somewhere else.

**Row anatomy, the cases v1 left open:**

| Case | Anatomy |
|---|---|
| Help | The `?` help chip (`FieldHelp`, 16 round, `--tx3`) sits right after the label text. If the label and chip do not fit on one line, the chip moves to the start of the value column; it never sits at the far right of the row. Its tooltip is a few words; a click opens the Help section |
| Read-only value with an action | The value as a stat row value, then an icon button (26, line glyph) beside it. Never a field that looks editable but is not |
| Edited elsewhere | The value, then a ghost button naming where ("Edit in Setup"). It opens that place in the New UI; it never opens an old editor |
| Notes | A text area the card's width, its label above it, 3 lines tall, growing to 8, then scrolling |
| On/off | A checkbox (the kit `Toggle`). The kit has no switch; a switch is not used |
| Choice of 2 to 4 | Segmented (6.6). No radio buttons, no chips |
| Unit beside the value | Inside the field, at its right, in `--tx3` |

### 6.6 Buttons
| Kind | Look | Use |
|---|---|---|
| Primary | `--acc` fill, `--on-acc` text 700 | The one action that completes the card |
| Secondary | `--ctl` ground, `--ctl-bd` outline | Cancel, other complete actions |
| Ghost | No ground or border, `--tx2` | One side action in a footer, toolbar actions |
| Danger | `--err` text on secondary; confirm step | Delete, discard. Never for machine stops (Control spec) |
| Icon button | 26 square (32 in the navigation bar), monochrome line glyph | Header and toolbar actions |

All buttons are 28 high with `--r-md` corners and 12 side padding. A button
label is one line; it never wraps.

**Buttons, links, chips and segments.**

- **Every action is a button.** Underlined or coloured text that does
  something ("Remove stock" in red with an ×) is not used. A Danger action is
  the Danger button.
- **A link only goes somewhere**: a Help section, a web page, the place an
  item lives. It is `--acc-ink` text, underlined on hover, and it never
  changes data.
- **Segmented** picks one of 2 to 4 values of one setting (Auto / Fixed,
  mm / in). Its options are words, or icons with a tooltip, never both.
- **A chip is a thing, not a choice**: a strip chip (6.8), a filter token that
  can be removed, a pill (6.9). Chips are never used as an exclusive choice.

### 6.7 Browser rows
- 26 high, one font. Left to right:
  - indent 16 per level;
  - chevron;
  - icon 18;
  - name (at most 24em in windows and homes, 5.2);
  - meta in `--f-cap` `--tx3`, after the name;
  - a 7 px status dot (`--ok`, `--warn`, `--err`, or none).
- **A thing is one row.** An item that belongs to two groupings (a part that
  is in a stock and in a setup) shows once, under the grouping that owns it,
  and its other link is meta on that row ("in Stock 1"), not a second row.
- **No dead rows.** A row that does nothing in the current workspace is not
  shown there; a group with nothing in it shows its empty state (7.2), not an
  empty expandable row.
- **No links or extra words in a row.** "Why?" and similar reasons belong in
  the row's tooltip and the Properties card, not inline in the tree.
- Group rows: name 600, count as meta.
- Selected: `--acc-soft` ground with a 2 px `--acc` left edge, name in `--acc-ink` 600.
- Hover: `--ctl-hover` ground, and the row actions (visibility, ⋯) appear in place of part of the meta. **Row actions show only on hover or selection.**
- Suppressed or not yet run: name in `--tx3`.
- Names never wrap; they end with an ellipsis, and the full name shows in a tooltip.

### 6.8 Strip
- One card, 44 high.
- At the left, a caption (the caption token) naming the sequence.
- Then chips: 32 high, `--r-md`, icon 20 with an optional label. The current chip uses the active-tool look.
- Feature history shows a 2 px `--acc` rollback marker after the last active feature; later features show at 45% opacity.
- Status pills and totals sit at the right.

### 6.9 Pills, badges, tooltips, menus
- **Pill:** `--h-small` (20) high, radius `--r-lg` (8), `--f-cap` 600 (as built and approved; sweep 2026-11-18).
  - Neutral: `--b1` outline.
  - Accent: `--acc-soft` with `--acc-ink`.
  - Status: a status tint (16% of the status colour) with the status colour as text.
- **Badge:** `--f-micro` mono, 16 high, `--r-sm`.
- **Menus** are cards without header or footer: rows 26, `--b3` dividers between groups, key hints right-aligned in mono.
  Every menu (context menu, ribbon drop-down, Parts menu, a row's ⋯ menu, a window's menu) draws its rows
  with the one kit menu row and its group captions with the one menu caption (WO-3384):
  - Hover and keyboard focus: `--ctl-hover` ground, text stays `--tx`. Never an accent.
  - The current or chosen row (the open part, a checked option): the browser row's selected look (6.7),
    `--acc-soft` ground, a 2 px `--acc` inset edge, `--acc-ink` 600. Hover and chosen never look alike.
  - A delete row: `--err` text, the Danger button's colour (6.6); hover stays neutral.
  - A group caption: `--f-cap` 600 in `--tx3`, sentence-case text shown in caps through the caption token.
- **Tooltips:** `--panel`, `--b1`, `--r-md`, one line plus the shortcut, after 1 s (`TOOLTIP_DELAY_MS`, one place).
  - Every hint is the kit Tooltip (or `data-tooltip`, read by the one themed tooltip); never a native `title`. Truncated names use the same one.
  - Any longer explanation goes in Help, not in the tooltip. A hover reveal never carries its own delay number.
  - **Clean-UI rule:** always-on explanation goes to hover or Help first; then fewer words; then layout. Never a longer line of permanent text.
  - `tooltipOneDelay.guard.test.ts` fails on a native title tooltip and on a second hover-delay number.

### 6.10 Control parts
Control adds kit parts specified in `docs/design/control/CONTROL-LAYOUT.md` 3.7:

- module header (32 high);
- machine bar;
- state chip;
- transport button;
- E-STOP (armed and latched);
- input lamp;
- DRO row (position in `--f-display`);
- jog pad;
- override stepper;
- the Arrange window;
- a set of monochrome machine glyphs.

They follow this section's anatomy and the tokens; nothing else uses them.

v1.1 changes two things in `CONTROL-LAYOUT.md` 3.6 (Density): module bodies
use the Control touch tier (3.1) instead of the 26 px control height and 12 px
text, and every Control view, the task views included, is built from these
parts and the kit. Tables (offsets, tools) have a capped width with each row's
actions beside its label (5.2). Machine buttons use the line glyphs (8.0); no
stock icon set.

### 6.11 Windows and confirms
- Settings, the Tool library and the machine library are windows: a card at
  80% of the window, same header and footer, with a left navigation list in
  browser-row style.
- **What goes inside a window:** sections (6.4) of kit rows (6.5), lists of
  browser rows (6.7) and the one primary action. A window does not host a
  screen from the old UI whole; an old panel moved into a window is rebuilt
  from kit parts first.
- Navigation icons in a window's list come from one register: the line
  glyphs (8.0).
- A confirm is a small card with a title, one sentence saying what will happen,
  Cancel, and the action named by its verb ("Delete 3 operations"), never "OK".

## 7. States

| State | Look | Rule |
|---|---|---|
| Hover | `--ctl-hover` ground | Never changes size or weight |
| Focus | 2 px `--acc-soft` ring outside a 1 px `--acc` border | Always visible for keyboard focus |
| Active tool, selected | `--acc-soft` + `--acc` edge + `--acc-ink` 600 | One look everywhere |
| Held (momentary, while pressed) | Solid `--acc` ground, `--on-acc` text and glyph, sunk 1 px with an inner shadow | Only while the press lasts; never left on |
| On (latched) | `--acc-soft` ground, `--acc` edge, `--acc-ink` text, and a lit lamp | Every latched control carries a lamp, hollow when off |
| Unavailable | No fill, dashed `--b1` edge, `--tx3` text; a lock glyph when an interlock holds it | Only when the software truly cannot run the command now. The tooltip MUST say why and what makes it available. Never only greyed out. |
| Running | Accent pill "running" in the header; strip shows progress | Live machine state follows the Control spec |
| Edited, unsaved | `--warn` status pill "edited"; `--warn` dot on the row | |
| Error | `--err` dot on the row; the section with the problem opens and names it in one line | Fix-it text says what the software did or needs, not what the user did wrong |
| Empty | One line in `--tx2` and the one command that fills it (7.2) | No illustrations |
| Loading | The card keeps its anatomy; values show `—` in `--tx3` | No spinners over 300 ms without a label |

### 7.1 Action states (binding)

![Action states](reference/m1/states-dark.png)

Every control that acts is one of four kinds, and each kind looks the same
everywhere, on Control and in the workspaces:

- **Momentary** acts while pressed (a command, a jog key, Step, a macro). It
  is raised at rest and turns solid accent and sunk only while held.
- **Latched** stays on until pressed again (coolant, vacuum, Single Block, a
  panel toggle). It always shows a lamp: hollow when off, lit when on, so a
  toggle never looks like a command.
- **Choice** is one of several (jog step, units, spindle direction). The
  selected segment is its on state; it has no lamp.
- **Transport** keeps its status colours (start green, hold amber, stop red)
  and follows the same held and unavailable rules; Feed hold lights while the
  machine is held. E-STOP keeps its own rules (2.4).

A control never relies on colour alone: held also sinks, on also lights a
lamp, unavailable also dashes its edge. The M1 sheet is
`reference/m1/states-dark.png` and `states-light.png`.

### 7.2 Empty states (binding)

- An empty card or list keeps its size and anatomy: header, then one line in
  `--tx2` saying what would be here, then the one command that fills it as a
  secondary button, at the top of the body.
- The one command per place:

| Place | Line | Command |
|---|---|---|
| Properties, nothing selected (Design) | Select a part, sketch or feature | New part |
| Properties, nothing selected (Setup) | Select a part, stock or setup | Add part |
| Properties, nothing selected (Toolpath) | Select an operation | New operation |
| Browser, no parts (Design) | No parts yet | New part |
| Browser, no operations (Toolpath) | No operations yet | New operation |
| Setup, no stock | No stock yet | Add stock |
| Shop library, empty | No items yet | Add item |
| Tool library, empty library | No tools yet | New tool |
| Search with no match | Nothing matches "…" | Clear search |

  A new empty place adds its row here.

## 8. Icons

![The LienCAM icon family in three themes](reference/m1/icons.png)

### 8.0 One look per surface (binding, the owner 2026-11-03)

The owner chose "One look per surface", and added: "try and maintain a consistent
theme across surfaces where applicable. We want it to look like the UI was
designed intentionally, not haphazardly or hodgepodge."

There are two registers, and each surface uses one:

| Register | Where | Look |
|---|---|---|
| **Command solids** | Every ribbon band except Sketch; the strip; the icon that names a thing in a tree row, card header or menu of things (an operation, a part, a fixture) | Solid, one trimetric engineering view, the grammar of 8.1 |
| **Sketch flats** | The Sketch band and the sketch's own rows, only | Flat strokes of 8.1, square vertices |
| **Line glyphs** | Chrome everywhere: app bar, row actions (eye, ⋯), card headers' buttons, menus of commands, window navigation, the View cube and Show card, all of Control's machine buttons | Monochrome, `currentColor`, 1.5 stroke on a 16 grid (`chromeGlyphs.ts`) |

- **One band, one register.** A ribbon band never mixes solids and flats.
  A flat drawing that today sits in a solid band (Point, Measure, Nest parts)
  is redrawn as a solid. Playback and step commands on the ribbon or the strip
  are drawn as solids in the same view.
- **Letters only inside a badge.** A letter-only icon (M0, {G}, F/S, 2x) is not
  used; where a standard symbol is a letter (G2, M0, Ø) it sits inside the
  constraint badge shape of 8.1 on a drawn object.
- **Red only for a live alarm.** `--err` appears in an icon only while the
  thing it signals is true now (a collision found, a stop in force). An idle
  Stop or Contact icon is neutral.
- **One drawing per command** (8.3.4): two commands never share a drawing
  (To start and To end, New sketch and Use sketch, Stock removal and Cut stock,
  Simulate and Play each get their own).
- **No stock icon set** (`lucide-react`) in `src/ui2` or in any old part the
  New UI mounts; the line glyphs replace it.
- **One theme across surfaces:** both drawn registers take their colours from
  the `--ic-*` roles, and the line glyphs from the text roles, so a theme
  recolours all three together.

### 8.1 The LienCAM icon grammar (v2)

Icons v2 replaced the M1 oblique family after the owner's review: M1 drew almost every solid as
the same thin plate, so fillet, extrude, revolve and the toolpaths did not say what they do.
The M1 icon audit (`ICON-AUDIT.md`, on branch `wo/WO-3095`) records, for every command, what it does, what M1
showed and what v2 shows.

| Rule | Value |
|---|---|
| Canvas | 48 units, rendered at 16, 20, 24 or 32 px |
| Two kinds | **Solid** (Setup, Model, Toolpath, most of Simulate) and **flat** (Sketch, Drawing, Post, transport, constraints) |
| Solid view | One **engineering view**: a front-dominant trimetric (x right and down 17 degrees, y receding left and down 46 degrees at 0.78). Not the symmetric isometric most icon sets use. Every solid is fitted to the same 39-unit live area, so a hole icon and a vise icon read at the same size |
| One light | Top `--ic-top` lightest, left `--ic-front`, right `--ic-side` darkest. Curved faces are faceted into the same three tones, never gradients |
| The result | What the command makes is a **pale accent solid with a dark accent edge**: `--ic-acc-top`, `--ic-acc-left`, `--ic-acc-right`, outlined in `--ic-acc-line`. Inputs are neutral, outlined in `--ic-line` |
| The machined edge | A 1.1-unit `--ic-edge` line just inside every visible top edge of a prism: the LienCAM signature, an edge that catches the light |
| Hero | **What the command creates or changes is the accent**; everything it works on is neutral. Fillet: only the round. Extrude: the new solid. Pocket: the pocket walls |
| Toolpaths | Drawn as 2.2-unit lines in `--ic-acc-side` on a neutral part (in `--ic-acc` when no part is drawn); a tool appears only when it explains the operation (drill, V-bit, ball, thread mill) |
| Outline | 1.3 units, round joins, on every solid (`--ic-line` neutral, `--ic-acc-line` accent); faceted surfaces get one silhouette outline. Round, not mitred (14) |
| Action | At most one action arrow per icon: 2.6 units, round caps, `--ic-acc`, **open chevron** head |
| Flat strokes | 2.6 units in `--ic-acc` for the geometry the command makes; existing geometry in `--ic-front`; construction dashed in `--ic-guide` |
| Sketch vertices | Hollow **squares** (4.4 units) in `--ic-bg` outlined in `--ic-acc`; a filled square marks the point that matters |
| Constraints | Inside a rounded-square **badge** (radius 8) tinted with `--ic-acc-fill` |
| Tags | A round 15-unit tag at a corner: plus (new), check (confirm), in (import), calc (compute), eye (show), label (mark), send, play (simulate only); the remove tag is `--err` |
| Signal | `--err` only for remove and trim-away (what the command takes away), and for stop and collision only while live (8.0) |
| Letters | Only inside a badge, and only where the standard symbol is a letter: G1, G2, R, the diameter sign, M0, fx, 2:1, PDF, a balloon number, sketch text. Never a letter-only icon (8.0) |
| Documents and transport | Drawn as solids in the band's view: the sheet with a folded corner, the play and step shapes, with the same outline, light and tags |
| Forbidden | Gradients, shadows, photographs, brand marks, fixed colours, isometric, oblique or perspective views |

### 8.2 Meaning by shape

| Family | Shape language |
|---|---|
| Setup | Workholding and stock drawn as real objects (vise jaws, strap clamps, fixture plate); the part or the thing being set in the accent |
| Sketch | Flat strokes with square vertices; constraints in badges |
| Model | A neutral body with the result in the accent (the round, the bevel, the new solid, the hole walls) |
| Toolpath | A neutral part, the cut region in the accent, the path in the dark accent; each operation has its own path shape (raster, offset rings, trochoid loops, level rings, spiral, helix) |
| Before and after | What the command removed or replaced is a dashed guide outline where it was (the sharp corner of a fillet or chamfer, the faced layer), so the change reads without an arrow |
| Flat tones | A result face is one tone: a round or bevel is a single flat accent face, never banded, so the icon holds at 16 px. Shading comes only from the one light (top, left, right) |
| Inspect | Plain instruments: a ruler for measure, the quartered centre-of-mass mark, a section plane |
| Simulate | Playback, display toggles and checks, as solids (signal colour only when something is wrong) |
| Commands and windows | The line glyphs (8.0): monochrome, `currentColor`, 1.5 stroke on a 16 grid, for chrome only |

Because meaning lives in the shape, a theme recolours the whole family through
the `--ic-*` roles, and the same tool looks the same in every ribbon.

### 8.3 Adding an icon
1. Write what the command does and what the icon will show first, beside its
   entry in `src/tests/evidence/WO-3286/icons/source.mjs`.
2. Draw it in that file from its solid and flat helpers only, in the register
   of the surface it sits on (8.0), and regenerate `iconData.ts`.
3. Check it at 24 px in all three themes on the icon sheet.
4. It MUST NOT reuse another command's drawing; each operation has its own icon.
5. Check it side by side with the nearest icon of any other CAD/CAM product. Take the intent
   (what a fillet icon must say), never the composition. If the shape, view and accent
   placement all match, redraw it.
6. A blind read decides: someone who has not seen the label names the command from the icon.

The M1 icon audit (`ICON-AUDIT.md`) and the inventory of icons still needed
stay on branch `wo/WO-3095`; `src/tests/evidence/design-standards-2026-11-03/icons.json`
on main is the current inventory of every icon in use.

## 9. Viewport
- Ground `--view` with a 24 px minor and 120 px major grid. In dark themes the
  view is lighter than the cards so the model stands forward.
- Part shading uses the `--m-*` roles; stock uses the `--stock-*` roles.
  Selection and previews in the view use `--acc` and `--acc-soft`.
- Toolpath moves use the app's ten move roles (`MOVES` in `src/theme/tokens.ts`:
  cut, rapid dashed, fast traverse, helix and ramp, plunge, retract, finish,
  stepover, wall follow, lead in and out), with a darker set on the light
  canvas. They are viewport colours only, never chrome.
- **Show card** (Toolpath and Simulate): object visibility, then the move
  colour key, one checkbox (kit Toggle) per row, a count of moves shown in its header. It sits
  at the bottom right of the view with its header as the button, opens
  upward, folds to its header and remembers its state. It is the one place visibility is
  set; ribbons and Properties do not repeat it.
- **Tool body** (Simulate and Control's preview): the tool is drawn
  see-through (alpha 0.55) so the cut stays visible as it moves along the
  toolpath. The flutes are green (`--tool-flutes`, may cut); the shank,
  collet, holder and spindle nose are red (`--tool-noncut`, must never
  touch), for collision review. Both are the app's own colours, fixed across
  themes, and viewport only. The Show card lists both with their swatches.
- **View cube** at the lower left of the view, with the **View style** button
  beside it: shading (with edges, shaded, wireframe, translucent), grid
  spacing, height planes with their colours, nest seed outline.
- On-view read-outs (dimension values, cursor length and angle) use a small
  card: `--panel`, `--b1`, `--r-md`, mono text.
- **Pick preview (binding):** Every pick shows what a click will pick, and
  snaps, before the click (owner 11-05). While a tool waits for a pick, the
  thing under the pointer lights up: a face is tinted, an edge is
  highlighted, a vertex or placement point shows a snap marker. The hover
  uses the same filter as the click, so the two never disagree. Where it is
  cheap, the outcome shows as a ghost (Point: the point at the snapped spot).
  The census test `src/tests/model3d/pickPreviewCensus.test.ts` lists every
  pick mode and fails on one without a preview.
- **Prompt bar** (one component for every pick prompt): one line at the top
  centre of the view, a small card with the prompt in `--tx`, an `Esc` key cap,
  then Cancel and Done. It replaces the separate confirm bars today
  (inventory M23).
- **Anchored value**: a number field in a small card beside the geometry it
  edits (extrude distance, hole depth), with the same anatomy as a Properties
  number field; Enter applies, Esc cancels. It mirrors the Properties field,
  never replaces it.
- Mode badges and duplicate machine labels over the view are removed; the
  active tab and the machine pill already say it (inventory M25).

## 10. Accessibility
- **Contrast floor, every theme:** text pairs at least 4.5:1, component
  boundaries and accent marks at least 3:1. Status hues are at least 20° from
  the accent and from each other, and every warn is at least 20° from the
  fixed stop red. `contrast.mjs` checks every theme and fails
  below the floor (all three v1 themes pass).
- Colour is never the only carrier: status dots pair with a word in the row's
  tooltip or meta; the active tool also has a border; errors also name the
  problem.
- Every command is reachable by keyboard:
  - number keys 1 to 4 switch workspaces;
  - `/` opens command search;
  - Tab moves through card controls in reading order;
  - Esc cancels the running command;
  - Enter runs the primary action.
  - Single-key sketch tools stay.
- Hit targets are at least 24 px; ribbon and navigation buttons are larger.
- Honour the system's reduce-motion setting.
- Interface scale (existing auto UI scale) scales all tokens together.

## 11. Motion

| Motion | Duration | Notes |
|---|---|---|
| Fold or unfold a section | 120 ms | Ease out |
| Card enter or exit | 160 ms | Fade plus 4 px slide |
| Ribbon band swap on a context change | 120 ms | Cross-fade |

- No looping animation in chrome.
- Progress indicators show a label and a value.

## 12. Words
- Labels name the thing, in sentence case and without a colon: "Step down",
  not "Step-Down:".
- Commands are verbs ("Generate", "Finish"); confirms name the result.
- Units always appear: in the field, in the summary and in the read-out.
- A refusal or warning follows LIENCAM.md rule 11: the software does what it
  can, says what it did in one line, and refuses only what it cannot do.
- Short: a tooltip is the control's name or a few words; the longer
  explanation lives in Help.
- No pop-ups and no blocking dialogs for information; reasons go to the
  console (COHESION 13).

## 13. Adding a feature without breaking uniformity

Before any new UI ships, answer these in the change description:

1. **Where does it live?** One of:
   - a ribbon group;
   - a browser row type;
   - a Properties section;
   - a strip chip;
   - an app-bar item;
   - a window;
   - a viewport overlay.

   If none fits, the spec changes first (in the same review), and the
   section 16 gains a row naming the order that builds it.
2. **Which kit parts?** Only parts from section 6. A new part is a spec
   change, with a kit-sheet render in all themes.
3. **Which tokens?** None new. If a value is needed, it is added to the token
   set with a role name and a row in section 2 or 4.
4. **Which icon?** Drawn by section 8.3. Never a stock icon set, never another
   product's icon.
5. **States?** Hover, focus, selected, disabled-with-reason, error, empty and
   loading, as section 7.
6. **Checks:**
   - the kit sheet and the affected screens rendered in every theme;
   - `contrast.mjs` passes;
   - no raw colour, font size or radius;
   - no raw control outside the kit.

   - the nearness check (5.2) and the captures at 1600 x 1000 and
     3840 x 2000.

   W5 (WO-3392) makes these build gates: icon source, font sizes from the
   tables, no uppercase outside the caption token, label-to-value gap at
   3840, no old-component marker on a New UI screen, no `lucide-react` in
   `src/ui2`, no raw font size, no Danger action as a link.

## 14. Identity: what is ours

The reference design system the owner pointed to taught the **discipline**:

- named tokens;
- one kit with gates;
- one icon guide;
- a context ribbon;
- floating cards;
- folded sections.

LienCAM shares those principles and none of the look. What is ours:

| Area | Reference approach | LienCAM |
|---|---|---|
| Icon projection | Isometric | Front-dominant trimetric engineering view (8.1) |
| Solid edge | Plain | The machined edge: a light line just inside every top edge |
| Sketch vertices | Round | Hollow squares |
| Joins on solids | Mitred | Round, 1.3-unit outline (8.1) |
| Direction marks | Filled heads | Open chevrons |
| Constraints | Bare glyphs | In badges |
| Colour of meaning | Fixed hues per category | Theme roles; meaning by shape |
| Workspace colour | Per-tab accent | One theme accent |
| Workspaces | Behind a menu | Four flat one-click tabs with number keys |
| Fonts | Their own | DM Sans and JetBrains Mono |
| Palettes | Their own | Our Default, Amber and Light themes |

The side-by-side check of icons against the reference is kept outside the
repository; no reference asset is stored here.

## 15. One theme across surfaces (binding)

The owner, 2026-11-03: "We want it to look like the UI was designed intentionally,
not haphazardly or hodgepodge." Every surface (the four workspaces, every
window, every home and every menu) draws from one set of each:

| One | Is | Not |
|---|---|---|
| Type scale | The table in 3, plus the Control tier in 3.1 | The old `--font-size-*` scale of `src/styles/tokens.css`, a raw `px` size |
| Spacing scale | 2, 4, 6, 8, 12, 16, 24 (4) | Any other gap or padding |
| Radius set | `--r-sm` 4, `--r-md` 6, `--r-lg` 8 (4) | A pill radius on a button, a square field |
| Button family per role | Primary, Secondary, Ghost, Danger, Icon (6.6); Control's transport and E-STOP (6.10) | A coloured command, a text link that acts, a native button |
| Field family | Number, Select, Segmented, Checkbox, Pick, Text (6.5) | A native select, a radio set, a switch |
| Header | The card header (6.3) and one section header (6.4) | A second header style in the same card |
| Icon registers | Command solids, sketch flats, line glyphs, each on its own surfaces (8.0) | A stock icon set, a letter icon |

An old part the New UI still mounts is held to this table too (WO-3381: Classic
is frozen, so it no longer protects a shared part's old look). The kit sheet
(the gallery at `?newui=1&gallery=1`) shows every row of this table in each
theme.

## 16. Where the app differs today

The recon of 2026-11-03 (`docs/design/STANDARDS-RECON-2026-11-03.md`) measured
the gaps. Each has an owner; a row leaves this table when its order lands.

| Gap | Spec | Order |
|---|---|---|
| Letter icons, red-when-idle icons, shared drawings, flat icons in solid bands, `lucide-react` in `src/ui2` | 8.0 | W2a WO-3383 |
| Help chip, read-only + action, notes, one section header, segmented for chips, Danger as a button, status colours on commands, empty-state card, decimals | 2.3, 3, 6.3, 6.5, 6.6, 7.2 | W2b WO-3384 |
| Details far right at 3840, auto scale not applied | 5.1, 5.2 | W2c WO-3385 |
| Caption styles, Stop and Macro on the 2D band, 8 px heights figure, "Why?" in the tree, Geometry as a button, Edit buttons to the old editor | 6.2, 6.5, 6.7 | W2d WO-3386 |
| A part shown twice per setup, dead Operations row | 6.7 | W2e WO-3387 |
| Old full editor, About and Help center, machine sections, Settings pages and Post slots inside the New UI | 6.11, 15 | W3 WO-3388 to WO-3391 |
| Control built from old components; touch tier | 3.1, 6.10 | C1 to C4, WO-3394 to WO-3397 |
| Prompt bar at the bottom centre (spec 9: top centre) | 9 | W2d WO-3386 |
| Checks for all of the above | 13 | W5 WO-3392 |
