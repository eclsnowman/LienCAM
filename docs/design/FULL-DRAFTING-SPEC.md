# Full drafting - requirements, capability comparison and switch-on tests (LATER-25)

Status: specification only. No product code. Full drafting stays OFF until every gate test in section 6 passes on
main and the owner approves the reference prints in section 5.

## 0. Authority

Owner card Q-LATER-25-SHOP-PRINTS-FINISH-THE--1795568705572, answered 2026-11-25 02:18Z, button "Print aid first
(recommended)", with these words:

> Just make sure that when we go to full drafting we develope a detailed spec of the requirements if it does not
> already exist. And ensure we are on par for capabilities with other competative software (do recons). Make tests to
> check an ensure when we enable full drafting that we have the capabilities to fully define and detail drawing. Try
> to reproduce good example drawings, see if there are good standards and use that as your goals. Be diligent when
> developing the scope and tests, make it great.

Earlier boundary: owner 10-11 (WO-2750) "I want to keep it light but also be able to make it very usable"; owner
10-20 card approved the first drawing scope with GD&T, sections and BOM deferred
([ASSOCIATIVE-TECHNICAL-DRAWINGS.md](ASSOCIATIVE-TECHNICAL-DRAWINGS.md) section 1).

What this document is: the spec he asked to exist before full drafting starts. What it is not: an order to build full
drafting now. Print aid is the current direction (section 2); full drafting rows open only when the owner asks.

## 1. Where drawings stand today (measured on this branch)

Source: `src/lib/drawing/*` (4,794 lines) and `src/components/model3d/drawing/*`; tests in `src/tests/drawing/`.

| Capability | Today |
| --- | --- |
| Views | front / top / right / iso, first- or third-angle (`document.ts:105`), aligned or floating, circular detail view with scale |
| Line classes | VISIBLE, HIDDEN, CENTER, DIMENSION, TEXT, FRAME layers (`scene.ts:26`) |
| Dimensions | linear, angle, radius, diameter (`document.ts:29`), tied to model faces/edges, stale/missing status, one-endpoint repair |
| Tolerances | per-dimension intent (bilateral, unilateral, limit, reference) and a general-tolerance table; no standard claimed |
| Balloons | numbered; anchored to a sheet point. Type has an optional `referenceId` (`document.ts:153`) but the editor never sets it |
| Notes | document type and export only; no placement tool in the editor |
| Sheet | Letter and A4 landscape templates, editable title block, logo asset |
| Export | PDF and sheet-space DXF (static geometry, role layers) |
| Missing | hole/thread callouts, section views, GD&T frames, datums, surface finish, weld/edge symbols, parts list, revision table, broken/auxiliary/partial views, multi-model and assembly drawings, standards layer |

## 2. Print aid (the chosen direction, current rows)

Print aid = a usable shop print of one part, no standards claim. Its two missing pieces, each its own row:

1. LATER-26 (already in the plan): hole and thread callouts generated from the model's holes; follow the hole after
   an edit or read stale; shown in PDF and DXF.
2. New row proposed by this PR: balloons and note leaders attach to model geometry (fill the existing optional
   `referenceId`), follow their target after a model edit, read stale like a dimension when the target goes, and
   keep today's sheet-anchored balloons working.

Everything else in section 3 is full drafting and waits for the owner.

## 3. Full drafting requirements

Each requirement carries an id (FD-xx), the standard it is measured against, and the gate test(s) in section 6 that
prove it. "ISO" and "ASME" mean the drawing can be set to either standard (FD-01); a requirement is met only when it is
correct under both.

Standards used as the goal (public standards bodies, not products):

- General and sheets: ISO 128 series (lines, views, sections), ISO 5456-2 (projection), ISO 5455 (scales),
  ISO 7200 (title block), ISO 3098 (lettering), ISO 5457 (sheet sizes and frames); ASME Y14.1 (sheet sizes),
  Y14.2 (line conventions and lettering), Y14.3 (orthographic and section views), Y14.100 (drawing practice).
