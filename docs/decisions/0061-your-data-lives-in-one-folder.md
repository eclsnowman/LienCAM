# 0061 - Your data lives in one folder

Date: 2026-11-14
Status: Accepted 2026-11-14 (beta gate G19; the Architect approved the plan at 18:00Z)
Supersedes: ADR-0008's storage layer (OPFS as the primary store). Amends: ADR-0059 (the inventory and identity rules).
Plan: docs/planning/G19-USER-DATA-FOLDER.md

## Context

The operator's words, 11-14:
- "It should be a directory, on my pc it should be able to write the file to a directory. That is how I said persistant data MUST LIVE... a directory I define, or that is initially setup... Which could then be migrated by the user."
- "an update can NEVER wipe out a users settings."
- "I want one top level folder, with subfolders. one folder to move or backup, or copy."

ADR-0008 put user data in OPFS and localStorage. That storage is per browser profile and per origin, and the operator cannot see it. It was lost on 11-14: an unclean-exit save wrote the default machine library over his machines (#1187). A browser profile can be wiped, and the operator cannot copy it to another PC. Settings > User data already names the categories (`PERSISTED_COLLECTIONS`) and could already sync one backup file to a chosen folder (WO-1504).

## Decision

1. **Everything the operator owns lives under ONE folder.** The default is `Documents\LienCAM`, and the operator can choose another. It has one subfolder per User data category in `PERSISTED_COLLECTIONS`: `Machines`, `Tool libraries`, `Tool holders`, `Post profiles`, `Preferences`, `Recipe templates`, `Fonts`, `Probing routines`, `Controller profiles and macros`, `Machine tool tables`, `Block library and project templates`, `Cutting data`, `Fixtures`, and `Recovery`. Nothing user-owned lives outside it. The folder names are fixed English, because they are moved and backed up by hand.
2. **The folder is the source; browser storage is a cache.** At boot the app reads the folder and refreshes OPFS and localStorage from it when the folder changed since this browser last wrote it (a hand edit, another PC, another browser or dev origin: each origin keeps its own marker, so a second origin's first start takes the folder). The browser copy it replaces is first kept in `Recovery\browser-store-<time>.json`, and every load says so in one console line. A subfolder that holds nothing the browser has (moved, lost to a sync conflict) never empties that category: the browser's copy is kept, named in one line, and written back; any category that loads smaller is named too. If the folder cannot be read, the app boots from the cache, says so in one line, and writes nothing to the folder until it restarts and can read it.
3. **The folder belongs to the operator. Every file that parses is the truth** (`src/store/userDataFolder.ts`):
   - each machine is its own `.machine.json`, in the Export profile format;
   - each tool library is its own `.tools.json`;
   - each other category's stored state is one JSON file in its subfolder, and each local record is one file named after its key.
   A file is known by where it sits and what it is called, never by a hash. A hand edit, or a `.machine.json` dropped into `Machines`, loads as it stands. Machines and tool libraries are matched by the id inside the file. Every JSON object file LienCAM writes carries a `writtenAt` stamp (taken off again at load); when two files hold the same id (a file copied in by hand), the newest stamp wins, a file without a stamp (made by hand) counts by its modified time, one console line names both files and which one is used, and the next write retires the one passed over. A machine listed in `removedMachineIds` (in `Machines\selection.json`) stays removed.
   **A machine stays in its file.** A machine or tool library is saved back into the file it was loaded from, whatever that file is called; the app never makes a second copy of it. A renamed item keeps its file, so `Alpha router.machine.json` can hold "Zeta router"; that is by design, and the file is never renamed behind the operator's back. A new item's file is named after what the operator called it (`LienCNC V2.machine.json`), so the folder reads like the app. Characters other than letters, digits, space, `.`, `-`, `_` and brackets become `_`. An empty name or a Windows reserved name (`CON`, `PRN`, `AUX`, `NUL`, `COM0`-`COM9`, `LPT0`-`LPT9`) falls back to `machine-<n>` or `library-<n>`. A name already taken (ignoring case) gets ` (2)`, ` (3)` in library order.
   **`liencam-data.json` is an inventory only.** It lists the files of the last write (their order is the library order), the per-category counts for the User data panel, and the files a write retired (a removed item's file, or a duplicate passed over, skipped at load while the inventory says so). It is written last. A missing, stale or damaged inventory is rebuilt by the next write and never stops the folder loading; without it, items load in file-name order and a retired file loads again (nothing is lost).
   **One bad file never blocks the folder.** A file that does not parse is replaced by its `.prev` and named in one console line. Every other file loads. The folder is never refused.
4. **Two windows on one folder** (the dev tab and the desktop app, two browsers): a save writes only the files this window changed since its last save, on top of what the folder holds now, so another window's saved edits are never written over and a window with no changes writes nothing. A file both changed keeps the newer change, named in one line; a window that saved alongside another's edits says so once and loads them at its next start. On the dev box only the shop checkout's dev server on port 5173 uses `Documents\LienCAM` by default; any other checkout or port uses `.local\user-data` inside it.
5. **Writes:** each file whose bytes changed is written whole and atomically (a temp file, fsync, then rename over the file), and the bytes it replaces are first kept beside it as `<file>.prev` (one generation). The inventory goes last. A write stopped at any point leaves every file either its old or its new version; no machine drops out, and the next write completes it. Nothing is deleted. Edit the folder while LienCAM is closed: an edit made while it runs is overwritten by its next save of that file (the edit survives one save as `.prev`). Nothing is written before the stored state has loaded (the #1187 rule).
6. **Hosts:**
   - Desktop: Electron main-process fs, reached only through the `liencam:user-data:*` handlers (`electron/userDataIpc.cjs`), which answer only the LienCAM window. The pointer lives in userData `data-folder.json`. A test process or rehearsal profile uses a folder only when `LIENCAM_DATA_DIR` names one; so does an automated dev-tab browser.
   - Dev tab: the dev server (`apply: 'serve'`), using the same node module, `electron/userDataFs.cjs`.
   - Hosted browser: File System Access (`src/store/browserDataFolder.ts`). The operator picks the folder in Settings > User data (an empty folder gets this browser's data; one that already holds LienCAM data is used as it is; a folder of other files is refused), and the browser keeps the handle in IndexedDB. A start uses the folder only while the browser still grants it without asking; otherwise the app starts from browser storage and Settings names the folder with Reconnect, which asks and reloads.
   - A browser without File System Access keeps its data in its own storage, and Settings > User data says so in one line.
7. **Migration never deletes the old copy.** At the first switch, the app copies browser storage into the folder, reads it back, and matches the counts category by category. A category that would come back with fewer items is held back: the folder keeps its own copy of it (none on a first write), browser storage keeps all of it, and one line names it. Every other category is written, and a later save holds back a dropped category the same way. Then the folder becomes the source, and the app says "Your data now lives in Documents\LienCAM." Settings > User data > Change (desktop app) saves everything to the folder, then copies every file into the chosen empty folder, reads each back and matches it, switches the pointer and restarts LienCAM; the old folder is left in place. A chosen folder that already holds LienCAM data (`liencam-data.json`) is used as it is; one that holds other files, or sits inside the data folder or holds it, is refused. The shop's dev tab follows the desktop pointer. Open folder shows the folder in Explorer.
8. **An update never touches the folder.** No install, update or uninstall path writes, cleans or moves it. The pointer file name and the default location join ADR-0059's frozen identity, and `keepsUserData.wo2883.test.ts` pins them.

## Alternatives considered

- **Keep OPFS as the primary store and add folder backup.** Rejected. The operator was explicit that the folder is where the data lives, not a copy of it.
- **One file instead of subfolders.** Rejected: "one top level folder, with subfolders."
- **A folder per browser profile.** Rejected. Dev tab and desktop share one shop on one PC.

## Consequences

- Copying the folder to another PC and pointing LienCAM at it restores the whole shop.
- Wiping a browser profile loses nothing.
- The cache can go stale after the folder is changed outside the app (a hand edit, or a copy from another PC). The folder wins on the next boot.
- Hand edits are the operator's data and load as they stand. A file that does not parse falls back to its `.prev` and is named.
