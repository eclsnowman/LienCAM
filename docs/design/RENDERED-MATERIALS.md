# Rendered look: materials, colours and finishes (our spec)

Written 11-23 from Owner's ask: "review these documents for ideas to enhance our rendered display system. Use it as a
starting point for your own specs for improvement. Then make a plan for how we can implement them in new workorders."
The two outside documents are not copied here. Every claim about our code below was checked against main on 11-23.
The work orders are LATER-42 to LATER-48 in docs/planning/PLAN.md.

## 1. What we have today (checked)

| Piece | Where | What it does | Gap |
|---|---|---|---|
| Design material | `src/components/model3d/massProperties/materialDensity.ts` | 9 materials, density only, feeds mass readout | No look, no category; custom = density only, id `custom` |
| Stock material | `src/types/index.ts` `Stock.material` | Free text; `useSetupForm.ts:189` says no field exists, so new setups save `''` | Not a list; feeds keys by name |
| Rendered "metal" | `src/lib/viewport/renderedMaterials.ts:50` | 8 presets (6 metals, plastic, glass) with fixed colour | Third list, no link to the other two |
| Part default look | `src/lib/viewport/partAppearance.ts:17-29` | Guesses the preset from material NAMES by regex (`/alumin/`, `/pla\b/`, ...) | Breaks on the first rename or new material |
| Finishes | `renderedMaterials.ts:61`, shader `:100-142` | smooth + 7 finishes, one shader branch per finish index | Adding a finish = new shader code |
| Raster/trace agreement | `renderedSurfaceScalars()` `:76` | One function gives colour/metalness/roughness to both the live view and the ray-trace bake | Good. Keep it. |
| Trace finish bake | `src/lib/viewport/renderedTraceFinish.ts:43-52` | Re-states every finish pitch (0.35, 0.04, 0.25/1/2.5) as its own table, kept in step by a comment | Second copy of the pattern numbers: can drift |
| Colour | Appearance tool Face/Body painting, `src/components/model3d/appearance/appearanceStore.ts` (saved in the document) | Paints body and face colours in the normal look | The Rendered look turns vertex colours off (`renderedMaterials.ts:236`) and uses the preset colour, so a painted part goes silver/grey in Rendered. Anodized and painted are always the preset colour |
| Two "Material" pickers | Design document settings (`documentSettings.tsx`, 9 materials) and Appearance (`PartAppearanceFields.tsx`, 8 looks) | Same word, different lists, not linked | Confusing; picking Brass in one does nothing to the other |
| Anodized | `renderedSurfaceScalars` | metalness forced to 0.75, clearcoat 0.08 | A coating faked as "less metal"; paint differs only by clearcoat roughness |
| View settings | `renderedPreferences.ts` | Look on/off, light, exposure are view-owned; material and finish are part-owned | Already the right split |
| Sim accuracy view | `deviationOverlay.ts`, `deviationComparison.ts` | Exists | Out of scope here |

What the outside documents got wrong about us: our 8 finishes include `smooth` (7 real finishes); display styles live in
`displayModes.ts` / `ShadingMode`, not `renderedDisplay.ts`; they missed the regex name guessing, the painted colour
dropped in Rendered, the two unlinked Material pickers and the duplicated pattern numbers, which are our real problems.

## 2. The rules we build to

1. **One material list.** A material is one record: id, name, category, density (g/cm^3, unit in the field name),
   a one-line source/condition note, and its default look. Mass, Design, Setup stock and Rendered all read this list.
   Nothing guesses a material from its name.
2. **A material is not a colour.** The material gives a default look. The part may override colour and finish.
   Changing the material never wipes a colour the user picked.
3. **A finish never carries colour.** A finish is a surface pattern (marks, grain, weave) and may name a coating
   (none, anodized, paint, powder coat). A coating changes how the colour reads (metal sheen, clear coat); the colour
   itself always comes from the part or its material.
4. **One look function, both renderers.** `renderedSurfaceScalars()` stays the single place colour, metalness,
   roughness and coating are decided. New: the finish pattern numbers (pitch, depth, roughness wobble) also live in
   one table that the shader and the trace bake both read.
5. **Finishes are code plus numbers, never pictures.** Patterns are evaluated in world millimetres, so a finish reads
   the same on a 10 mm and a 1000 mm part, and sub-pixel marks fade out (the anti-moire fade we already have).
