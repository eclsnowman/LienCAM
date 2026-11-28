// Order A (the owner's tryout of ui/m2, 11-03): the Relief settings in the New UI's Properties card as
// one kit card. Sections (Height map, Picture, Adjust, Height, Step-downs, Place), each with a
// summary that shows open or folded; a row is a label and one control, the unit inside the field.
// The old page keeps its docked palette (ReliefPanel).

import { useCallback, useEffect, useMemo, useRef } from 'react'
import { Button, Card, NumberField, PropRow, Section, Segmented, Select, Toggle } from '../../kit'
import type { Availability } from '../../../commands/types'
import { useText } from '../../../i18n'
import { useToolPaletteLayout } from '../../common/useToolPaletteLayout'
import { EDGE_SMOOTH_ON, greyOf, GREY_CHANNELS, histogram, MANUAL_PICTURE_ADJUST, type GreyChannel, type PictureAdjust } from '../../../relief/adjust'
import { DEFAULT_STEPS, picturePitchMm, reliefStyleOf, reliefStyleSettings, type ReliefStyle, type StepDowns } from '../../../relief/reliefHeights'
import { currentAdjust, useReliefStore, type ReliefMapView } from './reliefStore'
import { drawHistogram, drawReliefMap, drawReliefSection, drawThumbnail } from './reliefMap'
import type { ReliefSession } from './useReliefSession'
import { trimmedPlaces, trimmedText } from '../cardNumbers'
import { reliefDepthHandleSpecs } from '../inview/handleSpec'
import { usePublishRunningCard } from '../runtime/runningCard'
import './relief.css'

const MAP_SIZE = 260
const R = (key: string): Availability => ({ ready: false, reason: `sketch-and-model-workbench:ReliefCard.${key}` })
const round = (x: number, decimals: number) => { const f = 10 ** decimals; return Math.round(x * f) / f }
const isManualDefault = (a: PictureAdjust | undefined) =>
  a === undefined || (Object.keys(MANUAL_PICTURE_ADJUST) as Array<keyof PictureAdjust>).every((k) => a[k] === MANUAL_PICTURE_ADJUST[k])

function useWords() {
  const t = useText('sketch-and-model-workbench')
  return {
    c: (key: string, vars?: Record<string, string | number>) => String(t(`ReliefCard.${key}` as never, vars as never)),
    p: (key: string, vars?: Record<string, string | number>) => String(t(`ReliefPanel.${key}` as never, vars as never)),
  }
}

