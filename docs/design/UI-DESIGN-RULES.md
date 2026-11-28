# UI design rules

The working rulebook for every screen in the New UI (`src/ui2`) and the kit
(`src/components/kit`). It is short on purpose: it names the one token set, the
few control styles every screen uses, the sizes each screen tier gets, the
window sizes every visible change is checked at, and the gates that hold them.

- **Values live in code, not here.** `src/theme/tokens.ts` is the one token
  source. When this page and `tokens.ts` disagree, `tokens.ts` is right and this
  page is fixed.
- **Anatomy lives in the spec.** `docs/design/LIENCAM-DESIGN-SPEC.md` describes
  how each part is built (sections 6 and 7). This page points to it rather than
  repeating it.
- **The owner decides.** A rule here changes only with an owner ruling (a Mission
  Control card). Where two rules pull against each other, see section 9.

Audit basis: main `ac2386cce`, 2026-11-18.

## 1. One token set

The New UI reads only the custom properties `tokenCss()` emits from
`tokens.ts`, scoped under `[data-ui2]`. The classic shell's
`src/theme/tokens.css` (`--text-muted`, `--space-2`, `--font-size-sm`, ...) is a
different system and is not used in `src/ui2` or the kit. A screen that needs a
value the token set lacks asks for a token (section 9); it does not write the
value.

## 2. Colour

A theme owns every colour. Screens use **roles**, never hues. Three themes ship:
Default (dark), Amber (dark), Light.

| Group | Tokens | Use |
|---|---|---|
| Surfaces | `--app` < `--panel` < `--head`; `--view`; `--ctl`, `--ctl-bd`, `--ctl-hover` | Window ground, card ground, card header/footer, viewport, control field |
| Borders | `--b1` card edge, `--b2` header/footer/tab rule, `--b3` row and group divider | Lines only |
| Text | `--tx`, `--tx2` labels and meta, `--tx3` hints and disabled | |
| Accent | `--acc` fill, `--acc-soft` tinted ground, `--acc-ink` text on panel, `--on-acc` text on fill | Selection, the one primary action, the active pick |
| Status | `--ok`, `--warn`, `--err`, `--on-err` | Status only, never decoration |
| Shadow | `--shadow` | The one card shadow |
| Control buttons | `--control-button-*` | Control's six action families only |
| Icons, model | `--ic-*`, `--m-*`, `--stock-*` | Icon faces and the viewport model |

Fixed in every theme (no theme may restyle them):

| Token | Value | Use |
|---|---|---|
| `--stop`, `--on-stop` | `#d7191c`, `#ffffff` | **The one stop red** (owner ruling C2, 2026-11-18: *"Use #d7191c everywhere"*). E-STOP, the Stop/Reset edge, the E-STOP/ALARM state chip, a stop transport button; on the phone pendant RESET, the ALARM pill and spindle STOP (`pendant/app/app.css` mirrors it as `--stop`). A fill or an edge, never text. No other red on a stop surface: not `--err`, not the classic `--red-500`, and the retired `#e5484d` and `#e05252` nowhere |
| `--tool-flutes`, `--tool-noncut` | green, red | Tool body in Simulate and Control preview |
| `--mv-*` | per move type | Toolpath move colours; viewport only, never chrome |
| `--axis-x/y/z`, `--vp-*` | | Viewport only |

Allowed without a token: `transparent`, `currentColor`, `inherit`, and
`color-mix()` of tokens with each other or with `transparent`.

## 3. Type scale

Two families: DM Sans (`--sans`) for the interface, JetBrains Mono (`--mono`)
for numbers with units, coordinates and G-code. Spec section 3 has weights and
case rules.

| Token | px | Use |
|---|---|---|
| `--f-display` | 28 | Machine position read-out |
| `--f-title` | 14 | Card and window titles |
| `--f-val` | 13 | Read-out values |
| `--f-body` | 12 | Body, labels, rows, control text |
| `--f-sec` | 11.5 | Section captions (with `--cap-case`, `--cap-track`) |
| `--f-cap` | 11 | Ribbon labels, meta, pills |
| `--f-micro` | 10 | Key caps, badges |

