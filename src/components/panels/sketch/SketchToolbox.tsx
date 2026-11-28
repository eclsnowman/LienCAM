import { useText, textFor } from '../../../i18n';
const workbenchText = textFor('sketch-and-model-workbench');
import { ReferenceImage2dInsert } from './ReferenceImage2d';
import { useRef, useState } from 'react';
import { useCamStore } from '../../../store';
import { useUiPrefs } from '../../../store/uiPrefs';
import { useSketcherTool, sketcherTools } from '../../../lib/sketch/sketcher';
import { SketchImportExportWindows } from './SketchImportExportWindows';
import { NumericInput } from '../../ui/NumericInput';
import { unitLabel } from '../../../lib/ui/unitFormat';
import { maxGearRootFillet } from '../../../lib/sketch/tools/gearTool';
import { DEFAULT_PRINT_OPTIONS, PRINT_PAPERS, type SketchPrintOptions } from '../../../lib/sketch/printDrawing';
import type { Sketch } from '../../../lib/sketch/types';
import { bezierJointSummary, conicSelectionSummary } from '../../../lib/sketch/spline';
import { fontPickerOptions, SINGLE_LINE_FONT_VALUE } from '../../../lib/sketch/textOutline';
import '../../common/toolPaletteLayout.css';
// Primary action at the very top of the toolbox (above the solve banner):
// bake the sketch to its geometry layer and return to the previous
// non-sketch mode. Switching modes via the top tabs takes the SAME bake
// path (finish/exit both bake — no surprise data loss); this button is the
// explicit, discoverable way out. An empty sketch finishes by discarding
// its auto-created layer instead (no junk).
// Tool tiles keep their label on one line (WO-1960, Operator): the tile gives up
// its side padding instead, so "Control Spline" fits the 78px column.
const TOOL_BTN_STYLE = { paddingLeft: 0, paddingRight: 0 } as const;
// Fillet radius input (MODIFY section, shown while the fillet tool is
// armed). Same row styling as the grid-spacing input; the value drives
// filletClick via the store and persists for the session.
export function FilletRadiusRow() {
    const workbenchText = useText('sketch-and-model-workbench');
    const radius = useSketcherTool((s) => s.filletRadius);
    const setRadius = sketcherTools.setFilletRadius;
    const displayUnits = useCamStore((s) => s.appSettings.displayUnits);
    return (<div className="sketch-snap-settings">
      <label className="sketch-snap-spacing" data-tooltip={workbenchText('SketchToolbox.filletRadiusAppliedByTheNextFilletClick', { value1: String(unitLabel(displayUnits)) })}>
        <span>{workbenchText('SketchToolbox.filletRadius', { value1: String((unitLabel(displayUnits)) ?? '') })}</span>
        <NumericInput min={0.1} step={0.5} value={radius} onChange={setRadius} units={displayUnits}/>
      </label>
    </div>);
}
// Chamfer setback input (MODIFY section, shown while the chamfer tool is
// armed). Same row styling as the fillet radius input; the value drives
// chamferClick via the store and persists for the session (equal-distance
// chamfer v1: one setback applied to both legs).
export function ChamferSetbackRow() {
    const workbenchText = useText('sketch-and-model-workbench');
    const setback = useSketcherTool((s) => s.chamferSetback);
    const setSetback = sketcherTools.setChamferSetback;
    const displayUnits = useCamStore((s) => s.appSettings.displayUnits);
    return (<div className="sketch-snap-settings">
      <label className="sketch-snap-spacing" data-tooltip={workbenchText('SketchToolbox.chamferSetbackAppliedEquallyToBothLegsByThe', { value1: String(unitLabel(displayUnits)) })}>
        <span>{workbenchText('SketchToolbox.chamferSetback', { value1: String((unitLabel(displayUnits)) ?? '') })}</span>
        <NumericInput min={0.1} step={0.5} value={setback} onChange={setSetback} units={displayUnits}/>
      </label>
    </div>);
}
// Offset distance input (MODIFY section, shown while the offset tool is
// armed). Live: editing it while a chain is selected updates the preview
// (the viewport reads the store value per cursor move).
export function OffsetDistanceRow() {
    const workbenchText = useText('sketch-and-model-workbench');
    const distance = useSketcherTool((s) => s.offsetDistance);
    const setDistance = sketcherTools.setOffsetDistance;
    const displayUnits = useCamStore((s) => s.appSettings.displayUnits);
    return (<div className="sketch-snap-settings">
      <label className="sketch-snap-spacing" data-tooltip={workbenchText('SketchToolbox.offsetDistanceTheCursorSidePicksTheOffsetSide', { value1: String(unitLabel(displayUnits)) })}>
        <span>{workbenchText('SketchToolbox.offsetDistance', { value1: String((unitLabel(displayUnits)) ?? '') })}</span>
        <NumericInput min={0.1} step={0.5} value={distance} onChange={setDistance} units={displayUnits}/>
      </label>
    </div>);
}
// Polygon side count (CREATE section, shown while the polygon tool is
// armed). Default 6, min 3; the value drives both the live preview and
// the committed entity/constraint set.
//
// EXPORTED (WO-1472): WorkbenchToolRail.tsx renders this SAME row for its
// own copy of the polygon tool -- both rails arm the polygon tool through
// the same useSketcherTool/sketcherTools engine, so one row definition
// serves both hosts with no host-specific props.
export function GearRow() {
    const workbenchText = useText('sketch-and-model-workbench');
    const p = useSketcherTool((s) => s.gearParams);
    return (<div className="sketch-snap-settings" data-testid="gear-row">
      <label className="sketch-snap-spacing">
        <span>{workbenchText('SketchToolbox.teeth')}</span>
        <NumericInput ariaLabel={workbenchText('SketchToolbox.gearTeeth')} min={6} max={200} step={1} value={p.teeth} onChange={(teeth) => sketcherTools.setGearParams({ teeth })}/>
      </label>
      <label className="sketch-snap-spacing">
        <span>{workbenchText('SketchToolbox.moduleMm')}</span>
        <NumericInput ariaLabel={workbenchText('SketchToolbox.gearModule')} min={0.01} max={100} step={0.1} value={p.module} onChange={(module) => sketcherTools.setGearParams({ module })}/>
      </label>
      <label className="sketch-snap-spacing">
        <span>{workbenchText('SketchToolbox.pressureAngle')}</span>
        <select aria-label={workbenchText('SketchToolbox.gearPressureAngle')} value={p.pressureAngle} onChange={(e) => sketcherTools.setGearParams({ pressureAngle: Number(e.target.value) as 14.5 | 20 | 25 })}>
          <option value={14.5}>{workbenchText('SketchToolbox.145Deg')}</option>
          <option value={20}>{workbenchText('SketchToolbox.20Deg')}</option>
          <option value={25}>{workbenchText('SketchToolbox.25Deg')}</option>
        </select>
      </label>
      <label className="sketch-snap-spacing">
        <span>{workbenchText('SketchToolbox.rootFilletMm')}</span>
        <NumericInput ariaLabel={workbenchText('SketchToolbox.gearRootFillet')} min={0} max={maxGearRootFillet(p)} step={0.1} value={p.rootFillet} onChange={(rootFillet) => sketcherTools.setGearParams({ rootFillet })}/>
      </label>
    </div>);
}
export function PolygonSidesRow() {
    const workbenchText = useText('sketch-and-model-workbench');
    const sides = useSketcherTool((s) => s.polygonSides);
    const mode = useSketcherTool((s) => s.polygonMode);
    const setSides = sketcherTools.setPolygonSides;
    return (<div className="sketch-snap-settings">
      <label className="sketch-snap-spacing" data-tooltip={workbenchText('SketchToolbox.polygonSides3ClickCenterThenAVertex')}>
        <span>{workbenchText('SketchToolbox.sides')}</span>
        <NumericInput min={3} step={1} value={sides} onChange={(v) => setSides(Math.round(v))}/>
      </label>
      <label className="sketch-snap-spacing" data-tooltip={workbenchText('SketchToolbox.inscribedClickAVertexCircumscribedClickASideMidpoint')}>
        <span>{workbenchText('SketchToolbox.mode')}</span>
        <select data-testid="polygon-mode" value={mode} onChange={(event) => sketcherTools.setPolygonMode(event.target.value as 'inscribed' | 'circumscribed')}>
          <option value="inscribed">{workbenchText('SketchToolbox.inscribed')}</option>
          <option value="circumscribed">{workbenchText('SketchToolbox.circumscribed')}</option>
        </select>
      </label>
    </div>);
}
// Single-line TEXT string + cap height (CREATE section, shown while the text
// tool is armed). Placement is WYSIWYG: a click commits an EMPTY text entity
// and opens the in-canvas editor on it (toolController.ts) — no cursor ghost,
// no string threaded to placement. So the string field itself stays hidden
// until a placed entity is actually being edited (sketchTextEditId set);
// height/rotation/style/mirror/letter-spacing stay live pre-placement since
// the committed entity does honor those as session defaults. Editing the
// inputs never fires a single-key shortcut (the focus guard treats INPUT as
// a typing target).
export function TextInputRow() {
    const workbenchText = useText('sketch-and-model-workbench');
    const value = useCamStore((s) => s.sketchTextValue);
    const setValue = useCamStore((s) => s.setSketchTextValue);
    const height = useCamStore((s) => s.sketchTextHeight);
    const setHeight = useCamStore((s) => s.setSketchTextHeight);
    const style = useCamStore((s) => s.sketchTextStyle);
    const rotationDeg = useCamStore((s) => s.sketchTextRotationDeg);
    const setRotation = useCamStore((s) => s.setSketchTextRotation);
    const mirrored = useCamStore((s) => s.sketchTextMirrored);
    const setMirrored = useCamStore((s) => s.setSketchTextMirrored);
    const letterSpacing = useCamStore((s) => s.sketchTextLetterSpacing);
    const setLetterSpacing = useCamStore((s) => s.setSketchTextLetterSpacing);
    const editing = useCamStore((s) => s.sketchTextEditId != null);
    const editId = useCamStore((s) => s.sketchTextEditId);
    // WO-1488: a fresh placement vs a double-click edit of existing text. Esc
    // behaves differently for each, so the hint below must be keyed off it.
    const editIsNew = useCamStore((s) => s.sketchTextEditIsNew);
    const commitEdit = useCamStore((s) => s.commitSketchTextEdit);
    const displayUnits = useCamStore((s) => s.appSettings.displayUnits);
    // Text-on-path binding (only meaningful while editing a placed text).
    const pathId = useCamStore((s) => s.sketchTextPathId);
    const pathOffset = useCamStore((s) => s.sketchTextPathOffsetMm);
    const pathFlip = useCamStore((s) => s.sketchTextPathFlip);
    const picking = useCamStore((s) => s.sketchPickPathForTextId != null);
    const beginPickPath = useCamStore((s) => s.beginPickTextPath);
    const cancelPickPath = useCamStore((s) => s.cancelPickTextPath);
    const unbindPath = useCamStore((s) => s.unbindSketchTextPath);
    const setPathOffset = useCamStore((s) => s.setSketchTextPathOffset);
    const setPathFlip = useCamStore((s) => s.setSketchTextPathFlip);
    const fontFamily = useCamStore((s) => s.sketchTextFontFamily);
    const setFont = useCamStore((s) => s.setSketchTextFont);
    const importFont = useCamStore((s) => s.importSketchFont);
    // Re-derive the picker options when the imported set changes (the list itself
    // lives in the font registry; importedFonts is the reactive trigger).
    const importedFonts = useCamStore((s) => s.importedFonts);
    const options = fontPickerOptions();
    void importedFonts; // subscription only — options are read from the registry
    // The unified picker's current value: single-line -> the sentinel; outline ->
    // the selected family. One dropdown, always visible, no hidden style toggle.
    const fontValue = style === 'single-line' ? SINGLE_LINE_FONT_VALUE : fontFamily;
    const fileInputRef = useRef<HTMLInputElement>(null);
    return (<div className="sketch-snap-settings"
    // While editing a placed text, Enter finalizes the live edit (matches
    // the click-away commit); the field values already applied in place.
    onKeyDown={editing ? (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                commitEdit();
                (document.activeElement as HTMLElement | null)?.blur?.();
            }
        } : undefined}>
      {editing && (<div className="sketch-snap-spacing" style={{ opacity: 0.75 }}>
          <span data-testid="sketch-text-edit-hint">
            {editIsNew
                ? value.trim().length > 0
                    // A fresh placement with typed work survives Escape (it commits
                    // instead of cancelling), so say so.
                    ? workbenchText('SketchToolbox.placingNewTextEnterToFinishEscToKeep')
                    // A fresh, still-empty placement is removed by Escape.
                    : workbenchText('SketchToolbox.placingNewTextEnterToFinishEscToDiscard')
                // Editing existing text: Escape restores its pre-edit value.
                : workbenchText('SketchToolbox.editingPlacedTextEnterToFinishEscToRevert')}
          </span>
        </div>)}
      {editing && (<label className="sketch-snap-spacing" data-tooltip={workbenchText('SketchToolbox.textToEngravePlacedLeftToRightFromThe')}>
          <span>{workbenchText('SketchToolbox.text')}</span>
          <input type="text" value={value} onChange={(e) => setValue(e.target.value)} spellCheck={false} style={{ flex: 1, minWidth: 0 }}/>
        </label>)}
      <label className="sketch-snap-spacing" data-tooltip={workbenchText('SketchToolbox.capHeightOfTheEngravedText', { value1: String(unitLabel(displayUnits)) })}>
        <span>{workbenchText('SketchToolbox.height', { value1: String((unitLabel(displayUnits)) ?? '') })}</span>
        <NumericInput min={0.1} step={0.5} value={height} onChange={setHeight} units={displayUnits}/>
      </label>
      <label className="sketch-snap-spacing" data-tooltip={workbenchText('SketchToolbox.baselineAngleInDegreesCCW0HorizontalTheGhost')}>
        <span>{workbenchText('SketchToolbox.angleDeg')}</span>
        <NumericInput step={15} value={rotationDeg} onChange={setRotation}/>
      </label>
      {/* LETTER SPACING (tracking): absolute mm added between glyphs. Negative
            tightens, positive widens; 0 = the font's natural spacing. Threads
            through the ONE local layout, so render, bake, pick and alignment all
            inherit it. Session default for the next placement + live patch of an
            open edit, like height/angle. */}
      <label className="sketch-snap-spacing" data-tooltip={workbenchText('SketchToolbox.letterSpacingTrackingInMmAddedBetweenGlyphsNegative')}>
        <span>{workbenchText('SketchToolbox.letterSpacingMm')}</span>
        <NumericInput step={0.1} value={letterSpacing} onChange={setLetterSpacing}/>
      </label>
      {/* MIRROR (flip-TEXT, spec T5b): mirror-image the glyphs in place --
            reads reversed, same span. Lives HERE with font/height because it
            applies to FREE text too (the on-path anchor pill carries the same
            toggle for text on a curve, next to flip-SIDE). Session default for
            the next placement + live patch of an open edit, like height. */}
      <label className="sketch-snap-spacing" data-tooltip={workbenchText('SketchToolbox.mirrorTheGlyphsReadsReversedSamePositionIndependentOf')}>
        <span>{workbenchText('SketchToolbox.mirror')}</span>
        <button type="button" className={`sketch-header-toggle${mirrored ? ' sketch-header-toggle-on' : ''}`} aria-pressed={mirrored} onClick={() => setMirrored(!mirrored)}>
          {mirrored ? workbenchText('SketchToolbox.mirrored') : workbenchText('SketchToolbox.normal')}
        </button>
      </label>
      {/* UNIFIED FONT PICKER (always visible while the text tool is armed or a
            placed text is being edited). One dropdown lists the single-line
            Hershey/engrave face FIRST, then every outline family. Selecting an
            entry sets BOTH the style and the family in one action (store
            .setSketchTextFont) - the user never has to discover an "outline"
            toggle to see the font options. The Import button sits next to it;
            imported faces are outline and appear at the bottom of the list. */}
      <label className="sketch-snap-spacing" data-tooltip={workbenchText('SketchToolbox.pickAFontHersheySingleLineEngraveCutsOpen')
            + workbenchText('SketchToolbox.strokesWithTheToolTipEveryOtherFaceIs')
            + workbenchText('SketchToolbox.filledGlyphContoursHolesYouCanPocketOrContour')}>
        <span>{workbenchText('SketchToolbox.font')}</span>
        <select value={fontValue} onChange={(e) => setFont(e.target.value)} style={{ flex: 1, minWidth: 0 }}>
          {options.map((o) => (<option key={o.value} value={o.value}>{o.label}</option>))}
        </select>
      </label>
      <label className="sketch-snap-spacing" data-tooltip={workbenchText('SketchToolbox.importATtfOtfTypefaceJsonFontConvertedIn')}>
        <span>{workbenchText('SketchToolbox.addFont')}</span>
        <button type="button" className="sketch-header-toggle" onClick={() => fileInputRef.current?.click()}>
          {workbenchText('SketchToolbox.importFont')}</button>
        <input ref={fileInputRef} type="file" accept=".ttf,.otf,.json" style={{ display: 'none' }} onChange={(e) => {
            const file = e.target.files?.[0];
            if (file)
                void importFont(file);
            e.target.value = ''; // allow re-picking the same file
        }}/>
      </label>
      {/* TEXT-ON-PATH: attach the placed text to a curve so it follows it. Only
            offered while editing a placed text (you attach after placement, like
            standard parametric CAD). Not bound -> Attach; bound -> Detach + offset +
            flip. The Attach button enters a pick mode; the next canvas click on a
            curve binds it (status hint shown), Esc cancels. */}
      {editing && (
        // WO-1501: an implicit <label> here wrapped TWO unrelated buttons; a
        // label with no single control hands its whole computed name to every
        // focusable descendant. It is a caption, not a control label -> a plain
        // <div>, so each button keeps its own accessible name.
        <div className="sketch-snap-spacing" data-tooltip={workbenchText('SketchToolbox.attachThisTextToACurveLineArcCircle')}>
          <span>{workbenchText('SketchToolbox.onPath')}</span>
          {pathId == null ? (<button type="button" className={`sketch-header-toggle${picking ? ' sketch-header-toggle-on' : ''}`} onClick={() => (picking ? cancelPickPath() : editId && beginPickPath(editId))}>
              {picking ? workbenchText('SketchToolbox.clickACurveEsc') : workbenchText('SketchToolbox.attachToPath')}
            </button>) : (<span style={{ display: 'flex', gap: 4, flex: 1, minWidth: 0 }}>
              <button type="button" className="sketch-header-toggle" onClick={() => editId && unbindPath(editId)}>
                {workbenchText('SketchToolbox.detach')}</button>
              <button type="button" className={`sketch-header-toggle${pathFlip ? ' sketch-header-toggle-on' : ''}`} aria-pressed={pathFlip} data-tooltip={workbenchText('SketchToolbox.flipTheTextToTheOtherSideOfThe')} onClick={() => setPathFlip(!pathFlip)}>
                {workbenchText('SketchToolbox.flipSide')}</button>
            </span>)}
        </div>)}
      {/* POSITION ALONG PATH: exact numeric position (arc-length from the
            path start). Live — the text re-flows as it changes (render/bake
            re-warp). Setting it forces align FREE (setSketchTextPathOffset:
            under L/C/R the value would be silently ignored -- ADR-0003);
            sliding/aligning lives on the on-canvas anchor pill (spec T2: the
            range slider DIED). Shown whenever a text-on-path is being edited
            (attach flow OR born-on-path flow). */}
      {editing && pathId != null && (<label className="sketch-snap-spacing" data-tooltip={workbenchText('SketchToolbox.exactPositionAlongThePathOfArcLengthFrom', { value1: String(unitLabel(displayUnits)) })}>
          <span>{workbenchText('SketchToolbox.positionAlongPath', { value1: String((unitLabel(displayUnits)) ?? '') })}</span>
          <NumericInput step={0.5} value={pathOffset} onChange={setPathOffset} units={displayUnits}/>
        </label>)}
    </div>);
}
// WO-1860: a DXF or SVG file lands as editable entities in THIS sketch (no CAM
// layer, no separate lift step) -- always visible in CREATE, not tied to any
// armed tool (it is a one-shot file action, same shape as TextInputRow's "Add
// font" button below). sketcherTools.importFileIntoSketch is host-neutral, so
// this same handler is what WorkbenchToolRail.tsx wires for the other host.
//
// EXPORTED (WO-1860, same convention as PolygonSidesRow / WO-1472):
// WorkbenchToolRail.tsx renders this SAME row -- both rails arm the shared
// sketcherTools engine, so one row definition serves both hosts.
export function ImportIntoSketchRow({ sketchName = textFor('sketch-and-model-workbench')('SketchToolbox.sketch'), referenceImageImport = false }: {
    sketchName?: string;
    referenceImageImport?: boolean;
}) {
    const workbenchText = useText('sketch-and-model-workbench');
    const fileInputRef = useRef<HTMLInputElement>(null);
    // Keep options in the host row: closing either window must not reset them.
    const [window, setWindow] = useState<'import' | 'export' | null>(null);
    const [printOptions, setPrintOptions] = useState<SketchPrintOptions>(DEFAULT_PRINT_OPTIONS);
    // WO-1904: both hosts read the remembered Settings > DXF import choice.
    const keepOrigin = useUiPrefs((s) => s.dxfKeepOrigin);
    const [traceWidthMm, setTraceWidthMm] = useState(100);
    const [traceThreshold, setTraceThreshold] = useState(128);
    return (<div className="sketch-snap-settings">
      <div className="sketch-import-export-row">
        <button type="button" className="sketch-header-toggle" data-testid="cam-sketch-import-into-sketch" onClick={() => setWindow('import')}>
          {workbenchText('SketchToolbox.import')}</button>
        <button type="button" className="sketch-header-toggle" data-testid="sketch-export-print-open" onClick={() => setWindow('export')}>
          {workbenchText('SketchToolbox.exportPrint')}</button>
      </div>
      <SketchImportExportWindows window={window} onClose={() => setWindow(null)} importControls={<>
          {referenceImageImport && <ReferenceImage2dInsert onInserted={() => setWindow(null)}/>}
          <button type="button" className="modal-btn modal-btn-primary" data-tooltip={workbenchText('SketchToolbox.importADXFOrSVGFileOrTraceA')} onClick={() => fileInputRef.current?.click()}>{workbenchText('SketchToolbox.chooseDXFSVGPNGJPG')}</button>
          <input ref={fileInputRef} type="file" accept=".dxf,.svg,.png,.jpg,.jpeg" data-testid="cam-sketch-import-into-sketch-input" style={{ display: 'none' }} onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) {
                    void sketcherTools.importFileIntoSketch(file, { keepOrigin, traceWidthMm, traceThreshold });
                    setWindow(null);
                }
                e.target.value = ''; // allow re-picking the same file
            }}/>
          <p className="sketch-import-picture-note">{workbenchText('SketchToolbox.pictureChoicesApplyToPNGJPGPictures')}</p>
      <label className="sketch-snap-spacing" data-tooltip={workbenchText('SketchToolbox.pictureImportHowWideTheTracedPictureIsIn')}>
        <span>{workbenchText('SketchToolbox.pictureWidthMm')}</span>
        <input type="number" min={1} step={1} value={traceWidthMm} data-testid="cam-sketch-trace-width" onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v) && v > 0)
                    setTraceWidthMm(v);
            }}/>
      </label>
      <label className="sketch-snap-spacing" data-tooltip={workbenchText('SketchToolbox.pictureImportPixelsDarkerThanThis0BlackTo')}>
        <span>{workbenchText('SketchToolbox.pictureThreshold')}</span>
        <input type="number" min={1} max={254} step={1} value={traceThreshold} data-testid="cam-sketch-trace-threshold" onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v) && v >= 1 && v <= 254)
                    setTraceThreshold(v);
            }}/>
      </label>
        </>} exportControls={<>
      <label className="sketch-snap-spacing">
        <span>{workbenchText('SketchToolbox.paper')}</span>
        <select aria-label={workbenchText('SketchToolbox.printPaper')} value={printOptions.paper} style={{ flex: 1, minWidth: 0 }} onChange={(e) => setPrintOptions({ ...printOptions, paper: e.target.value as SketchPrintOptions['paper'] })}>
          {Object.keys(PRINT_PAPERS).map((paper) => <option key={paper} value={paper}>{paper}</option>)}
        </select>
      </label>
      <label className="sketch-snap-spacing">
        <span>{workbenchText('SketchToolbox.orientation')}</span>
        <select aria-label={workbenchText('SketchToolbox.printOrientation')} value={printOptions.orientation} style={{ flex: 1, minWidth: 0 }} onChange={(e) => setPrintOptions({ ...printOptions, orientation: e.target.value as SketchPrintOptions['orientation'] })}>
          <option value="portrait">{workbenchText('SketchToolbox.portrait')}</option><option value="landscape">{workbenchText('SketchToolbox.landscape')}</option>
        </select>
      </label>
      <label className="sketch-snap-spacing">
        <span>{workbenchText('SketchToolbox.scale')}</span>
        <select aria-label={workbenchText('SketchToolbox.printScale')} value={printOptions.scale} style={{ flex: 1, minWidth: 0 }} onChange={(e) => setPrintOptions({ ...printOptions, scale: e.target.value as SketchPrintOptions['scale'] })}>
          <option value="actual">{workbenchText('SketchToolbox.actualSize11')}</option><option value="fit">{workbenchText('SketchToolbox.fitToPage')}</option>
        </select>
      </label>
      <div className="sketch-snap-spacing">
        <button type="button" className="modal-btn modal-btn-primary" data-testid="sketch-export-svg" data-tooltip={workbenchText('SketchToolbox.saveThisSketchAsAnSVGInMillimetresPrint')} onClick={() => { void sketcherTools.exportSketchSvg(sketchName); }}>
          {workbenchText('SketchToolbox.exportSVG')}</button>
        <button type="button" className="modal-btn modal-btn-primary" data-testid="sketch-print" data-tooltip={workbenchText('SketchToolbox.printThisSketchUsingTheChosenPaperAndScale')} onClick={() => sketcherTools.printSketch(sketchName, printOptions)}>
          {workbenchText('SketchToolbox.print')}</button>
      </div>
        </>}/>
    </div>);
}
/** WO-1862: the bezier JOINT row. Appears in MODIFY while the selection holds a bezier with at
 *  least two segments: Smooth keeps each joint's two handles collinear (the curve stays tangent
 *  across it through later handle drags), Corner lets them move independently. Both hosts render
 *  this one row; both buttons run the shared engine action. */