export function ReliefCard({ session }: { session: ReliefSession }) {
  const { c, p } = useWords()
  const name = useReliefStore((s) => s.name)
  const editing = useReliefStore((s) => s.featureId !== null)
  const target = useReliefStore((s) => s.target)
  const image = useReliefStore((s) => s.image)
  const picture = useReliefStore((s) => s.picture)
  const settings = useReliefStore((s) => s.settings)
  const notice = useReliefStore((s) => s.notice)
  const status = useReliefStore((s) => s.status)
  const autoLine = useReliefStore((s) => s.autoLine)
  const applying = useReliefStore((s) => s.applying)
  const set = useReliefStore.getState().setSettings
  const layout = useToolPaletteLayout('relief-palette')
  const fold = (id: string) => ({ open: !layout.isCollapsed(id), onToggle: (o: boolean) => layout.toggleSection(id, !o), testId: `relief-group-${id}` })
  const help = (label: string, text: string) => ({ text, label: c('helpOn', { label }) })
  const thumbRef = useCallback((canvas: HTMLCanvasElement | null) => {
    if (canvas !== null && picture !== null) drawThumbnail(canvas, picture)
  }, [picture])

  // Rule 11: Apply names what blocks it and what to do
  const applyBlocked: Availability | undefined = applying ? R('busyApplying')
    : picture === null || settings === null ? R('needPicture')
      : target === null ? R('needFace') : undefined
  const styles: Array<{ value: ReliefStyle; label: string }> = [
    { value: 'raise', label: p('raise') }, { value: 'emboss', label: p('emboss') }, { value: 'engrave', label: p('engrave') },
  ]
  const mm = (v: number) => trimmedText('length', v)
  // In-view (audit #7): the depth as an arrow on the face with its box beside the grip, the same value
  // as the Depth field below. Published as a running card of its own kind: the Model port's feature
  // card only takes the card of the open tool dialog, so this adds the handle and nothing else.
  const depthLabel = p('depth')
  const handles = useMemo(() => settings === null || target === null || picture === null ? [] : reliefDepthHandleSpecs({
    label: depthLabel, face: target.face, offsetXMm: settings.offsetXMm, offsetYMm: settings.offsetYMm,
    baseMm: settings.baseMm, depthMm: settings.depthMm, cut: settings.direction === 'cut',
  }), [settings, target, picture, depthLabel])
  usePublishRunningCard({
    kind: 'relief',
    sections: [],
    handles,
    setField: (id, value) => { if (id === 'depthMm' && typeof value === 'number' && Number.isFinite(value)) set({ depthMm: Math.min(50, Math.max(0.05, value)) }) },
    apply: session.apply,
    cancel: session.cancel,
  })

  return (
    <Card
      testId="relief-palette-shell"
      title={editing ? p('editRelief', { name: String(name) }) : p('relief', { name: String(name) })}
      onClose={session.cancel}
      closeLabel={p('cancelRelief')}
      footer={{
        cancel: { label: p('cancel'), onPress: session.cancel },
        primary: { label: applying ? p('applying') : editing ? p('applyChanges') : p('applyRelief'), onPress: session.apply, availability: applyBlocked },
      }}
    >
      <div className="ui2-model-card-sections relief-card" data-testid="relief-palette">
        {settings !== null && picture !== null && target !== null && (
          <Section caption={p('heightMap')} summary={c('mapSummary', { depth: mm(settings.baseMm + settings.depthMm) })} {...fold('map')}>
            <ReliefMapBlock session={session} />
          </Section>
        )}

        <Section caption={c('picture')} summary={image?.fileName ?? p('noPictureYet')} {...fold('picture')}>
          <div className="relief-card-picture">
            <canvas ref={thumbRef} width={56} height={56} className="relief-thumb" data-testid="relief-thumb" />
            <div className="relief-card-picture-meta">
              {image !== null
                ? <p className="relief-card-note" data-testid="relief-file-name">{p('combinedXPxBit', { value1: String(image.cols ?? ''), value2: String(image.rows ?? ''), value3: String(image.bitDepth ?? '') })}</p>
                : <p className="relief-card-note">{c('lightIsHigh')}</p>}
              <Button kind="momentary" form="text" emphasis="secondary" testId="relief-open" label={image !== null ? p('openAnother') : p('openImage')}
                onPress={() => session.fileInputRef.current?.click()} />
            </div>
            <input
              ref={(el) => { session.fileInputRef.current = el }}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/bmp,.png,.jpg,.jpeg"
              data-testid="relief-file-input"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0]
                e.target.value = ''
                if (file !== undefined) void session.openFile(file)
              }}
            />
          </div>
          {settings !== null && (
            <PropRow label={p('auto')} help={help(p('auto'), c('autoHelp'))}>
              <Toggle testId="relief-auto-toggle" ariaLabel={p('auto')} on={settings.auto}
                label={settings.auto ? (autoLine ?? c('autoOn')) : isManualDefault(settings.adjust) ? c('autoOffAsIs') : c('autoOffOwn')}
                onChange={(on) => useReliefStore.getState().setAuto(on)} />
            </PropRow>
          )}
        </Section>

        {settings !== null && <AdjustSection fold={fold('adjust')} />}

        {settings !== null && (
          <Section caption={p('height')} summary={`${styles.find(s => s.value === reliefStyleOf(settings))?.label ?? ''} · ${mm(settings.depthMm)}`} {...fold('height')}>
            <PropRow label={c('style')}>
              <Segmented testId="relief-style" ariaLabel={p('raiseEmbossOrEngrave')} value={reliefStyleOf(settings)} options={styles}
                onChange={(style) => set(reliefStyleSettings(style))} />
            </PropRow>
            <PropRow label={p('depth')} help={help(p('depth'), p('theTallestPointOfTheReliefAboveOrBelow'))}>
              <NumberField testId="relief-depth" quantity="length" ariaLabel={p('reliefDepth')} value={settings.depthMm}
                min={0.05} max={50} step={0.25} precision={trimmedPlaces('length', settings.depthMm, 2)} onChange={(n) => n !== null && set({ depthMm: n })} />
            </PropRow>
            <PropRow label={p('zeroPlane')} help={help(p('zeroPlane'), p('everythingDarkerThanThisShareOfThePictureSits'))}>
              <NumberField testId="relief-zero" quantity="percent" ariaLabel={p('zeroPlane')} value={Math.round(settings.zeroPlane * 100)}
                min={0} max={99} step={1} precision={0} onChange={(n) => n !== null && set({ zeroPlane: n / 100 })} />
            </PropRow>
            <PropRow label={p('base')} help={help(p('base'), p('aPlinthUnderTheWholePictureMmAboveThe'))}>
              <NumberField testId="relief-base" quantity="length" ariaLabel={p('reliefBase')} value={settings.baseMm}
                min={0} max={Math.max(2 * settings.depthMm, 0.1)} step={0.1} precision={trimmedPlaces('length', settings.baseMm, 2)} onChange={(n) => n !== null && set({ baseMm: n })} />
            </PropRow>
            <PropRow label={p('invert')}>
              <Toggle testId="relief-invert" ariaLabel={p('invert')} label={c('darkIsHigh')} on={settings.invert} onChange={(on) => set({ invert: on })} />
            </PropRow>
          </Section>
        )}

        {settings !== null && <StepsSection fold={fold('steps')} />}

        {settings !== null && (
          <Section caption={p('place')} summary={target !== null ? p('on2', { value1: String(target.bodyName) }) : c('noFace')} {...fold('place')}>
            <PropRow label={c('width')} help={help(c('width'), p('widthOfThePictureOnTheFaceMm'))}>
              <NumberField testId="relief-width" quantity="length" ariaLabel={p('reliefWidth')} value={settings.widthMm}
                min={1} max={10000} step={1} precision={trimmedPlaces('length', settings.widthMm, 2)} onChange={(n) => n !== null && set({ widthMm: n })} />
            </PropRow>
            <PropRow label={p('height')} help={help(p('height'), p('heightOfThePictureOnTheFaceMm'))}>
              <NumberField testId="relief-height" quantity="length" ariaLabel={p('reliefHeight')} value={settings.heightMm}
                min={1} max={10000} step={1} precision={trimmedPlaces('length', settings.heightMm, 2)} onChange={(n) => n !== null && set({ heightMm: n })} />
            </PropRow>
            <PropRow label={c('proportions')}>
              <Toggle testId="relief-keep" ariaLabel={p('keepThePictureSProportions')} label={c('keep')} on={settings.keepProportions}
                onChange={(on) => set({ keepProportions: on })} />
            </PropRow>
            <PropRow label={p('rotate')} help={help(p('rotate'), p('turnThePictureOnTheFaceDegreesCounterClockwise'))}>
              <NumberField testId="relief-rotate" quantity="angle" ariaLabel={p('reliefRotation')} value={settings.rotationDeg}
                min={-360} max={360} step={5} precision={trimmedPlaces('angle', settings.rotationDeg, 1)} onChange={(n) => n !== null && set({ rotationDeg: n })} />
            </PropRow>
            <PropRow label={c('moveRight')} help={help(c('moveRight'), p('moveThePictureAcrossTheFaceRightIsMm'))}>
              <NumberField testId="relief-move-x" quantity="length" ariaLabel={p('reliefMoveX')} value={settings.offsetXMm}
                min={-10000} max={10000} step={1} precision={trimmedPlaces('length', settings.offsetXMm, 2)} onChange={(n) => n !== null && set({ offsetXMm: n })} />
            </PropRow>
            <PropRow label={c('moveUp')} help={help(c('moveUp'), p('moveThePictureUpTheFaceUpIsMm'))}>
              <NumberField testId="relief-move-y" quantity="length" ariaLabel={p('reliefMoveY')} value={settings.offsetYMm}
                min={-10000} max={10000} step={1} precision={trimmedPlaces('length', settings.offsetYMm, 2)} onChange={(n) => n !== null && set({ offsetYMm: n })} />
            </PropRow>
          </Section>
        )}

        <div className="relief-card-status" data-testid="relief-status">
          {status !== null && <p className="relief-card-note" data-testid="relief-status-line">{status}</p>}
          {/* one line, not two: the notice ("Now click a flat face ...") already says it once a picture is in */}
          {target === null && notice === null && <p className="relief-card-note" data-testid="relief-face-hint">{p('clickAFlatFaceOnThePartToLay')}</p>}
          {notice !== null && <p className="relief-card-note" data-testid="relief-notice">{notice}</p>}
        </div>
      </div>
    </Card>
  )
}

