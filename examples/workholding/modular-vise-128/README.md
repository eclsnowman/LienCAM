# Modular vise 128 mm

Reusable positioning model with a 0..250 mm editable default opening. Built with product STEP import -> native recognize/defeature ->
STEP export -> production STEP readback. The supplied file is unchanged.

| Feature | Original | Defeatured | Deviation |
| --- | --- | --- | --- |
| Fixed mounting foot bounds XYZ | -64.008003, -24.917400, -0.000000 to 64.008003, 24.917400, 15.027118 | -64.008003, -24.917400, -0.000000 to 64.008003, 24.917400, 15.027118 | 0.000000 mm max |
| Fixed jaw bounds XYZ | -47.751999, -39.325600, 12.700000 to 47.751999, 19.837400, 27.051001 | -47.751999, -39.325600, 12.700000 to 47.751999, 19.837400, 27.051001 | 0.000000 mm max |
| Adjustable mounting foot bounds XYZ | -64.008003, -150.893326, -0.000000 to 64.008003, -101.117401, 16.376892 | -64.008003, -150.893326, -0.000000 to 64.008003, -101.117401, 16.376892 | 0.000000 mm max |
| Moving jaw bounds XYZ | -47.751999, -150.893326, 12.700000 to 47.751999, -91.730324, 27.051001 | -47.751999, -150.893326, 12.700000 to 47.751999, -91.730324, 27.051001 | 0.000000 mm max |
| Assembled clamping-face gap | 52.404725 mm | 52.404725 mm | 0 |
| Outer rear jaw corner rounds | R0.127 | Sharp | Removed |

All planar supporting faces are retained within 0.001 mm. Mounting feet,
guide seats, jaw steps and mounting bores are retained. Only the four tiny
outer rear vertical rounds on each jaw are removed; the exact kernel reports
are in this order's evidence. No commercial metadata is retained.

Fixed group: fixed mounting foot + fixed jaw.
Moving group: the entire adjustable foot + moving jaw.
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
