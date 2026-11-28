# Approved reference screens

One folder per workspace. Each holds the screens the owner approved, captured
from the real app, never drawn or mocked. A pull request that changes what a
screen looks like is compared against them.

| Folder | Screens (file `<screen>-<W>x<H>.png`) |
|---|---|
| `main/` | `main`: the Home window at launch |
| `setup/` | `setup`: the toe-clamps sample in Setup |
| `design/` | `design`: the toe-clamps sample in Design |
| `toolpath/` | `toolpath`: the toe-clamps sample in Toolpath, every operation computed |
| `control/` | `control-main`, `control-offsets`, `control-tools`, `control-probing`, `control-routines`, `control-machine`: simulator connected and homed, six macros, every offset shown, `examples/gcode/02-toe-clamps-uccnc.nc` loaded |

Sizes are the check sizes of `docs/design/UI-DESIGN-RULES.md` section 7:
**1680x979** (required, the owner's screen), 1680x1050 and 3840x2160, all at
device pixel ratio 1. The list of screens lives in `tools/lib/ui-references.mjs`.

## Every folder starts empty

A reference is added **only when the owner approves a capture** on a Mission
Control card, and the commit that adds it names that card ("reference: card
<id>, <answer>"). Nobody fills a folder on their own judgment. Control comes
first, from the Control layout restore (`claude/project-thread-qm1h0p`), once the
owner says yes to it. A newer approved capture replaces the old file; it is never
kept beside it.

## The screens gate

Every pull request that changes a `.tsx` or `.css` file under `src/` (outside
`src/tests`), with more than comments, carries a **SCREENS** block in its body:
main-vs-branch captures of every workspace it can change, each compared with the
approved reference, or marked "no reference yet" where none exists.

Which workspaces a file can change (`workspacesForFiles`): `src/ui2/control`,
`src/ui2/control-arrange` and `src/components/machine` change Control; `setup`,
`beds`, `workholding` change Setup; `model*` and `sketch*` change Design;
`toolpath`, `simulate`, `operation-card`, `post` change Toolpath; `home` and
`gallery` change Main. Anything else (shell, kit, theme, view, windows) can show
everywhere, so it needs every workspace.

How a lane makes the block (Linux cloud lane shown; on Windows drop the
`PW_CHROMIUM` prefix):

```bash
git worktree add ../main-shots origin/main && (cd ../main-shots && npm ci)
(cd ../main-shots && PW_CHROMIUM=/opt/pw-browsers/chromium node tools/capture/workspaces.mjs shoot --out /tmp/shots/main)
PW_CHROMIUM=/opt/pw-browsers/chromium node tools/capture/workspaces.mjs shoot --out /tmp/shots/branch
PW_CHROMIUM=/opt/pw-browsers/chromium node tools/capture/workspaces.mjs compare \
  --main /tmp/shots/main --branch /tmp/shots/branch --out /tmp/shots/compare
```

- `--only control-main,control-offsets` limits the screens; `--all-sizes` (or
  `--sizes 1680x979,1680x1050,3840x2160`) adds the other check sizes.
- `compare` writes one sheet per screen and size (main | branch | approved
  reference) and `compare.md`. Paste `compare.md` into the PR body, push the
  pictures on the branch. With `--out` inside the checkout (for example
  `docs/evidence/screens/<branch>/`) the Picture column already holds their
  repo paths; commit the `main-` and `branch-` 1680x979 files of the screens that
  changed. Those real screens, not the wide sheet, are the card pictures.
- `shoot` records scroll bars and page errors per screen in `manifest.json`;
  the compare table shows the scroll-bar count from main to branch and names
  each one. It counts the page, columns, cards and forms. A **list pane** (at
  least 8 items, 80% of them the same element, median item 48 px or less: the
  G-code listing, the console history, a tool table) scrolls by design and is
  left out by that rule (`scrollKind`), never by naming an element. The one
  owner exception is the machine definition screen ("Machine DEFINITION screens
  are the one stated exception to no-scroll", `docs/UI-ARCHITECTURE.md`,
  WO-1050): its scroll bar is shown as allowed, not counted. A new exception
  goes in `ALLOWED_SCROLL` only with the ruling cited beside it.

The merge tool (`tools/merge-batch.mjs`) holds a visible PR with no SCREENS row at
1680x979 for a workspace it changes. With the block present it drafts the owner's
card, the reference compare in its body and the compare sheets as its pictures, to
`H:\dev\wt\merge-batch-cards\<pr>\card.ps1`, and holds the PR until the card is
answered (`--card N="card <id>: <answer>"`).

## When two rules collide

A collision (for example the Control touch tier against no scroll bar at
1680x979) is listed in the PR body under **Collisions**, with what each choice
costs, and goes to the owner as a card. A lane never trades one rule for the
other silently (UI-DESIGN-RULES section 9).