type Fold = { open: boolean; onToggle: (open: boolean) => void; testId: string }

/** The picture adjustments (WO-2174), one control a row. */
function AdjustSection({ fold }: { fold: Fold }) {
  const { c, p } = useWords()
  const picture = useReliefStore((s) => s.picture)
  const settings = useReliefStore((s) => s.settings)
  const a = useReliefStore(currentAdjust)
  const histRef = useRef<HTMLCanvasElement | null>(null)
  const channel = a?.channel ?? 'luma'
  const hist = useMemo(() => (picture === null ? null : histogram(greyOf(picture, channel), 128)), [picture, channel])
  useEffect(() => {
    if (hist !== null && a !== null && histRef.current !== null) drawHistogram(histRef.current, hist, a.black, a.midtones, a.white)
  }, [hist, a])
  if (a === null || settings === null) return null
  const setA = useReliefStore.getState().setAdjust
  const pitch = picture === null ? 0 : picturePitchMm(picture, settings)
  const edgeOn = a.edgeSmoothMm > 0
  const help = (label: string, text: string) => ({ text, label: c('helpOn', { label }) })
  return (
    <Section caption={p('adjust')} summary={picture?.rgb === undefined ? c('greySummary') : c('colourSummary')} {...fold}>
      <PropRow label={p('greyscale')}>
        <Select<GreyChannel> testId="relief-channel" ariaLabel={p('greyscaleChannel')} value={channel}
          options={GREY_CHANNELS.map(([id]) => ({ value: id, label: c(`channel${id[0].toUpperCase()}${id.slice(1)}`) }))} onChange={(id) => setA({ channel: id })} />
      </PropRow>
      <canvas ref={histRef} width={288} height={44} className="relief-histogram relief-card-wide" data-testid="relief-histogram" />
      <PropRow label={c('blackPoint')} help={help(c('blackPoint'), p('blackPointGreysAtOrBelowItSitAt'))}>
        <NumberField testId="relief-black" quantity="none" ariaLabel={p('levelsBlack')} value={round(a.black * 255, 1)}
          min={0} max={254} step={1} precision={trimmedPlaces('none', round(a.black * 255, 1), 1)} onChange={(n) => n !== null && setA({ black: n / 255 })} />
      </PropRow>
      <PropRow label={c('midtones')} help={help(c('midtones'), p('midtonesGammaAbove1FattensTheMiddleHeightsBelow'))}>
        <NumberField testId="relief-midtones" quantity="none" ariaLabel={p('levelsMidtones')} value={a.midtones}
          min={0.3} max={3} step={0.05} precision={trimmedPlaces('none', a.midtones, 2)} onChange={(n) => n !== null && setA({ midtones: n })} />
      </PropRow>
      <PropRow label={c('whitePoint')} help={help(c('whitePoint'), p('whitePointGreysAtOrAboveItReachThe'))}>
        <NumberField testId="relief-white" quantity="none" ariaLabel={p('levelsWhite')} value={round(a.white * 255, 1)}
          min={1} max={255} step={1} precision={trimmedPlaces('none', round(a.white * 255, 1), 1)} onChange={(n) => n !== null && setA({ white: n / 255 })} />
      </PropRow>
      <PropRow label={p('contrast')} help={help(p('contrast'), p('steeperOrFlatterAboutMidGrey100To100'))}>
        <NumberField testId="relief-contrast" quantity="none" ariaLabel={p('contrast')} value={a.contrast}
                min={-100} max={100} step={1} precision={0} onChange={(n) => n !== null && setA({ contrast: n })} />
      </PropRow>
      <PropRow label={p('brightness')} help={help(p('brightness'), p('liftsOrLowersEveryGrey100To1000'))}>
        <NumberField testId="relief-brightness" quantity="none" ariaLabel={p('brightness')} value={a.brightness}
                min={-100} max={100} step={1} precision={0} onChange={(n) => n !== null && setA({ brightness: n })} />
      </PropRow>
      <PropRow label={p('denoise')} help={help(p('denoise'), p('medianFilterRadiusInPicturePixelsRemovesSpeckleAnd'))}>
        <NumberField testId="relief-denoise" quantity="count" ariaLabel={p('denoise')} value={a.denoisePx}
          min={0} max={5} step={1} precision={0} onChange={(n) => n !== null && setA({ denoisePx: n })} />
      </PropRow>
      <PropRow label={p('smooth')} help={help(p('smooth'), p('gaussianSmoothInMmOnThePartSoftensEverything'))}>
        <NumberField testId="relief-smooth" quantity="length" ariaLabel={p('smooth')} value={round(a.smoothPx !== undefined ? a.smoothPx * pitch : a.smoothMm, 2)}
          min={0} max={5} step={0.01} precision={trimmedPlaces('length', round(a.smoothPx !== undefined ? a.smoothPx * pitch : a.smoothMm, 2), 2)} onChange={(n) => n !== null && setA({ smoothMm: n })} />
      </PropRow>
      <PropRow label={p('edgeKeep')}>
        <Toggle testId="relief-edge-toggle" ariaLabel={p('edgeKeep')} label={c('keepEdges')} on={edgeOn}
          onChange={(on) => setA(on ? { ...EDGE_SMOOTH_ON } : { edgeSmoothMm: 0 })} />
      </PropRow>
      {edgeOn && <>
        <PropRow label={c('edgeReach')} help={help(c('edgeReach'), p('edgeKeepingSmoothHowFarItReachesMmOn'))}>
          <NumberField testId="relief-edge-size" quantity="length" ariaLabel={p('edgeSmoothSize')} value={a.edgeSmoothMm}
            min={0.01} max={3} step={0.05} precision={trimmedPlaces('length', a.edgeSmoothMm, 2)} onChange={(n) => n !== null && setA({ edgeSmoothMm: n })} />
        </PropRow>
        <PropRow label={c('edgeRange')} help={help(c('edgeRange'), p('edgeKeepingSmoothGreysCloserThanThisBlendBigger'))}>
          <NumberField testId="relief-edge-range" quantity="percent" ariaLabel={p('edgeSmoothRange')} value={round(a.edgeRange * 100, 1)}
            min={1} max={30} step={1} precision={0} onChange={(n) => n !== null && setA({ edgeRange: n / 100 })} />
        </PropRow>
      </>}
    </Section>
  )
}