- Dimensions and tolerances: ISO 129-1 (dimensioning), ISO 14405-1 (size tolerancing), ISO 2768-1 (general
  tolerances for linear and angular sizes), ISO 22081:2021 (general geometrical tolerances; the current standard,
  successor of ISO 2768-2, which ISO lists as withdrawn), ISO 286 (limits and fits); ASME Y14.5-2018
  (dimensioning and tolerancing).
- Geometric tolerancing: ISO 1101 (form, orientation, location, run-out), ISO 5459 (datums), ISO 5458 (pattern
  specification), ISO 2692 (MMC/LMC requirements); ASME Y14.5-2018 sections 3-11.
- Features and symbols: ISO 6410-1 (threads), ISO 15786 (holes), ISO 21920-1 (surface texture), ISO 13715 (edges);
  ASME Y14.6 (threads), Y14.36 (surface texture).
- Parts lists and revisions: ISO 7573 (parts lists), ASME Y14.34 (parts lists), Y14.35 (revisions), Y14.24 (drawing
  types).

Legacy rule: ISO 2768-2 (classes H, K, L) is not a goal. It is supported only as an explicit per-drawing legacy
choice for reading or re-issuing old prints, labelled "legacy" in the title block wording. Its class semantics are not
interchangeable with ISO 22081:2021, so the app never maps one onto the other silently and never offers the legacy
choice as the default.

### 3.1 Standards layer

- FD-01 Per-drawing standard: ISO or ASME, chosen explicitly (never inferred from paper size or units). It sets
  projection default, arrow style, text height minimums, dimension text placement (aligned vs unidirectional),
  symbol shapes and general-tolerance block wording (ISO 2768-1 plus ISO 22081 for ISO drawings; the legacy
  ISO 2768-2 wording only when the legacy choice is on). T-STD.
- FD-02 Line conventions: visible, hidden, center, phantom, section, cutting plane, break lines with standard
  dash patterns and two widths in ratio 1:2 (ISO 128-20 / Y14.2), in screen, PDF and DXF line types. T-LINE.
- FD-03 Lettering: minimum text height 2.5 mm ISO / 3 mm (0.12 in) ASME for dimensions and notes; one font family. T-STD.
- FD-04 Title block per ISO 7200 fields (owner, title, drawing number, revision, date, sheet n/N, scale, projection
  symbol, units, material, general tolerance reference, drawn/approved). Projection symbol always drawn. T-TITLE.
- FD-05 The app may say "prepared to ISO/ASME" only when T-STD, T-LINE, T-GDT and T-DEFINED pass for that standard.
  Until then the title block keeps today's wording with no compliance claim. T-STD.

### 3.2 Views

- FD-10 Section views: full, half, offset (stepped) and aligned sections from a cutting-plane line drawn on a parent
  view; labelled A-A, B-B; hatch per material class with angle and spacing; ribs/shafts/fasteners not hatched when
  cut lengthwise (ISO 128-50 / Y14.3). Section follows model edits. T-SECT, T-ASSOC.
- FD-11 Broken-out (local) section and removed section. T-SECT.
- FD-12 Auxiliary view projected normal to a picked inclined face. T-VIEW.
- FD-13 Broken (shortened) view for long parts, with break lines and true dimension values. T-VIEW.
- FD-14 Partial view and view crop. T-VIEW.
- FD-15 Isometric view with optional shading and tangent-edge control; tangent edges hidden by default in orthographic
  views. T-VIEW.
- FD-16 Thread representation: simplified convention (major/minor diameter lines, 3/4 circle in end view, ISO 6410-1).
  T-THREAD.

### 3.3 Dimensions and tolerances

- FD-20 Dimension kinds beyond today's four: ordinate (baseline from a datum), chamfer (C1 / 1 x 45 deg), arc length,
  symmetric/centerline, chain and baseline groups with automatic spacing. T-DIM.
- FD-21 Limits and fits: hole/shaft fit codes (H7, g6) with computed limits from ISO 286 tables. T-DIM.
- FD-22 Basic (theoretically exact) dimensions in a frame, for GD&T. T-GDT.
- FD-23 Size modifiers and symbols: diameter, radius, spherical, square, counterbore, countersink, depth,
  "n X" patterns, all-around. T-DIM, T-HOLE.