Control tier (Control workspace only, spec 3.1):

| Token | px | Use |
|---|---|---|
| `--fc-title` | 15 | Module titles |
| `--fc-body` | 14 | Body, values, table cells |
| `--fc-label` | 13 | Labels and meta |
| `--fc-dro` / `--fc-dro-wide` | 28 / 40 | DRO work position |
| `--fc-dro-machine` | 16 | DRO machine column |

No other size. `em` and `%` are allowed (they follow a token); `min()`/`clamp()`
are allowed only when anchored on a token.

## 4. Spacing grid and corners

| Token | `--sp1` | `--sp2` | `--sp3` | `--sp4` | `--sp5` | `--sp6` | `--sp7` |
|---|---|---|---|---|---|---|---|
| px | 2 | 4 | 6 | 8 | 12 | 16 | 24 |

Nothing between the steps. Card inset 12 (`--sp5`), gap between related
controls 6 (`--sp3`), gap between cards 8 (`--sp4`). Text inside a button,
segment or pill is padded only by `--pad-ctl` (12), `--pad-chip` (6) or
`--pad-tile` (4) (text-padding rule).

Corners: `--r-sm` 4 (checkbox, segment, badge), `--r-md` 6 (controls, buttons,
rows, chips, cards, menus), `--r-lg` 8 (multi-pane windows, pills).

## 5. Control heights per screen tier

**CAM tier** (Setup, Design, Toolpath, Simulate, Main home, windows):

| Part | Token | px |
|---|---|---|
| Field, select, number, text | `--h-ctl` | 26 |
| Button (`.kit-button`) | `calc(var(--h-ctl) + var(--sp1))` | 28 |
| Row (property, browser, section header, menu) | `--h-row` | 26 |
| Small button, pill | `--h-small` | 20 |
| Checkbox box | (kit) | 14 |
| Card header / footer | `--h-head` / `--h-foot` | 40 / 48 |
| Multi-pane window header / footer (`.kit-window[data-panes]`) | (kit) | 44 / 52 |
| Library list row (tool, shop, VFD library) | (screen) | 38 |
| Strip | `--h-strip` (`--h-strip-short`) | 44 (36) |
| App bar / tab row / navigation bar | `--h-app` / `--h-tab` / `--h-nav` | 36 / 30 / 40 |
| Ribbon band (short window) | `--h-band` (`--h-band-short`) | 86 (72) |
| Big ribbon button | `--h-big` | 60 |
| Smallest hit target | `--min-hit` | 20 |

**Control tier** (Control workspace and its tabs only). Owner ruling
2026-11-18 (card C1): *"make it fit on my screens perfectly, and as many others
as we can."* Control has two sizes:

| Part | Token | px | Where |
|---|---|---|---|
| **Desktop size** target | `--hc-target-desk` | 30 | Desk windows (any window not in the compact class), so Control fits 1680 x 979 and larger with no scroll bar |
| **Desktop size** side-card header button | `--hc-head-desk` | 24 | Desk windows |
| **Touch tier** target | `--hc-target` | 40 | Touch panels |
| **Touch tier** target, compact window | `--hc-target-compact` | 44 | Compact window class (machine-side panel, 1024 x 600) |
| Jog step chip | `--hc-step` | 32 | Both |
| E-STOP, transport, jog pad, Z boxes | Control parts (spec 3.1) | their own sizes | Both |

- **Fit first.** On every supported screen Control shows every module with no
  scroll bar. The desktop size is what makes that possible at 1680 x 979; the
  auto 1.5 scale makes it 45 screen px on a 4K screen.
- **Below the supported fit, users scale.** A window smaller than the
  supported fit is handled by the interface scale (80 to 90 %), not by
  another layout.
- **Not now:** a compact Control layout with tabs, fly-outs or pop-ups is
  queued until module hide and rearrange exists. Do not start it.