/** Step-downs (WO-2174): flat floors along the picture's contours. */
function StepsSection({ fold }: { fold: Fold }) {
  const { c, p } = useWords()
  const settings = useReliefStore((s) => s.settings)
  if (settings === null) return null
  const st = settings.steps ?? DEFAULT_STEPS
  const setS = useReliefStore.getState().setSteps
  const modes: Array<{ value: StepDowns['mode']; label: string }> = [
    { value: 'off', label: p('off2') }, { value: 'levels', label: p('levels') }, { value: 'step', label: p('fixedStep') },
  ]
  const help = (label: string, text: string) => ({ text, label: c('helpOn', { label }) })
  return (
    <Section caption={p('stepDowns')} summary={modes.find(m => m.value === st.mode)?.label ?? ''} {...fold}>
      <PropRow label={p('steps')} help={help(p('steps'), c('stepsHelp'))}>
        <Segmented testId="relief-steps" ariaLabel={p('stepDowns')} value={st.mode} options={modes} onChange={(mode) => setS({ mode })} />
      </PropRow>
      {st.mode === 'levels' && (
        <PropRow label={p('levels')} help={help(p('levels'), p('howManyFlatFloorsAboveTheZeroPlane1'))}>
          <NumberField testId="relief-step-levels" quantity="count" ariaLabel={p('stepLevels')} value={st.levels}
            min={1} max={50} step={1} precision={0} onChange={(n) => n !== null && setS({ levels: n })} />
        </PropRow>
      )}
      {st.mode === 'step' && (
        <PropRow label={p('step')} help={help(p('step'), p('depthOfEachStepMmEveryFloorIsA'))}>
          <NumberField testId="relief-step-depth" quantity="length" ariaLabel={p('stepDepth')} value={st.stepMm}
            min={0.01} max={50} step={0.25} precision={trimmedPlaces('length', st.stepMm, 2)} onChange={(n) => n !== null && setS({ stepMm: n })} />
        </PropRow>
      )}
      {st.mode !== 'off' && (
        <PropRow label={p('walls')} help={help(p('walls'), p('theWallsBetweenFloorsDegreesFromTheFace90'))}>
          <NumberField testId="relief-wall-angle" quantity="angle" ariaLabel={p('wallAngle')} value={st.wallDeg}
            min={5} max={90} step={5} precision={trimmedPlaces('angle', st.wallDeg, 1)} onChange={(n) => n !== null && setS({ wallDeg: n })} />
        </PropRow>
      )}
    </Section>
  )
}