- FD-24 Auto-arrange: dimensions never overlap each other, view geometry or other text; text stays readable when a
  view moves. T-LAYOUT.
- FD-25 Model-driven dimensioning: insert the model's sketch/feature dimensions as drawing dimensions (owner chooses
  which); they stay associative. T-ASSOC.

### 3.4 GD&T and datums

- FD-30 Datum feature symbols placed on a face, edge-view or feature of size; letters skip I, O, Q; each letter once
  per drawing. T-GDT.
- FD-31 Feature control frames for all 14 characteristics (straightness, flatness, circularity, cylindricity, profile
  of a line, profile of a surface, angularity, perpendicularity, parallelism, position, concentricity/coaxiality,
  symmetry, circular run-out, total run-out), with diameter zone, MMC/LMC, projected zone, free state, tangent plane,
  statistical and up to three datum references with modifiers; composite and stacked frames. ASME 2018 removals
  (concentricity, symmetry) and ISO-only symbols follow FD-01. T-GDT.
- FD-32 Grammar checks at placement, with a field warning (sign inside the field plus hover text, no pop-up): a form
  tolerance carries no datum; MMC/LMC only on a feature of size; position without basic dimensions to its datums is
  flagged; datum letters referenced exist. T-GDT.
- FD-33 Datum targets (point, line, area). T-GDT.
- FD-34 Frames attach to model geometry and follow edits or read stale, exactly like dimensions. T-ASSOC.

### 3.5 Feature annotations

- FD-40 Hole callouts (LATER-26, extended): simple, counterbore, countersink, counterdrill, tapped; depth or THRU;
  pattern count "4X"; ISO and ASME symbol forms. T-HOLE.
- FD-41 Thread callouts: ISO metric (M8x1.25-6H), unified (1/4-20 UNC-2B), pipe threads where the model supplies them;
  depth of thread and drill. T-THREAD.
- FD-42 Surface texture symbols (Ra/Rz, lay, process allowed/required/forbidden). T-SYM.
- FD-43 Edge condition (ISO 13715) and chamfer/fillet notes; weld symbols are out of scope unless asked. T-SYM.
- FD-44 Center marks and centerlines generated for every hole and cylinder in a view, removable per item. T-VIEW.
- FD-45 Notes with leaders to geometry, numbered general notes block, flag notes. T-ASSOC.

### 3.6 Parts lists, assemblies and revisions

- FD-50 Multi-body and assembly drawings (requires the workholding/assembly model). T-BOM.
- FD-51 Parts list table (item, quantity, part number, description, material) driven by the assembly; balloons carry
  item numbers from the table; renumbering one renumbers the other. T-BOM.
- FD-52 Revision table with zones and revision clouds; title block revision follows the table. T-TITLE.
- FD-53 Sheet sizes A4-A0 and A-E with zone grid labels. T-TITLE.

### 3.7 Output

- FD-60 PDF: vector, true scale at 100% print, embedded font or outlined text, line weights per FD-02. T-EXPORT.
- FD-61 DXF: layers per role, line types per FD-02, dimensions as native DIMENSION entities when the reader supports
  them (fallback exploded geometry, chosen by the operator), text as TEXT/MTEXT. T-EXPORT.
- FD-62 Print sheet, and image (PNG) for sharing. T-EXPORT.

## 4. Capability comparison (recon)

Per the release naming ruling (owner 10-16: no commercial software named in our software, docs or git notes), the
products are grouped and not named. Rows come from each group's public documentation and product pages as known on
2026-11-26; this recon was not hands-on. Hands-on confirmation of any row that drives a decision belongs in a
per-product research folder outside the repo (owner 11-10/11-13 research separation ruling), never here.

- Group A: mainstream desktop parametric mechanical CAD with a dedicated drawing module (the industry baseline).
- Group B: cloud parametric CAD with drawings.
- Group C: integrated hobby/prosumer CAD-CAM with a drawing workspace (our closest peers).
- Group D: open-source parametric CAD drawing module.

Key: Y = standard feature, P = partial or add-on, N = not offered.

