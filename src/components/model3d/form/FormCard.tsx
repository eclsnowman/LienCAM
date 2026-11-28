// Order A (the owner's tryout of ui/m2, 11-03): the Form settings in the New UI's Properties card as one
// kit card. The sections are the rail's groups (Start from, Edit form, Topology, Openings, Symmetry,
// Display), each with a summary that shows open or folded; a row is a label and one control, the
// unit inside the field. The old page keeps its docked palette (FormPanel).

import { useMemo } from 'react'
import { Button, Card, FieldHelp, NumberField, PropRow, Section, Segmented, Select, TextField } from '../../kit'
import { useText } from '../../../i18n'
import { useToolPaletteLayout } from '../../common/useToolPaletteLayout'
import { circularCount } from '../../../form/symmetry'
import { useFormStore, type FlattenOnto, type RotationPick } from '../../../form/formStore'
import { selectionPoints } from '../../../form/topology'
import { MAX_SKIN_LEVEL, skinLevels } from '../../../form/formOverlay'
import type { FormSession } from './useFormSession'
import { MAX_SEGMENTS, SEGMENT_FIELDS, hasOpening, plural } from './formFields'
import { trimmedPlaces, trimmedText } from '../cardNumbers'
import './form.css'

type Axis = 'x' | 'y' | 'z'
const AXES: readonly Axis[] = ['x', 'y', 'z']
const DRAGGING = { ready: false, reason: 'sketch-and-model-workbench:FormCard.busyDragging' } as const