Icons: `--ic-size-ribbon` 32, `--ic-size-header` 20, `--ic-size-strip` 20,
`--ic-size-row` 18, `--ic-size-small` 16.

A tier is changed by re-pointing a token at another token (`--hc-target:
var(--hc-target-desk)`), never by setting it to a number in a screen's
stylesheet. The one exception on record: the Control layout restore writes the
desktop size as its numbers (`--hc-target: 30px` and `24px` in `control.css`);
the token lint accepts exactly those under the C1 ruling (`accepted` in
`tools/ui-token-baseline.json`).

## 6. The control styles every screen uses

Every screen builds from the kit (`src/components/kit`). No screen draws its own
version of any of these.

| Need | Kit part | Spec |
|---|---|---|
| An action | `Button`, with `kind` momentary, latched, choice or transport | 6.6, 7.1 |
| One of 2 to 4 values | `Segmented` (no radio buttons, no chips as choices) | 6.5, 6.6 |
| More than 4 values | `Select` | 6.5 |
| A number with a unit | `NumberField` (units service formats it) | 6.5 |
| Text | `TextField` | 6.5 |
| On/off | `Toggle` (a checkbox; the kit has no switch) | 6.5 |
| A range | `Slider` | |
| A tag or status | `Pill` (neutral, accent, ok, warn, err) | 6.9 |
| A panel | `Card` with `Section`s of `PropRow`s | 6.3 to 6.5 |
| A list or tree | `BrowserRow` | 6.7 |
| A big task | `Window`; a question `Confirm`; a modal `Dialog` | 6.11 |
| A menu | `ContextMenu` / `MenuRow` | 6.9 |
| A hint | `Tooltip` (never a `title=` attribute) | 6.9 |
| Nothing to show | `EmptyState` | 7.2 |
| Control's machine parts | module header, transport, E-STOP, jog pad, DRO row, ... | 6.10, `control/CONTROL-LAYOUT.md` |

The lint bans (`eslint.config.mjs`, `liencam-ui/*`) already refuse a raw
`<select>`, `<input type="number">`, `title=`, an inline colour or size style
and a raw colour string in `src/ui2` and the kit.

### 6.1 A heading is a button to its full view (convention, 2026-11-18)

The owner, 2026-11-18 13:27 UTC, in their words:

> "And the headers of WCS and Tools act as a button for the link to the more
> expanded WCS panel, and Tool Table panels. So we can avoid the larger Open
> Tool Table Button for example. Make the heading more obviously a button, and
> have the settings icon next to it as further indication it is both a heading
> and a button. Make the UI clean but highly navigable. Make things serve
> multiple functions where possible to keep it less busy. More condensed. Make
> this part of the UI conventions."

The rules:

1. **A panel's heading opens its full view.** When a panel (a card or module)
   is the short form of a fuller place (a tab, a window, a library), its
   heading is the button that opens that place. Work offsets opens the Offsets
   tab; Tool opens the tool table.
2. **It looks like a button.** The heading is a kit button with the heading's
   type (`--f-title`, or `--fc-title` in Control), `--r-md` corners and the
   pointer, so nobody has to guess it is pressable. Its states are the kit
   button's own tokens, no new colour (owner 2026-11-18 17:53 UTC: "make sure
   it matches the UI"): rest `--ctl-hover` fill and `--ctl-bd` edge; hover and
   keyboard focus the kit's selected look, `--acc-soft` fill, `--acc` edge,
   `--acc-ink` words; pressed the kit's held look, `--acc` fill, `--on-acc`
   words; focus keeps the kit's `--acc-soft` ring. Its tooltip names where it
   goes ("Open the Offsets tab"). Built once: `HeadingButton` in
   `src/ui2/control/TabHeading.tsx`.
3. **A sliders icon sits beside it.** The sliders glyph (`sliders`, owner
   2026-11-18 17:53 UTC: "I like the slider icons over the gear icons for
   this") after the heading text says "this is a heading and a button". It is
   part of the same button, not a second target, and no bigger than the
   header's chevron (about the words' cap height).