| Capability | A | B | C | D | LienCAM today | Print aid | Full drafting |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Standard ortho + iso views, projection choice | Y | Y | Y | Y | Y | Y | Y |
| Detail views | Y | Y | Y | Y | Y | Y | Y |
| Section views (full/half/offset/aligned) | Y | Y | P | Y | N | N | FD-10/11 |
| Auxiliary, broken, partial views | Y | P | P | P | N | N | FD-12..14 |
| Associative dimensions with stale/repair | Y | Y | Y | P | Y | Y | Y |
| Ordinate, chamfer, baseline/chain dims | Y | Y | P | P | N | N | FD-20 |
| Model dimensions inserted into drawing | Y | P | P | P | N | N | FD-25 |
| Auto-arrange / auto-dimension | Y | P | P | N | N | N | FD-24 |
| Tolerances on dims, general tolerance block | Y | Y | Y | P | Y | Y | Y |
| Limits and fits codes | Y | P | P | P | N | N | FD-21 |
| Hole and thread callouts from the model | Y | Y | Y | P | N | LATER-26 | FD-40/41 |
| Cosmetic thread display | Y | Y | Y | P | N | N | FD-16 |
| Center marks / centerlines auto | Y | Y | Y | P | P | P | FD-44 |
| GD&T frames + datums | Y | Y | P | P | N | N | FD-30..34 |
| Surface finish, edge symbols | Y | Y | P | P | N | N | FD-42/43 |
| Balloons attached to geometry | Y | Y | Y | P | N | new row | Y |
| Parts list linked to balloons | Y | Y | Y | P | N | N | FD-51 |
| Revision table | Y | Y | P | P | N | N | FD-52 |
| ISO / ASME standard settings | Y | Y | P | P | N | N | FD-01..05 |
| PDF export | Y | Y | Y | Y | Y | Y | Y |
| DXF/DWG export with native dimensions | Y | Y | P | P | P | P | FD-61 |

Reading: print aid reaches group C's baseline for a single-part shop print except sections and auto centerlines.
Full drafting as specified reaches group B and most of group A for single parts and simple assemblies. Not targeted:
large-assembly drawing performance, sheet metal flat-pattern drawings, weldment cut lists, PMI/model-based definition
(ASME Y14.41). Each is a later owner ask, not part of this spec.

## 5. Reference prints to reproduce (the goal)

We reproduce good example drawings by modeling our own reference parts of the classic training types and drawing
them to the standard. We do not copy published drawings. Each reference has a fixed model in `src/tests/fixtures/drafting/`
(to be added with the first full drafting row) and an expected content list. The owner judges the in-app pictures.

| Ref | Part | Must show |
| --- | --- | --- |
| R1 | Flat plate, 4 tapped holes, 2 dowel holes, counterbore (the print-aid part) | Hole/thread callouts with "4X", centerlines, ordinate or baseline dims from one corner, title block, general tolerance |
| R2 | Turned shaft: steps, keyway, external thread, groove, chamfers | Thread convention, removed section through keyway, chamfer dims, broken view, fit code on bearing seat (H7/g6 style), run-out to datum axis, arc-length and symmetric dimensions on the keyway and a radiused shoulder |
| R3 | Cast/machined housing with internal pocket and bosses | Full, half, offset and aligned sections with hatch, a broken-out section through one boss, hidden lines off in sectioned view, surface texture symbols |
| R4 | Bracket with inclined face and slot | Auxiliary view, partial view and cropped view of the slot end, angle dims, profile tolerance, datum targets |
| R5 | Fixture plate with hole pattern located by GD&T | Datums A/B/C, basic dimensions, position with MMC and diameter zone, flatness on datum A, one frame per characteristic family (form, orientation, location, run-out), a composite frame |
| R6 | Two-part assembly (plate + clamp + screws) | Assembly views, balloons linked to a parts list, exploded or section view, revision table |

R1 is the print-aid acceptance part; R2-R6 are full drafting only.

## 6. Switch-on gate tests (must all pass before full drafting is enabled)