export function FormCard({ session }: { session: FormSession }) {
  const t = useText('sketch-and-model-workbench')
  // this card's words (FormCard) and the old palette's (FormPanel), by key
  const c = (key: string, vars?: Record<string, string | number>) => String(t(`FormCard.${key}` as never, vars as never))
  const p = (key: string, vars?: Record<string, string | number>) => String(t(`FormPanel.${key}` as never, vars as never))
  const set = useFormStore.getState
  const s = useFormStore()
  // an axis plane sits where it was typed, else through the centre of the selected points
  const flattenAt = useMemo(() => {
    if (s.flattenAt !== null || (s.flattenOnto !== 'x' && s.flattenOnto !== 'y' && s.flattenOnto !== 'z')) return s.flattenAt ?? 0
    const k = { x: 0, y: 1, z: 2 }[s.flattenOnto]
    const pts = selectionPoints(s.cage, s.selection)
    return pts.length > 0 ? Math.round(pts.reduce((a, q) => a + s.cage.positions[q][k], 0) / pts.length * 1000) / 1000 : 0
  }, [s.flattenAt, s.flattenOnto, s.cage, s.selection])
  const open = useMemo(() => hasOpening(s.cage), [s.cage])
  const editing = s.featureId !== null
  const segments = s.starterSegments[s.starterKind]
  const fields = SEGMENT_FIELDS[s.starterKind]
  const mirror = s.symmetry !== null && circularCount(s.symmetry) === null
  const circular = s.symmetry !== null && circularCount(s.symmetry) !== null
  const axisFlatten = s.flattenOnto === 'x' || s.flattenOnto === 'y' || s.flattenOnto === 'z'
  const layout = useToolPaletteLayout('form-palette')
  const fold = (id: string) => ({ open: !layout.isCollapsed(id), onToggle: (o: boolean) => layout.toggleSection(id, !o), testId: `form-group-${id}` })
  const help = (label: string, text: string) => ({ text, label: c('helpOn', { label }) })

  const selected = [
    s.selection.points.length > 0 ? plural(s.selection.points.length, 'point') : null,
    s.selection.edges.length > 0 ? plural(s.selection.edges.length, 'edge') : null,
    s.selection.faces.length > 0 ? plural(s.selection.faces.length, 'face') : null,
  ].filter(Boolean).join(', ')
  const prompt = { translate: p('moveSelectionPrompt'), rotate: p('rotateSelectionPrompt'), scale: p('scaleSelectionPrompt') }[s.transformMode]
  const levels = skinLevels(s.cage, s.skinLevel)

  const flattenOptions: Array<{ value: FlattenOnto; label: string }> = [
    { value: 'fit', label: p('bestFit') }, { value: 'x', label: p('xPlane') }, { value: 'y', label: p('yPlane') },
    { value: 'z', label: p('zPlane') }, { value: 'face', label: p('face') },
    ...(mirror ? [{ value: 'mirror' as const, label: p('mirror') }] : []),
  ]
  const axisPick = s.rotationPick ?? (s.rotationAxis ? 'picked' : 'centre')
  const axisOptions = [
    { value: 'centre', label: p('selectionCentre') },
    ...(s.rotationAxis ? [{ value: 'picked', label: s.rotationAxis.label }] : []),
    { value: 'edge', label: p('pickCageEdge') },
    { value: 'x', label: p('xThroughPoint') }, { value: 'y', label: p('yThroughPoint') }, { value: 'z', label: p('zThroughPoint') },
  ]

  return (
    <Card
      testId="form-palette-shell"
      title={editing ? p('editForm', { name: String(s.name) }) : p('form')}
      onClose={session.cancel}
      closeLabel={p('cancelForm')}
      footer={{ cancel: { label: p('cancel'), onPress: session.cancel }, primary: { label: p('finishForm'), onPress: session.finish } }}
    >
      <div className="ui2-model-card-sections form-card" data-testid="form-palette">
        <Section caption={c('part')} summary={c('cage', { points: plural(s.cage.positions.length, 'point'), faces: plural(s.cage.faces.length, 'face') })}>
          <PropRow label={p('name')}>
            <TextField testId="form-name" ariaLabel={p('name')} value={s.name} onChange={(v) => set().setName(v)} />
          </PropRow>
        </Section>

        <Section caption={p('startFrom')} summary={`${String(t(`useFormSession.${s.starterKind}` as never))} · ${fields.map(f => segments[f.axis]).join(' × ')}`} {...fold('start')}>
          {fields.map(({ axis, label, min }) => (
            <PropRow key={axis} label={label.length === 1 ? p('segments2', { label }) : label}
              help={help(label, p('segmentsForTheNextStartTo', { label, starterKind: s.starterKind, min: String(min), MAX_SEGMENTS: String(MAX_SEGMENTS) }))}>
              <NumberField testId={`form-segments-${axis}`} quantity="count" ariaLabel={p('segments2', { label })} value={segments[axis]}
                min={min} max={MAX_SEGMENTS} step={1} precision={0}
                onChange={(n) => n !== null && set().setStarterSegments(s.starterKind, { ...segments, [axis]: Math.round(n) })} />
            </PropRow>
          ))}
          <PropRow label={p('extrude')} help={help(p('extrude'), p('howFarExtrudeTakesTheSelectedSketchSProfile'))}>
            <NumberField testId="form-profile-height" quantity="length" ariaLabel={p('extrudeHeight')} value={s.profileHeight}
              min={-1000} max={1000} step={1} precision={trimmedPlaces('length', s.profileHeight, 2)} onChange={(n) => n !== null && set().setProfileHeight(n)} />
          </PropRow>
          <PropRow label={c('pipeRadius')} help={help(c('pipeRadius'), p('theTubeRadiusPipeMakes0AutomaticATwelfth'))}>
            <NumberField testId="form-pipe-radius" quantity="length" ariaLabel={p('pipeRadius')} value={s.pipeRadius}
              min={0} max={1000} step={0.5} precision={trimmedPlaces('length', s.pipeRadius, 2)} onChange={(n) => n !== null && set().setPipeRadius(n)} />
          </PropRow>
          <PropRow label={p('revolve')} help={help(p('revolve'), p('howFarRevolveTurnsTheSelectedSketchSProfile'))}>
            <NumberField testId="form-revolve-angle" quantity="angle" ariaLabel={p('revolveAngle')} value={s.revolveAngle}
              min={1} max={360} step={15} precision={trimmedPlaces('angle', s.revolveAngle, 1)} onChange={(n) => n !== null && set().setRevolveAngle(n)} />
          </PropRow>
          <PropRow label={c('revolveSpans')} help={help(c('revolveSpans'), p('cageSpansRoundTheRevolve3To64'))}>
            <NumberField testId="form-revolve-segments" quantity="count" ariaLabel={p('revolveSegments')} value={s.revolveSegments}
              min={3} max={64} step={1} precision={0} onChange={(n) => n !== null && set().setRevolveSegments(n)} />
          </PropRow>
        </Section>

        <Section caption={p('editForm2')} summary={c('softSummary', { value: trimmedText('length', s.softRadius) })} {...fold('edit')}>
          {s.transformMode === 'rotate' && <>
            <PropRow label={p('axis')}>
              <Select testId="form-rotation-axis" ariaLabel={p('rotationAxis')} value={axisPick} options={axisOptions}
                availability={s.dragging ? DRAGGING : undefined}
                onChange={(v) => set().chooseRotationAxis(v === 'centre' ? null : v as RotationPick)} />
            </PropRow>
            {s.rotationPick && <p className="form-card-note" data-testid="form-rotation-prompt">{p('rotationPickPrompt', { target: s.rotationPick === 'edge' ? p('aCageEdge') : p('aCagePoint') })}</p>}
            {!s.rotationAxis && !s.rotationPick && (
              <PropRow label={c('turnAbout')}>
                <Segmented ariaLabel={p('centreRotationAxis')} value={s.rotationCentreAxis}
                  options={AXES.map(a => ({ value: a, label: a.toUpperCase() }))} onChange={(a) => set().setRotationCentreAxis(a)} />
              </PropRow>
            )}
            <PropRow label={c('angle')} help={help(c('angle'), p('rotationAngleHint'))}>
              <NumberField ariaLabel={p('rotationAngle')} quantity="angle" value={s.rotationAngle} step={15} precision={trimmedPlaces('angle', s.rotationAngle, 2)}
                onChange={(n) => n !== null && set().setRotationAngle(n)} />
              <Button kind="momentary" form="text" emphasis="secondary" testId="form-rotation-apply" label={p('apply')}
                availability={s.dragging ? DRAGGING : s.rotationPick !== null ? { ready: false, reason: 'sketch-and-model-workbench:FormCard.pickAxisFirst' } : !selected ? { ready: false, reason: 'sketch-and-model-workbench:FormCard.selectToRotate' } : undefined}
                onPress={() => set().rotateSelection()} />
            </PropRow>
          </>}
          <PropRow label={c('softRadius')} help={help(c('softRadius'), p('pointsWithinThisDistanceOfTheSelectionFollowA'))}>
            <NumberField testId="form-soft-radius" quantity="length" ariaLabel={p('softMoveRadius')} value={s.softRadius}
              min={0} max={500} step={1} precision={trimmedPlaces('length', s.softRadius, 1)} onChange={(n) => n !== null && set().setSoftRadius(n)} />
          </PropRow>
          <PropRow label={p('flatten')} help={help(p('flatten'), p('thePlaneFlattenPutsTheSelectedPointsOnTheir'))}>
            <Select testId="form-flatten-onto" ariaLabel={p('flattenOnto')} options={flattenOptions}
              value={s.flattenOnto === 'mirror' && !mirror ? 'fit' : s.flattenOnto} onChange={(v) => set().setFlattenOnto(v)} />
          </PropRow>
          {axisFlatten && (
            <PropRow label={c('planeAt')} help={help(c('planeAt'), p('whereThePlaneSitsThroughTheCentreOfThe', { value1: s.flattenOnto.toUpperCase() }))}>
              <NumberField testId="form-flatten-at" quantity="length" ariaLabel={p('flattenPlanePosition')} value={flattenAt}
                min={-10000} max={10000} step={1} precision={trimmedPlaces('length', flattenAt, 3)} onChange={(n) => n !== null && set().setFlattenAt(n)} />
            </PropRow>
          )}
        </Section>

        <Section caption={p('topology')} summary={c('topologySummary', { crease: trimmedText('none', s.creaseWeight), loop: trimmedText('none', s.loopPosition, 2) })} {...fold('topology')}>
          <PropRow label={p('crease')} help={help(p('crease'), p('howSharpCreaseMakesAnEdge0FullySharp'))}>
            <NumberField testId="form-crease-weight" quantity="none" ariaLabel={p('creaseWeight')} value={s.creaseWeight}
              min={0} max={10} step={0.5} precision={trimmedPlaces('none', s.creaseWeight, 1)} onChange={(n) => n !== null && set().setCreaseWeight(n)} />
          </PropRow>
          <PropRow label={p('loopAt')} help={help(p('loopAt'), p('whereInsertLoopCutsEachEdgeOfTheRing'))}>
            <NumberField testId="form-loop-position" quantity="none" ariaLabel={p('insertLoopPosition')} value={s.loopPosition}
              min={0.01} max={0.99} step={0.05} precision={trimmedPlaces('none', s.loopPosition, 2)} onChange={(n) => n !== null && set().setLoopPosition(n)} />
          </PropRow>
          <PropRow label={p('weld')} help={help(p('weld'), p('weldCloseJoinsPointsThisCloseToOneAnother'))}>
            <NumberField testId="form-weld-distance" quantity="length" ariaLabel={p('weldCloseDistance')} value={s.weldDistance}
              min={0} max={100} step={0.5} precision={trimmedPlaces('length', s.weldDistance, 2)} onChange={(n) => n !== null && set().setWeldDistance(n)} />
          </PropRow>
        </Section>

        <Section caption={p('openings')} summary={c('bridgeSummary', { n: s.bridgeSegments, twist: s.bridgeTwist })} {...fold('openings')}>
          <PropRow label={c('bridgeSpans')} help={help(c('bridgeSpans'), p('howManyRingsOfFacesLongBridgeMakesThe'))}>
            <NumberField testId="form-bridge-segments" quantity="count" ariaLabel={p('bridgeSegments')} value={s.bridgeSegments}
              min={1} max={32} step={1} precision={0} onChange={(n) => n !== null && set().setBridgeSegments(n)} />
          </PropRow>
          <PropRow label={c('bridgeTwist')} help={help(c('bridgeTwist'), p('howManyPointsRoundABridgeBetweenTwoClosed'))}>
            <NumberField testId="form-bridge-twist" quantity="count" ariaLabel={p('bridgeTwist')} value={s.bridgeTwist}
              min={-64} max={64} step={1} precision={0} onChange={(n) => n !== null && set().setBridgeTwist(n)} />
          </PropRow>
          {open && (
            <PropRow label={c('wall')} help={help(c('wall'), p('wallThicknessThickenGivesAnOpenForm01'))}>
              <NumberField testId="form-thickness" quantity="length" ariaLabel={p('thickenWallThickness')} value={s.thickness}
                min={0.1} max={50} step={0.5} precision={trimmedPlaces('length', s.thickness, 2)} onChange={(n) => n !== null && set().setThickness(n)} />
            </PropRow>
          )}
        </Section>

        {/* only while a symmetry is on (the rail turns it on), as the old palette hid an empty group */}
        {(mirror || circular) && (
          <Section caption={p('symmetry')} summary={mirror ? c('mirrorOn', { axis: (s.symmetry ?? '').toUpperCase() }) : c('copiesSummary', { n: s.circularCopies })} {...fold('symmetry')}>
            {mirror && (
              <PropRow label={c('mirrorAt')} help={help(c('mirrorAt'), s.symmetry === 'p' ? p('whereThePlacedMirrorPlaneSitsAlongItsNormal') : p('whereTheMirrorPlaneSitsOnMovingItPairs', { value1: (s.symmetry ?? '').toUpperCase() }))}>
                <NumberField testId="form-mirror-at" quantity="length" ariaLabel={p('mirrorPlanePosition')} value={s.symmetryAt}
                  min={-10000} max={10000} step={1} precision={trimmedPlaces('length', s.symmetryAt, 3)} onChange={(n) => n !== null && set().setSymmetryAt(n)} />
              </PropRow>
            )}
            {circular && (
              <PropRow label={c('copies')} help={help(c('copies'), p('howManyCopiesRoundTheZAxisCircularSymmetry'))}>
                <NumberField testId="form-circular-copies" quantity="count" ariaLabel={p('circularCopies')} value={s.circularCopies}
                  min={2} max={24} step={1} precision={0} onChange={(n) => n !== null && set().setCircularCopies(n)} />
              </PropRow>
            )}
          </Section>
        )}

        <Section caption={p('display')} summary={c('displaySummary', { rest: levels.rest, drag: levels.drag })} {...fold('display')}>
          <PropRow label={p('tolerance')} help={help(p('tolerance'), p('howFarTheFinishedBodySFacetsMayStray'))}>
            <NumberField testId="form-tolerance" quantity="length" ariaLabel={p('finishedBodyChordTolerance')} value={s.tolerance}
              min={0.001} max={1} step={0.005} precision={trimmedPlaces('length', s.tolerance, 3)} onChange={(n) => n !== null && set().setTolerance(n)} />
          </PropRow>
          <PropRow label={p('smooth')} help={help(p('smooth'), p('subdivisionLevelTheSmoothSkinIsDrawnAt1', { MAX_SKIN_LEVEL: String(MAX_SKIN_LEVEL) }))}>
            <NumberField testId="form-skin-level" quantity="count" ariaLabel={p('smoothSkinDisplayLevel')} value={s.skinLevel}
              min={0} max={MAX_SKIN_LEVEL} step={1} precision={0} onChange={(n) => n !== null && set().setSkinLevel(n)} />
          </PropRow>
        </Section>

        {/* audit C4 and the clean-UI rule: one short line under the rows (what is selected); how to
            select is on the "?" hover, not always on screen */}
        <div className="form-card-status" data-testid="form-status">
          <p className="form-card-note form-card-selection">
            <span data-testid="form-selection">{selected ? p('selected', { selected }) : c('nothingSelected')}</span>
            {!selected && <FieldHelp testId="form-select-hint" text={`${prompt} ${p('boxSelectionHint')}`} label={c('helpOn', { label: c('nothingSelected') })} />}
          </p>
          {s.notice && <p className="form-card-note" data-testid="form-notice">{s.notice}</p>}
        </div>
      </div>
    </Card>
  )
}
