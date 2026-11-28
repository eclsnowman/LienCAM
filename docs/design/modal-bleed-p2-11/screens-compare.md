SCREENS: main 8cde317142 vs branch 077f92142b, DPR 1 (tools/capture/workspaces.mjs)

Scroll bars count pages, columns and cards. List panes (a list of short rows such as the G-code listing or the console history) scroll by design and are left out by rule (scrollKind in tools/lib/ui-references.mjs). A scroll bar inside an owner exception (ALLOWED_SCROLL: the machine definition screen, docs/UI-ARCHITECTURE.md) is shown as "allowed", not counted.

| Screen | Size | Main vs branch | Branch vs reference | Scroll bars (main -> branch) | Picture |
|---|---|---|---|---|---|
| main | 1680x979 | 0.0% of pixels changed | no reference yet | 0 -> 0 | main-main-1680x979.png branch-main-1680x979.png compare-main-1680x979.png |
| setup | 1680x979 | 0.0% of pixels changed | no reference yet | 0 -> 0 | main-setup-1680x979.png branch-setup-1680x979.png compare-setup-1680x979.png |
| design | 1680x979 | 0.0% of pixels changed | no reference yet | 0 -> 0 | main-design-1680x979.png branch-design-1680x979.png compare-design-1680x979.png |
| toolpath | 1680x979 | 0.0% of pixels changed | no reference yet | 0 -> 0 | main-toolpath-1680x979.png branch-toolpath-1680x979.png compare-toolpath-1680x979.png |
| control-main | 1680x979 | 0.0% of pixels changed | no reference yet | 0 -> 0 | main-control-main-1680x979.png branch-control-main-1680x979.png compare-control-main-1680x979.png |
| control-offsets | 1680x979 | 0.0% of pixels changed | no reference yet | 0 -> 0 | main-control-offsets-1680x979.png branch-control-offsets-1680x979.png compare-control-offsets-1680x979.png |
| control-tools | 1680x979 | 0.0% of pixels changed | no reference yet | 0 -> 0 | main-control-tools-1680x979.png branch-control-tools-1680x979.png compare-control-tools-1680x979.png |
| control-probing | 1680x979 | 0.0% of pixels changed | no reference yet | 0 -> 0 | main-control-probing-1680x979.png branch-control-probing-1680x979.png compare-control-probing-1680x979.png |
| control-routines | 1680x979 | 0.0% of pixels changed | no reference yet | 0 -> 0 | main-control-routines-1680x979.png branch-control-routines-1680x979.png compare-control-routines-1680x979.png |
| control-machine | 1680x979 | 0.0% of pixels changed | no reference yet | 0 -> 0; allowed: machine-definition-panel | main-control-machine-1680x979.png branch-control-machine-1680x979.png compare-control-machine-1680x979.png |