Full drafting ships behind one switch, default off. The switch may only default on when every test below is green on
main, the owner has approved the R1-R6 pictures, and no gate test is skipped. Each test id below becomes a real test
file when its FD row is built (LIENCAM.md rule 4: new coverage in its own file); this list is the contract.

Coverage rule (before -> after: a required capability could be omitted and the gate still pass -> removing any
required capability fails its designated gate). Every FD requirement in section 3 has at least one named case below
with a stated expected result, and each case is written so that an implementation lacking that capability fails it.
The first full drafting row adds a coverage check that lists every FD id, the gate case that proves it, and fails if
an FD id has no case. Cases are enumerated per capability, not per family: "sections" is not one case.

- T-DEFINED (the "fully define" test the owner asked for): for each reference part R1-R6, a checker walks every model
  feature (face, hole, slot, boss, thread) and proves that its size and its location relative to datums or other
  features are determined by the drawing's dimensions, basic dimensions, tolerances and general tolerance, with no
  feature left undefined and no dimension duplicated (over-dimensioned). Output: undefined count = 0, duplicate count
  = 0, per reference. This is the primary gate.
- T-ASSOC: change one driving model dimension and delete one feature on each reference part; every dimension, callout,
  frame, datum, balloon, note leader, section and parts-list row either updates to the new value or reads stale with
  its last value; none silently points at the wrong geometry; undo restores everything. Added cases: FD-25 insert a
  model sketch dimension into R1, edit the model, and the inserted dimension follows (and reads stale when its
  feature is deleted); FD-45 a note leader to an R3 face follows the face after an edit, the numbered general notes
  block keeps its numbers, and a flag note keeps its target.
- T-STD: switch R1 and R5 between ISO and ASME; check projection symbol, arrowheads, text heights >= FD-03 minimums,
  symbol shapes and general-tolerance wording change accordingly, and no compliance wording appears unless all gate
  tests pass. Added case: the ISO general-tolerance block cites ISO 2768-1 and ISO 22081; ISO 2768-2 wording appears
  only when the explicit legacy choice is on, and then the block says "legacy".
- T-LINE: every line class in R1-R6 renders with its standard dash pattern and width ratio on screen, PDF and DXF
  (read back the DXF LTYPE/LAYER tables and PDF dash arrays). Classes checked individually: visible, hidden, center,
  phantom, section, cutting plane, break.
- T-VIEW: each case fails if its view type is missing.
  - FD-12: the auxiliary view of R4 is normal to the picked face within 0.01 deg.
  - FD-13: the broken view of R2 keeps true dimension values across the break.
  - FD-14: the partial view of R4 shows only the picked region and its boundary line; the cropped view of R4 clips
    geometry to the crop outline and a dimension across the crop still reads the true model value.
  - FD-15: tangent edges hidden in ortho views by default; the isometric shading toggle changes the render.
  - FD-44: centerlines exist for every hole/cylinder in R1-R6 views and can be removed per item.
- T-SECT: each section type is its own case on R3 and fails if that type is missing or wrong.
  - Full: cut faces hatched, cutting-plane line labelled to match the view.
  - Half: one side sectioned, centerline split, hidden lines off on the sectioned half.
  - Offset: the stepped cutting plane shows its offsets and hatch is continuous across the step.
  - Aligned: a rotated feature is revolved into the section plane and shown at true radius.
  - Broken-out: a local cut through one boss with a break outline; the rest of the view stays unsectioned.
  - Removed: a section placed away from its parent view, labelled A-A, with the cutting line on the parent.
  - All types: hatch angle and spacing per material class, ribs and shafts cut lengthwise not hatched, and the
    section updates after a model edit.
- T-DIM: each kind is its own case on R1/R2 and shows the value the model measures.
  - Ordinate, chamfer (C1 and 1 x 45 deg forms), baseline and chain groups with automatic spacing.
  - Arc length: dimension on the R2 radiused shoulder equals the model arc length within 0.001 mm.
  - Symmetric/centerline: the R2 keyway width dimension is centered on the shaft axis and reads the model value.
  - Modifiers: spherical, square, depth, all-around each render the correct symbol (string match).
  - Fit codes: limits match ISO 286 table rows for at least H7, g6, k6, P7 at three diameters.