4. **No "Open X" buttons when the heading can do the job.** A separate "Open
   tool table", "Open library" or "Open {area}" button under a panel is
   removed once its heading opens that place. A panel keeps a body button only
   for an action the heading cannot carry (for example "Add macros" when the
   list is empty).
5. **One control, several jobs.** Prefer one control that does several things
   (a heading that names, opens and signals settings) over several controls
   that each do one. Condensed, clean and highly navigable beats spelled out.
   This does not override the rules above it: a control still has one meaning
   per press, a tooltip, and never hides a safety action (E-STOP, Stop/Reset,
   Feed hold stay their own buttons).
6. **Show what the job uses; spend the space on what is read most.** A panel
   shows by default only what the current job uses (Work offsets: the systems
   the loaded program runs in plus the active one, and any the operator picks
   in the selector; "All 6" shows six). The room that frees goes to what the
   operator reads most (the Tool panel's per-tool TLO list), still with no
   scroll at the check sizes.

Already in code: `src/ui2/control/TabHeading.tsx` makes the Control Machine,
Work offsets and Tool headings open their tabs, but as plain text (`form="text"`)
with no settings icon, which is what rule 2 and 3 change (PR #1320).

**Sweep list (to do later; nothing here is changed yet).** Each needs its own
PR with before/after captures at the check sizes and the owner's card:

| # | Panel | Today | Under 6.1 |
|---|---|---|---|
| 1 | Control Main, **Tool** module | Heading is a plain-text link to the Tools tab, and a large "Open tool table" button sits in the body (`ToolGlance`) | Heading as a button with the gear; the "Open tool table" button goes |
| 2 | Control Main, **Work offsets** module | Heading is a plain-text link to the Offsets tab; "Active / All 6" toggle beside it | Heading as a button with the gear; the toggle stays (it changes this panel, not a place) |
| 3 | Control Main, **Machine** module | Heading is a plain-text link to the Machine tab, with its own separate gear button | One heading button with the gear; the separate gear goes if it opens the same place |
| 4 | Control Main, **Macros** module | "Add macros" button in the body, edit and settings icons in the header | Check: heading opens where macros are edited (Routines tab or the macro editor); "Add macros" stays only while the list is empty |
| 5 | Control Main, **Program** (G-code list) | "Show all N operations" link in the body | Check: the heading could open the full program view instead |
| 6 | Control Main, **Spindle**, **Jog**, **Overrides** | Headings are plain text. No popovers: Spindle's sliders icon opens the Machine actions window; Jog's sliders icon is the gamepad toggle's own "Set up gamepad"; Overrides has no settings icon | Spindle: heading opens Machine actions, its separate icon goes (waits for the reworked heading button). Jog and Overrides: **no change** (no fuller place; Architect 2026-11-18). Survey: `docs/design/cards/6.1-sweep-rows-6-10-12/` |
| 7 | Machine window, **Overview** tiles | Each tile has an "Open {area}" button at its foot (`machine-overview-open-*`) | Tile heading opens the area; the button goes |
| 8 | Machine window, **Kit** page | "Open Shop library" ghost button (`machine-kit-open-library`) | Section heading opens the Shop library |
| 9 | Machine pill (app bar) | Choice "Open the library" | Check: the pill's own heading row could open the library |
| 10 | Collapsed **Browser** / **Properties** panels | "Expand the Browser" / "Expand Properties" rail chevrons | **No change** (Architect 2026-11-18): a folded rail has no heading; the rail, its chevron and its items are the doors |
| 11 | Guided setup (first run) | "Open Settings", "Open Machine Library", "Open Tool Library" | **No change** (Architect 2026-11-18): a first-run checklist keeps one plain button per step |
| 12 | Setup and Design homes, cards | Card bodies with their own open actions | Survey: card heading opens the item where it does not already |

## 7. Check sizes

Every pull request that changes what a screen looks like shows captures of each
workspace it changes, from the real app, at these three sizes:

| Size | Pixel ratio | Why | Size class |
|---|---|---|---|
| **1680 x 979** | 1 | The owner's screen (a browser window on their monitor). Required first | Regular, not short |
| 1680 x 1050 | 1 | The same monitor full screen | Regular, not short |
| 3840 x 2160 | 1 | 4K; draws at auto scale 1.5, so it lays out as 2560 x 1440 | Wide |

- Every screen must fit **with no scroll bar** at 1680 x 979 unless the screen
  scrolled before the change and the owner has accepted that. Smaller screens
  fit as many as possible; below that, the user sets the interface scale to
  80 to 90 % (section 5).
- The size-class targets of spec 5.1 (1024 x 600 to 2560 x 1440) still run in
  the layout census (`src/tests/ui2-layout/layoutCensus.sweep.test.ts`). The
  Control layout restore (branch `claude/project-thread-qm1h0p`) adds the
  1680 x 979 no-scroll gate to that suite and records the check sizes in
  `docs/UI-ARCHITECTURE.md`; this page does not repeat its numbers.
- Captures are 1680 x 979 at DPR 1 when they go on an owner card.

## 8. Gates

| Gate | Holds | Run |
|---|---|---|
| Token lint (this page) | No new hand-written colour, font size, control height, token override or classic token in `src/ui2` or the kit; one stop red there and on the pendant | `node tools/ui-token-lint.mjs` / `src/tests/ui-standards/uiTokenLint.test.ts` |
| ESLint `liencam-ui/*` | Kit parts, no raw colour strings, no inline styles in TSX | `npm run lint` |
| W5 gate | Font sizes, caption case, lucide imports, anatomy (aggregate counts) | `node tools/w5-gate.mjs` |
| UI debt ratchet | Old-screen patterns only fall | `node tools/ui-debt.mjs` |
| Text padding | Button, segment and pill padding from pad tokens | `kitPaddingLint.test.ts`, `textPadding.sweep.test.ts` |
| Proximity | A value stays beside its label on wide screens | `proximity.sweep.test.ts` |
| Layout census | No clipping or overflow per screen and size | `layoutCensus.sweep.test.ts` |
| Contrast | Text and status contrast per theme | `node tools/ui-contrast.mjs` |

**The token lint** reads every `.css`, `.ts` and `.tsx` file in `src/ui2` and
`src/components/kit` and counts, per file:

- `rawColour`: a hex, `rgb()`/`hsl()`/`oklch()`... or a named colour outside a
  `var()`;
- `rawFontSize`: a font size in px, pt or rem not through `--f-*`/`--fc-*` (the
  W5 gate's rule, counted per file);
- `rawControlHeight`: a `height`, `min-height`, `max-height`, `block-size` or
  `line-height` written as 14 to 64 px with no `var()` (icon sizes included;
  hairlines and layout sizes are not counted);
- `tokenOverride`: a `tokens.ts` token set to a literal in a screen's
  stylesheet (`--hc-target: 30px`);
- `classicToken`: a `var()` of a classic-shell token.

The same tool holds **the one stop red** strictly, with no baseline (ruling C2),
over the stylesheets of `src/ui2`, the kit and `pendant/app`:

- `stopLiteral`: `#d7191c` written as a value anywhere but the pendant's one
  `--stop` definition, or a retired stop red (`#e5484d`, `#e05252`) anywhere;
- `stopSurface`: a stop surface (E-STOP, Stop/Reset, RESET, ALARM, a stop
  transport, spindle STOP) coloured with `--err`, `--red-*`, `--accent-red`,
  `--status-error` or `--text-danger`;
- the pendant's `--stop` must equal `STOP.stop` in `tokens.ts`.

Today's hits are recorded per file in `tools/ui-token-baseline.json`. The test
fails only when a file's count for a rule rises, so main stays green and every
new file starts at zero. To see the hits: `node tools/ui-token-lint.mjs --list`;
the ranked table: `--rank`. A lane that removes hits runs `--update` (it refuses
a rise). Raising a count needs an owner ruling named in the PR body.

## 9. When two rules collide

Some rules pull against each other. The known one: the Control touch tier (40 px
targets, spec 3.1) against "no scroll bar at 1680 x 979" (section 7).

- A lane that meets a collision **does not choose silently**. It lists the
  collision in its PR body (which rules, which screen, at which size, what each
  choice costs) and sends it as an owner card with a recommendation.
- Until the owner answers, the PR stays on HOLD for that point. The code it ships
  keeps the rule that protects safety first, then the one that keeps
  information on screen.
- The ruling is written into this page (or the spec) in the same PR that
  applies it.

Collisions on record:

| # | Rules | Where | Status |
|---|---|---|---|
| C1 | Touch tier 40 px targets vs. no scroll at 1680 x 979 | Control Main | **Ruled 2026-11-18:** fit wins on the owner's screens. Desktop size 30 / 24 px on desk windows, touch tier 40 / 44 px on touch panels, scale 80 to 90 % below the supported fit (section 5). Compact tabbed layout queued |
| C2 | Spec E-STOP red `--stop` `#e5484d` vs. run-control red `--intent-stop` `#d7191c` | Control run controls, E-STOP, ALARM, pendant | **Ruled 2026-11-18:** *"Use #d7191c everywhere."* `--stop` is `#d7191c` with white text; every stop surface wears it (section 2). Pictures: `docs/design/cards/c2-estop-reds/` (`after/` shows the result) |

## 10. Audit findings (2026-11-18)

Things the code and the spec disagree on, or values that should be tokens. None
is fixed here; each belongs to the lane that owns the screen.

1. **Run-control intent colours.** Ruled for stop (C2): `--intent-stop` now
   points at `--stop`. The other 12 intent colours (the stop edge, go, hold, clear, reset and
   their edges, WO-3421) are still local literals in
   `src/ui2/control/control.css` and should move into `tokens.ts` as fixed
   tokens next to `STOP`.
2. **One card shadow, written five times.** `0 3px 12px #0005` appears in
   `controlFloating.css` (4) and `shell/panels.css` (1); `model.css` and
   `setup.css` write their own `rgb(0 0 0 / ...)` shadows. A floating-panel
   shadow token would replace them.
3. **Transport button height.** Spec 3.1 says 56; `control.css` draws 54
   (64 with run labels).
4. **Pill.** Spec 6.9 says 22 high, radius 11; the kit draws `--h-small` (20)
   with `--r-lg` (8). **Resolved 2026-11-18 (Architect, UI sweep):** the approved
   screens stand; spec 6.9 now says what the kit draws.
5. **Card corner.** Spec 6.3 says `--r-lg`; the kit card uses `--r-md`. **Resolved 2026-11-18:** spec 6.3 and its radius table now say
   `--r-md` for cards and menus.
6. **Window pane header and footer** use 44 and 52 px literals in
   `kit/surfaces/surfaces.css` instead of `--h-head`/`--h-foot`. **Resolved
   2026-11-18:** multi-pane windows keep 44 / 52 (section 5 table).
7. **Classic tokens in the New UI:** `setup.css` (7), `control.css` (4),
   `view.css` (3), `model.css` (2), `surfaces.css` (1). The UI sweep of
   2026-11-18 moved the same-value ones (setup fonts, view spacing, model size);
   the colour ones remain (`--text-muted`, `--surface-2`, `--border-strong`,
   `--overlay-scrim-2`).
8. **Check sizes.** Spec 5.1 targets and the layout census sizes (1024 x 600,
   1600 x 1000, 3840 x 2160) never included the owner's 1680 x 979; that is how the
   touch-tier regression (`db8ccea26d`) got through. Section 7 fixes the list.
9. **Row heights in libraries.** The tool library and shop library rows are
   38 px literals (`toolLibrary.css`, `shopLibrary.css`), between `--h-row` (26)
   and `--hc-target` (40), with no token. **Resolved 2026-11-18:** they stay 38
   (section 5 table).
