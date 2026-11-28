# Screw vise 163 mm

Generic defeatured native STEP and reusable workholding definition.
Production import -> recognize/defeature -> export -> readback -> make vise ->
export/import workholding. No product starter wiring changed.

| Feature | Original | Defeatured | Deviation |
| --- | --- | --- | --- |
| Crank bounds XYZ | -70.323753, -147.062424, 9.774252 to 6.753656, -125.717148, 49.732834 | -70.322220, -147.050552, 9.705304 to 6.911656, -125.558754, 49.734665 | 0.158394 mm max |
| Moving plate bounds XYZ | -40.935650, 17.165192, 2.417452 to 40.714352, 23.165192, 25.717451 | -40.935650, 17.165192, 2.417452 to 40.714352, 23.165192, 25.717451 | 0.000000 mm max |
| Moving jaw bounds XYZ | -40.310650, -9.434809, -9.082548 to 40.089352, 17.165192, 28.167452 | -40.310650, -9.434809, -9.082548 to 40.089352, 17.165192, 28.167452 | 0.000000 mm max |
| Moving keeper bounds XYZ | -16.985649, -12.034808, -13.582548 to 16.764351, 19.765192, -9.082548 | -16.985649, -12.034808, -13.582548 to 16.764351, 19.765192, -9.082548 | 0.000000 mm max |
| Fixed plate bounds XYZ | -40.935650, 54.413113, 3.917455 to 40.714352, 60.413113, 27.217455 | -40.935650, 54.413113, 3.917455 to 40.714352, 60.413113, 27.217455 | 0.000000 mm max |
| Base and fixed jaw bounds XYZ | -70.110649, -81.586891, -27.332548 to 69.889351, 81.413109, 27.167452 | -70.110649, -81.586891, -27.332548 to 69.889351, 81.413109, 27.167452 | 0.000000 mm max |
| Screw bounds XYZ | -7.254325, -137.984802, 7.017905 to 7.037987, 8.365191, 21.308395 | -7.254325, -137.984802, 7.017905 to 7.037987, 8.365191, 21.308395 | 0.000000 mm max |
| Assembled face gap | 31.247921 mm | 31.247921 mm | 0 |
| Geometric opening maximum | 103.400 mm | 103.400 mm | 0 |
| Crank end rounds | R1.5 | Sharp | Removed two cosmetic rounds |

Fixed group: integral base/fixed jaw, fixed plate, screw and crank.
Moving group: moving jaw, moving plate and under-rail keeper. There are seven
solids; the only separate keeper is the moving under-rail keeper. No extra
fixed keeper body is invented. All original planar supporting faces remain
within 0.001 mm; mounting slots, bores and guide geometry are retained.
Cosmetic sharp crank corners can extend its envelope by up to the removed
R1.5 radius; the measured deviations appear above. All six functional bodies
retain bounds within 0.01 mm. Other rounds are retained. Kernel removal of fixed-jaw R3 corners refused
a watertight result, so those corners are preserved rather than approximated.

Opening direction: -Y. Lower opposing plate planes are Y=23.165192 and
Y=54.413113 in the supplied assembly. Opening zero brings those faces together.
The base rear rail-end plane is Y=-81.586891. The moving jaw rear plane
starts at Y=-9.434809. Thus maximum = 31.247921 + (-9.434809) -
(-81.586891) = 103.400003 mm, shipped as 103.4 mm. At maximum the moving
jaw rear is flush with the base rear, per the ordered footprint criterion.
The keeper extends 2.6 mm behind the jaw and still overlaps the rail; this
is not a full-keeper-containment limit or a certified screw engagement rating.
The fixed screw/crank and rigid moving group follow the ordered abstraction;
the workholding joint translates without animating screw rotation.

Round 4: this is one of seven reusable generic vise options. The production-import
[picture overview](../../../src/tests/evidence/WO-3467/pictures/round4-overview.png)
shows each option; orange marks the whole moving group. Availability in the
product example picker is a separate wiring task.