- T-HOLE / T-THREAD: each hole type and thread standard in R1/R2 produces the exact callout text for ISO and ASME
  (string match against a table in the test), with count, depth and THRU; changing the hole updates the callout.
  Thread representation (FD-16): the end view shows the 3/4 circle and the side view the major and minor diameter
  lines in the right line classes.
- T-GDT: R5 frames match the expected frame list exactly (characteristic, zone, modifiers, datum order). One case per
  characteristic: each of the 14 symbols is placed and rendered, with ASME removals (concentricity, symmetry) refused
  under ASME. Composite and stacked frames render in their own cases. The grammar checks in FD-32 flag each of a
  seeded set of wrong frames and accept every correct one; datum letters I/O/Q refused; a datum letter used twice is
  refused. Datum targets (FD-33): point, line and area targets on R4 render with the right symbol and attach to
  their face. Basic dimensions (FD-22) render in their frame.
- T-SYM: surface texture and edge symbols in R3 match expected text and orientation.
- T-BOM: R6 parts list rows equal the assembly's components; every balloon number exists in the list and every row
  has a balloon; renumbering keeps the two equal. Assembly drawing (FD-50): R6 shows each body as its own item with
  the right view set.
- T-TITLE: title block fields per FD-04 present on every reference sheet; revision table and title revision agree.
  Revision clouds attach to their change and the revision table zone matches the grid label (FD-52). Sheet sizes
  A4-A0 and A-E each produce the right frame and zone grid labels (FD-53).
- T-LAYOUT: collisions are decided per annotation component, not by one bounding box per annotation. Components are
  text, arrowhead, leader line, extension line, symbol and frame. The check on R1-R6:
  - Forbidden: any text, symbol or frame overlapping another annotation's text or symbol, the title block, or view
    geometry; a leader line crossing another leader or a dimension text.
  - Allowed (intentional attachment contacts): a leader line ending on its own target geometry, its arrowhead or dot
    touching that target, an extension line touching its feature, and a datum or target symbol touching its own face.
    These are allowed only for the annotation's own target, not for any geometry it happens to cross.
  - Cases: (a) a valid attached hole callout on R1, whose leader terminates on its hole, passes; (b) the same callout
    text moved so the text obscures view geometry fails; (c) a leader that ends on the wrong feature, or crosses an
    unrelated feature on the way, fails; (d) after a T-ASSOC edit that moves the hole, the leader still terminates on
    the hole and the text still clears geometry, or the callout reads stale; (e) no all-overlap exemption exists, so
    a test that swaps in an "ignore every overlap" mode fails.
- T-EXPORT: every annotation in the scene appears in PDF and DXF readback with the same text and position within
  0.1 mm; PDF prints at true scale. Further cases: PDF text is embedded font or outlined and line weights match
  FD-02 (FD-60); DXF native dimensions read back with correct measured values, and the operator-chosen fallback
  produces exploded geometry with the same measured positions (FD-61); the print sheet and the PNG export are
  produced and match the scene size at the stated scale (FD-62).
- Picture review: R1-R6 captured in the New UI at 1680x979 DPR 1 and approved by the owner on a card. The picture is
  the owner's judgment; the tests above are ours.

Print-aid acceptance (now): LATER-26's done-when plus the new leader row's done-when, both on R1, plus T-ASSOC and
T-EXPORT limited to callouts and balloons, plus the T-LAYOUT cases (a) to (d) for the hole callout.

## 7. Order of work if the owner opens full drafting

1. FD-01..05 standards layer and FD-02 line conventions (everything else renders through them).
2. FD-10/11 sections (largest gap against groups A-C).
3. FD-30..34 datums and GD&T with T-DEFINED (the "fully define" capability).
4. FD-20..25 dimension kinds and auto-arrange.
5. FD-42..45 symbols and notes; FD-12..16 remaining views.
6. FD-50..53 assemblies, parts list, revisions (depends on the assembly model).
7. FD-60..62 export upgrades alongside each step, not at the end.

Each step is its own plan row with its gate tests; none is one large rewrite.
