G90 G94 G17 G21 G64
G54
T19
(air run - no spindle start)
G0 X0 Y0 Z15
Z5
G1 Z0 F300
G1 X40 Y0 Z-1 F600
G0 Z15
M5
M0
(air run - no spindle start)
G0 X0 Y10
G1 Z-1 F300
G1 X60 Y10 F600
G1 X60 Y20
G1 X0 Y20
G0 Z15
M5
M0
G0 X10 Y30
(air run - no spindle start)
G1 Z-1 F300
G1 X50 Y30 F600
G0 Z15
M5
M9
T1 M6
M0
(air run - no spindle start)
G0 X10 Y40 Z15
Z5
G1 Z-2 F300
G1 X70 Y40 F600
G0 Z15
M5
M30
