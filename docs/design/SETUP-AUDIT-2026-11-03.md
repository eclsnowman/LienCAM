# Setup surfaces audit vs spec v1.1 (team head 46a87468b4, fixture-plate, dark, 3840 and 1920)

Surfaces checked: the Setup bar (ribbon), the Setup card, Work origin, Properties (stock, part), and the tree context menus.

| # | Break | Spec | Where | Owner / state |
|---|---|---|---|---|
| 1 | The Origin at tiles "Stock Corner" and "Circular Center" wrap onto two lines, in title case | 6.6 | Work origin card | Fixed in PR #412 (held for review) |
| 2 | "Remove stock" is red text with an ×, not a Danger button | 6.6 | Setup card, Stock section | WO-3384 (W2b, owns SetupStockSection.tsx) |
| 3 | The Auto / Fixed segment shows an icon and a word together | 6.6 | Setup card, Stock section | WO-3384 |
| 4 | Each part shows twice per setup (under the stock and as "part in this setup") | 6.7 | Setup tree | WO-3387 (W2e) |
| 5 | The Operations row is dead in the Setup workspace | 6.7 | Setup tree | WO-3387 |
| 6 | The Origin at tiles mix icon registers (a command solid, flat boxed icons and line glyphs) | 8.0 | Work origin card | WO-3383 (W2a icons) |
| 7 | The same-part highlight is a violet outline in the move-colour token (M3-B10), so a selected row is violet, not accent | 2.3, 6.7 | Setup tree | Needs an Architect call: it was intentional (M3-B10), but it uses a second highlight colour |
| 8 | Tree tooltips are two-line sentences ("Bed 1 · ... One machine and its table.") | 6.9 (tooltip is one line) | Setup tree | Fixed in PR #412: tree row tips are the name only |
| 9 | A row's name tooltip stays up over its open context menu | 6.9 | Setup tree, right-click | Fixed in PR #412: no tooltip opens over an open menu (a hover or the focus bouncing back to the row), and a pressed control keeps its tip closed until the pointer leaves |
| 10 | The Work origin row's menu has one item (Edit work origin), with no Hide, though the row shows an eye. The Stock menu has Hide and Show only this | 15 (one menu family) | Setup tree context menus | Fixed in PR #412: Work origin joins the Hide/Show family |
| 11 | The status pill clips "Voxel simulation unavailable (GPU lacks WebGL2 + ..." | 6.9 | Status strip | Check it has a full-text tooltip. This is a test-box GPU message |
| 12 | The part card "Placed in Setup 1" section summary reads "None" (it is the Flip value) | 6.4 (the summary tells the section's state) | Properties, part | Fixed in PR #412: the summary reads where the part sits ("X 0 · Y 0 · Top") |

Open after #412: #2 to #6 wait for their wave orders, #7 waits for the Architect, #11 is a test-box GPU message.

## Captures

All in `src/tests/evidence/setup-audit/`, dark theme.

- The audit as found: `audit-1-setup-*`, `audit-2-origin-*`, `audit-4-part-*` (3840 and 1920), `audit-menus-1920-dark.png`.
- The fixes, before and after at 3840 and 1920: `origin-menu-*` (#9 and #10), `setup-tip-*` (#8), `part-card-*` (#12). #1 is in `src/tests/evidence/workflow-review/origin-tiles-*`.