export function BezierJointRow({ sketch, selectedIds }: {
    sketch: Sketch | null;
    selectedIds: readonly string[];
}) {
    const workbenchText = useText('sketch-and-model-workbench');
    const found = sketch ? bezierJointSummary(sketch.entities, selectedIds) : null;
    if (!found)
        return null;
    const what = workbenchText('SketchToolbox.bezierJoint', { joints: String(found.joints), value2: String(found.joints === 1 ? '' : 's') });
    return (<div className="sketch-snap-settings" data-testid="sketch-bezier-joint-row">
      <span className="sketch-snap-spacing">{workbenchText('SketchToolbox.bezierJoints')}</span>
      <button type="button" className={`sketch-tool-btn${found.allSmooth ? ' sketch-tool-btn-active' : ''}`} style={TOOL_BTN_STYLE} data-testid="sketch-bezier-joint-smooth" aria-pressed={found.allSmooth} data-tooltip={workbenchText('SketchToolbox.makeSmoothTheHandlesStayInLineTheCurve', { what: String(what) })} onClick={() => sketcherTools.setBezierJointsSmooth(true)}>
        <span>{workbenchText('SketchToolbox.smooth')}</span>
      </button>
      <button type="button" className="sketch-tool-btn" style={TOOL_BTN_STYLE} data-testid="sketch-bezier-joint-corner" data-tooltip={workbenchText('SketchToolbox.makeCornersEachHandleMovesOnItsOwn', { what: String(what) })} onClick={() => sketcherTools.setBezierJointsSmooth(false)}>
        <span>{workbenchText('SketchToolbox.corner')}</span>
      </button>
    </div>);
}
const CONIC_RHO_TIP = workbenchText('SketchToolbox.conicRho0To105IsA');
/** WO-1863: the conic tool's rho (CREATE, shown while the conic tool is armed). The next conic
 *  arc is drawn at it; a conic being placed reshapes at once. Out-of-range values are drawn at the
 *  nearest drawable rho (console line, no notice). Both hosts render this one row. */