6. **One shader branch per pattern family, not per finish.** Families: none, lay (machined, brushed), noise grain
   (fine, coarse, cast, powder orange peel), wood grain, weave (carbon). A new finish in an existing family is a data
   row.
7. **Every finish is reachable from every material.** The material decides the ORDER (what suits it first, then
   "Other finishes"), never hides one. Smooth is always first.
8. **The project file carries the numbers.** A custom material saves its values (name, density, category, colour) in
   the project, so the file shows the right mass and look on another computer. ADR-0040: old files need not load.
9. **No visible change ships without his yes.** Every order that changes what is on screen ends with real
   1680x979 renders on a card. Orders that move nothing visible prove it with before/after pictures that match.

## 3. What we deliberately do NOT build

- **Physical property columns (stiffness, yield, heat conduction, expansion) in this work.** Owner 11-23: "The Physical
  Properties are good for the machining work later." They come with that work (machining recipes, guided feeds and
  speeds); the material list built here must be able to take them.
- **71 materials.** We curate about 30 that a router/mill shop actually cuts (see LATER-46).
- **Texture image files per finish.** They stretch and do not scale.
- **A second colour control.** The Appearance tool's Face/Body painting already exists; Rendered must use it.
- **A user finish editor.** Size, strength and angle on an existing finish cover it.
- **Stock material driving feeds.** Worth doing, but it changes toolpath output, so it needs its own card and the
  toolpath review route. Listed in section 5 only.
- **New display styles (hidden-line, X-ray).** Not materials; a separate ask if wanted.
- **Migration code for old saved appearances.** ADR-0040.

## 4. The work orders

Order is the build order. Files named so rows that share files run one after another, never side by side.

| Row | Work | Main files | Visible? | Needs |
|---|---|---|---|---|
| LATER-42 | One material list: new catalogue module holding today's 9 materials, each with category and default look; mass, Design document and Rendered default read it; the regex guess is deleted | new `src/lib/materials/`, `materialDensity.ts`, `partAppearance.ts`, `documentSettings.tsx` | No: same mass, same default look (pictures match) | - |
| LATER-43 | Painted colour shows in Rendered, and real coatings: the body/face colour already painted with the Appearance tool is the colour Rendered and the ray trace use (unpainted = material colour); coating table (none / anodized / paint / powder coat) inside `renderedSurfaceScalars`; Powder coat added as a finish. No new control | `renderedMaterials.ts`, `appearance/`, `renderedTraceStage.ts` | Yes: card | 42 |
| LATER-44 | One finish pattern table: shader branches by family; the trace bake reads the same table; duplicate pitch list removed | `renderedMaterials.ts` shader, `renderedTraceFinish.ts` | No: every finish matches before/after in raster and trace | 43 (same file) |
| LATER-45 | Wood grain finish with a grain-direction setting (auto = longest side, or X/Y/Z), plus carbon weave and molded gloss | shader table from 44, `PartAppearanceFields.tsx` | Yes: card | 44 |
| LATER-46 | Curated material list (~30: aluminium grades, steels, brass, copper, acrylic, polycarbonate, HDPE, UHMW, acetal, nylon, ABS, PLA, PVC, PTFE, MDF, birch and baltic plywood, pine, oak, maple, walnut, cherry, G10/FR4, carbon sheet, tooling foam), grouped by category; the Appearance material picker becomes this list | `src/lib/materials/`, `PartAppearanceFields.tsx`, i18n | Yes: card | 42, 45 (wood look) |
| LATER-47 | Finish list ordered by material: Smooth first, suiting finishes next (fine/coarse last of that run), then "Other finishes" | `PartAppearanceFields.tsx`, catalogue data | Yes: card | 46 |
| LATER-48 | Custom material that travels: name, category, density, colour, saved in the project with its values; replaces the density-only custom | catalogue, Design document type, mass panel | Yes: card | 42 |

Done-when for each is in its plan row. Picture checks use the standard plate (Plate-NEMA17.stl) at 1680x979, in the
normal Rendered look and with the experimental ray trace on.

## 5. Later, each needs its own yes

- Setup stock picks from the same material list, and feeds look up by material id instead of name (changes toolpath
  feeds: toolpath review route).
- Knurl, diamond plate, galvanized spangle, 3D-printed layer lines: data rows once LATER-44 lands, if wanted.
- Hidden-edge and X-ray display styles.
