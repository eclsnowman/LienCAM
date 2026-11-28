# Single-station vise metric mounting

Reusable positioning model with a 0..250 mm editable default opening. Built with product STEP import -> native recognize/defeature ->
STEP export -> production STEP readback. The supplied file is unchanged.

| Feature | Original | Defeatured | Deviation |
| --- | --- | --- | --- |
| Fixed mounting foot bounds XYZ | -74.803001, -27.940001, -5.080000 to 74.803001, 27.940001, 20.493750 | -74.803001, -27.940001, -5.080000 to 74.803001, 27.940001, 20.493750 | 0.000000 mm max |
| Fixed jaw bounds XYZ | -47.751999, -37.573002, 12.700000 to 47.751999, 21.590000, 27.051001 | -47.751999, -37.573002, 12.700000 to 47.751999, 21.590000, 27.051001 | 0.000000 mm max |
| Adjustable mounting foot bounds XYZ | -72.263000, -145.772324, 0.000000 to 72.263000, -84.566200, 18.424549 | -72.263000, -145.772324, -0.000000 to 72.263000, -84.566200, 18.424549 | 0.000000 mm max |
| Moving jaw bounds XYZ | -47.751999, -143.725998, 12.700000 to 47.751999, -84.563004, 27.051001 | -47.751999, -143.725998, 12.700000 to 47.751999, -84.563004, 27.051001 | 0.000000 mm max |
| Fixed insert bounds XYZ | -47.751999, -35.667999, 20.827999 to 47.751999, -22.968000, 29.527500 | -47.751999, -35.667999, 20.827999 to 47.751999, -22.968000, 29.527500 | 0.000000 mm max |
| Moving insert bounds XYZ | -47.751999, -99.167999, 20.827999 to 47.751999, -86.468002, 29.527500 | -47.751999, -99.167999, 20.827999 to 47.751999, -86.468002, 29.527500 | 0.000000 mm max |
| Assembled clamping-face gap | 50.8 mm | 50.8 mm | 0 |
| Outer rear jaw corner rounds | R0.127 | Sharp | Removed |

All planar supporting faces are retained within 0.001 mm. Mounting feet,
guide seats, jaw steps and mounting bores are retained. Only the four tiny
outer rear vertical rounds on each jaw are removed; the exact kernel reports
are in this order's evidence. No commercial metadata is retained.

The hard jaws with insert bars are the example configuration. Overlapping soft
jaws and grip alternatives are excluded; they are alternatives, not additions.

Fixed group: fixed mounting foot + fixed jaw + fixed insert.
Moving group: the entire adjustable foot + moving jaw + moving insert.
The signed opening direction is -Y. This joint models whole-piece placement
on the table, as ordered; 250 mm is an editable shipped default, not a screw
stroke or a measured table limit. The actual maximum depends on table footprint.

The maker instructions PDF, page 1 steps 3-6, specifies backing the clamping
screws out TWO FULL TURNS, preloading against the workpiece and tightening the
adjustable mounting bolts before local clamping. Neither that page nor the
article states a linear screw stroke in mm. No linear stroke is inferred.
The article explains tapered screws convert downward force into horizontal
jaw force. Local screw action is separate from this positioning joint.

Sources: [instructions, page 1](https://saundersmachineworks.com/cdn/shop/files/Gen3_Vise_Use_Instructions.pdf?v=4728444067896217272),
[mechanism article](https://saundersmachineworks.com/blogs/knowledge-base/how-does-the-mod-vise-work).

No product starter wiring has changed.

Round 4: this is one of seven reusable generic vise options. The production-import
[picture overview](../../../src/tests/evidence/WO-3467/pictures/round4-overview.png)
shows each option; orange marks the whole moving group. Availability in the
product example picker is a separate wiring task.