export function ConicDrawRhoRow() {
    const workbenchText = useText('sketch-and-model-workbench');
    const chain = useSketcherTool((s) => s.chain);
    const [, setVersion] = useState(0);
    const rho = chain?.kind === 'conic' ? chain.rho : sketcherTools.conicDrawRhoValue();
    return (<div className="sketch-snap-settings" data-testid="sketch-conic-draw-rho-row">
      <label className="sketch-snap-spacing" data-tooltip={CONIC_RHO_TIP}>
        <span>{workbenchText('SketchToolbox.rho')}</span>
        <NumericInput step={0.05} value={rho} ariaLabel={workbenchText('SketchToolbox.conicRho')} onChange={(v) => { sketcherTools.setConicDrawRho(v); setVersion((k) => k + 1); }}/>
      </label>
    </div>);
}
/** WO-1863: the rho of the selected conic arcs (MODIFY, shown while the selection holds one).
 *  Editing it reshapes each selected conic in place -- start, apex and end unmoved -- as one undo
 *  step. Both hosts render this one row. */
export function ConicRhoRow({ sketch, selectedIds }: {
    sketch: Sketch | null;
    selectedIds: readonly string[];
}) {
    const workbenchText = useText('sketch-and-model-workbench');
    const found = sketch ? conicSelectionSummary(sketch.entities, selectedIds) : null;
    if (!found)
        return null;
    const what = workbenchText('SketchToolbox.conicArc2', { length: String(found.entityIds.length), value2: String(found.entityIds.length === 1 ? '' : 's') });
    return (<div className="sketch-snap-settings" data-testid="sketch-conic-rho-row">
      <label className="sketch-snap-spacing" data-tooltip={workbenchText('SketchToolbox.sets', { CONIC_RHO_TIP: String(CONIC_RHO_TIP), what: String(what) })}>
        <span>{found.mixed ? workbenchText('SketchToolbox.rhoMixed') : workbenchText('SketchToolbox.rho')}</span>
        <NumericInput step={0.05} value={found.rho} ariaLabel={workbenchText('SketchToolbox.selectedConicRho')} onChange={(v) => sketcherTools.setSelectedConicsRho(v)}/>
      </label>
    </div>);
}
// Spline "Close loop" toggle (CREATE section, shown while either spline tool
// is armed -- through-point or control-point, WO-1861). Off = OPEN curve (default, unchanged behavior); on = the curve
// wraps back to its first through-point. Drives both the live preview and the
// committed entity's `closed` flag.
export function SplineClosedRow() {
    const workbenchText = useText('sketch-and-model-workbench');
    const closed = useSketcherTool((s) => s.splineClosed);
    const setClosed = sketcherTools.setSplineClosed;
    return (<div className="sketch-snap-settings">
      <label className="sketch-snap-spacing" data-tooltip={workbenchText('SketchToolbox.closeLoopWrapTheSplineBackToItsFirst')}>
        <span>{workbenchText('SketchToolbox.closeLoop')}</span>
        <button type="button" className={`sketch-header-toggle${closed ? ' sketch-header-toggle-on' : ''}`} aria-pressed={closed} onClick={() => setClosed(!closed)}>
          {closed ? workbenchText('SketchToolbox.closed') : workbenchText('SketchToolbox.open')}
        </button>
      </label>
    </div>);
}
// Rotated (free-angle) rectangle toggle, shown while a rectangle tool is
// armed. Surfaces the otherwise hidden Tab shortcut (toggleSketchRectRotated)
// as a discoverable button + hint. Reads the live rotated flag off the rect
// chain so it stays in sync whether the user clicked here or pressed Tab.
export function RectRotatedRow() {
    const workbenchText = useText('sketch-and-model-workbench');
    const rotated = useSketcherTool((s) => s.chain?.kind === 'rect' ? s.chain.rotated === true : false);
    const toggle = sketcherTools.toggleRectRotated;
    return (<div className="sketch-snap-settings">
      <label className="sketch-snap-spacing" data-tooltip={workbenchText('SketchToolbox.rotatedRectangleDrawAtAnyAngle3ClicksCorner')}>
        <span>{workbenchText('SketchToolbox.rotatedTab')}</span>
        <button type="button" className={`sketch-header-toggle${rotated ? ' sketch-header-toggle-on' : ''}`} aria-pressed={rotated} onClick={() => toggle()}>
          {rotated ? workbenchText('SketchToolbox.angled') : workbenchText('SketchToolbox.axis')}
        </button>
      </label>
    </div>);
}
// Linear pattern count (MODIFY section, shown while the tool is armed).
// The step vector comes from two clicks in the viewport.
export function LinearPatternRow() {
    const workbenchText = useText('sketch-and-model-workbench');
    const count = useSketcherTool((s) => s.linearPatternCount);
    const setCount = sketcherTools.setLinearPatternCount;
    return (<div className="sketch-snap-settings">
      <label className="sketch-snap-spacing" data-tooltip={workbenchText('SketchToolbox.instanceCount2TwoClicksDefineTheStepVector')}>
        <span>{workbenchText('SketchToolbox.instances')}</span>
        <NumericInput min={2} step={1} value={count} onChange={(v) => setCount(Math.round(v))}/>
      </label>
    </div>);
}
// Circular pattern count + per-step angle. Changing the count resets the
// angle to 360/count (full circle); the angle input then overrides it.
export function CircularPatternRow() {
    const workbenchText = useText('sketch-and-model-workbench');
    const count = useSketcherTool((s) => s.circularPatternCount);
    const angle = useSketcherTool((s) => s.circularPatternAngleDeg);
    const setCount = sketcherTools.setCircularPatternCount;
    const setAngle = sketcherTools.setCircularPatternAngle;
    return (<div className="sketch-snap-settings">
      <label className="sketch-snap-spacing" data-tooltip={workbenchText('SketchToolbox.instanceCount2AClickPlacesTheRotationCenter')}>
        <span>{workbenchText('SketchToolbox.instances')}</span>
        <NumericInput min={2} step={1} value={count} onChange={(v) => setCount(Math.round(v))}/>
      </label>
      <label className="sketch-snap-spacing" data-tooltip={workbenchText('SketchToolbox.perStepAngleDegCountChangesResetThisTo')}>
        <span>{workbenchText('SketchToolbox.stepAngle')}</span>
        <NumericInput step={5} value={angle} onChange={(v) => { if (v !== 0)
        setAngle(v); }}/>
      </label>
    </div>);
}
