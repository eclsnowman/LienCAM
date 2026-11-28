# Adaptive linking licence boundary

These files moved or were introduced in f4a098cdfe (planner-time shared linking).
The source comparison retains the upstream classification of the moved code.
The LGPL text is in [LICENSE](LICENSE); see root NOTICE and THIRD_PARTY_LICENSES.md.

| File | Licence | Provenance |
| --- | --- | --- |
| arc.ts | LGPL-2.1-or-later | Tangent arc sampling extracted from engine geometry |
| linkChoice.ts | LGPL-2.1-or-later | Extracted from processFeature.ts and emit.ts |
| loopback.ts | LGPL-2.1-or-later | Moved from wallCleanLoop.ts |
| loopbackAcceptance.ts | LGPL-2.1-or-later | Moved from loopbackFillet.ts, introduced in 94b08f81a1 |
| provenFloorHop.ts | LGPL-2.1-or-later | Extracted from emit.ts |
| index.ts | Apache-2.0 | New project export barrel in f4a098cdfe |
| settings.ts | Apache-2.0 | New adapter for project ADAPTIVE_POLICY and standoffs in f4a098cdfe |
| types.ts | Apache-2.0 | New structural point/loop declarations in f4a098cdfe |

The LGPL code derives from FreeCAD Adaptive2d, Copyright (c) 2018 Kresimir Tusek.
All runtime modules here, including the Apache helpers, ship in the same replaceable
assets/adaptive2d-engine.js as the engine. This packaging does not relicense helpers.