/** The height map and its A-A section, the view picked from one Select (five views). */
function ReliefMapBlock({ session }: { session: ReliefSession }) {
  const { c, p } = useWords()
  const views: Array<{ value: ReliefMapView; label: string }> = [
    { value: 'image', label: p('before') }, { value: 'adjusted', label: p('after') }, { value: 'compare', label: p('split') },
    { value: 'height', label: p('height') }, { value: 'shaded', label: p('shaded') },
  ]
  const view = useReliefStore((s) => s.mapView)
  const version = useReliefStore((s) => s.settledVersion)
  const picture = useReliefStore((s) => s.picture)
  const mapRef = useRef<HTMLCanvasElement | null>(null)
  const sectionRef = useRef<HTMLCanvasElement | null>(null)
  useEffect(() => {
    const settled = session.settled()
    if (settled === null || mapRef.current === null || sectionRef.current === null) return
    const { heights, n, frame } = settled
    const aspect = frame.heightMm / frame.widthMm
    mapRef.current.width = MAP_SIZE
    mapRef.current.height = Math.max(40, Math.round(MAP_SIZE * Math.min(aspect, 1.6)))
    drawReliefMap(mapRef.current, view, heights, n, frame.widthMm, frame.heightMm, picture, settled.adjusted)
    const s = settled.settings
    drawReliefSection(sectionRef.current, heights, n, s.baseMm + s.depthMm, s.direction === 'cut')
  }, [session, version, view, picture])
  return (
    <div className="relief-map-shell" data-testid="relief-map-shell">
      <PropRow label={c('view')}>
        <Select<ReliefMapView> testId="relief-map-view" ariaLabel={p('mapView')} value={view} options={views}
          onChange={(v) => useReliefStore.getState().setMapView(v)} />
      </PropRow>
      <canvas ref={mapRef} width={MAP_SIZE} height={MAP_SIZE} className="relief-map relief-card-wide" data-testid="relief-map" />
      <p className="relief-card-note">{c('sectionCaption')}</p>
      <canvas ref={sectionRef} width={MAP_SIZE} height={64} className="relief-section relief-card-wide" data-testid="relief-section" />
    </div>
  )
}
