# Nightly functional walk (P4-52, RELEASE-READINESS R2)

A script drives the real app through the owner's core workflows every night, with no
Claude run. Each check reads the result in the app (the body changed, the edge
is lit, the card names it) and records PASS or FAIL with what it saw and a
picture of that moment. A failed check never stops the walk: it goes on the way a
person would work around the problem, so one break does not hide the next.

- `baseline.json` says what GOOD means for every check: the intent, not what the
  app does today. `good` = a FAIL is a real break. `ask` = the intent is not
  settled; the owner is asked once and the answer turns it into `good` or drops it.
  `row` names the plan row that owns a known break.
- Each night is compared with the baseline and with last night: new breaks (with
  the commit range), still broken, fixed, open questions. Only new breaks make
  the exit code 1. Pictures and layout are not judged here (the one layout pass
  before freeze does that).

## Run it

```powershell
node e2e/walk/functional-walk.mjs --out walk-out              # serves this checkout with Vite
node e2e/walk/functional-walk.mjs --out walk-out --last <last night's out>
```

It drives Chromium at 1680x979 (cloud: set `PW_CHROMIUM=/opt/pw-browsers/chromium`).
Output: `morning.txt` (the list), `walk.json` (every check), `check-*.png`.

Nightly on the dev box: run `e2e/walk/register-nightly.ps1` once. Task Scheduler
then runs `nightly.ps1` at 02:30: its own sparse worktree at origin/main, the walk,
the morning list posted to Mission Control as a note.

## Workflows

1. Sketch on a model face (`workflows/sketch-on-face.mjs`): pick the plate's top
   face, sketch a rectangle on it, extrude it as a 5 mm cut; the body loses about
   3000 mm^3.
2. Selection highlight (`workflows/selection-highlight.mjs`): hover and click an
   edge and a face in Design, a body in the Bodies list, and an edge in Fillet.

3. Hover in every pick mode (`workflows/hover-census.mjs`, P0-131): Fillet and Chamfer with a preview showing,
   Shell with a preview showing, Draft before and after its neutral face, Resize hole, Push/pull, New sketch, Plane,
   Point and Measure. Each mode keeps a BEFORE (pointer off) and AFTER (pointer on) picture; the hover must change
   what the view draws on the part.

All start from the plate the fresh-PC journey builds (`e2e/steps/design-steps.mjs`).
Not walked yet: the loop/contour picker in an operation, workflows 4 to 10.
