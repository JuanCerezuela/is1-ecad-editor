# iS1 ECAD Editor: notice of changes

iS1 ECAD Editor is a modified version of PCBJam (https://github.com/PCBJam/pcbjam), which is
KiCad (https://www.kicad.org/) compiled to WebAssembly with a web editor around it. PCBJam and
KiCad are free software under the GNU General Public License, version 3 or later; the PCBJam
shared packages (pcbjam-shared, pcbjam-shared-ui) are under the MIT licence; wxWidgets under the
wxWindows Library Licence. iS1 ECAD Editor is distributed under the same terms (GPL v3 or later),
with NO WARRANTY. It is not PCBJam or KiCad and is not affiliated with or endorsed by their
authors.

This notice is given under section 5(a) of the GNU GPL v3. The complete corresponding source of
the served build is `source.tar.gz`, next to the editor (`/is1-ecad/source.tar.gz`).

## Changes

Modified by Solution.ONE GmbH for iS1 PDM, 2026-12-16 (first version, PCBJam v0.4.5, commit ad61129).
The changes are made by `rebrand.py` at build time; the exact result is `is1-ecad.patch` in the
source archive. KiCad's C++ sources are changed only for the Help menu and the About dialog (11),
the 3D mouse (12), the program's name (15), Preferences and ERC (19), the importers of other
tools' projects (22), the impedance profiles (56, 60), signal chains (57, 58) and the agent's high-speed tools (59); wxWidgets only for the light chrome (10), the links of 11, typed values,
dialog keys and buttons (13), controls, focus and menus (19) and the context menu (20).

1. **Name.** "PCBJam" is replaced by "iS1 ECAD Editor" where a person reads it in the web editor
   (page titles, the version badge, dialogs, the plugin manager, the memory dialog, toasts and
   notices). Identifiers, protocol names (such as the `X-PCBJam-Plugin-Platform` header), storage
   keys, file names, comments and every copyright and licence notice are kept as they are.
2. **No third-party services.** The error reporting module (the Sentry SDK sending to Better
   Stack) and the analytics module (Plausible) are replaced by our own modules that send error
   reports (`/api/client-errors`) and an open/close usage record (`/api/usage`) only to the iS1
   PDM server that serves the editor; "Report a problem" sends to that server too. Neither SDK
   is in the build. Links to pcbjam.com, app.pcbjam.com, the PCBJam GitHub issues, Discord and
   PCBJam's e-mail address are removed from the interface. The KiCad libraries (symbols,
   footprints and 3D models) are served by iS1 PDM itself (`/is1-ecad/libs`) instead of
   PCBJam's CDN, with the company ECAD library of the PDM's vault next to them in the library
   tables (`src/wasm/libs/is1-company-source.ts`). KiCad's libraries load lazily
   (`src/wasm/libs/is1-lazy-libs.ts`): the editor starts with their list and one combined index
   of their items (`/is1-ecad/libs-index/<tag>/`, built with the editor by
   `scripts/is1-libs-index.ts` from the published libraries with PCBJam's own indexer), and a
   library is downloaded when one of its items is first used, where PCBJam downloaded every
   library when the editor opened; 3D models are fetched when the 3D view or an export needs
   them, in every session (PCBJam prefetched a board's models at project open except in
   read-only viewers). The simulation
   library of live simulation (`/is1-ecad/sim-library`, empty unless Solution.ONE GmbH fills it: KiCad's
   own SPICE models run) is served by iS1 PDM too; hosted plugins (PCBJam services) are off.
3. **Served under `/is1-ecad/`.** The web editor's base path, its addresses
   (`/is1-ecad/projects/<project>/…`, scope `is1-ecad`), the memory "airlock" page and its icons
   follow that path; it reads projects from iS1 PDM (`/api/v1/ecad`) and its
   WebAssembly from `/is1-ecad/wasm/<content hash>/` (a folder per build, named by the build
   itself: a cached glue of one build never meets the wasm of another).
4. **Brand.** iS1 ECAD Editor's own icons and card (original artwork) replace PCBJam's; the
   social-preview tags naming PCBJam's demo site are removed.
5. **Host page messages.** A `postMessage` bridge (`src/lib/host-bridge.ts`, same origin only)
   tells the iS1 PDM page around the editor when it is ready, whether the document has unsaved
   changes, which files were saved and when the editor failed, and lets that page ask for a save
   or the current state. A save the PDM did not take (refused, too large, no answer) keeps the
   document unsaved and is said as "Not saved: …" (`src/lib/is1-save-failure.ts`); "Report a
   problem" is fitted to the PDM's request limit (the screenshot re-encoded smaller, else left out
   and the user told: `src/lib/is1-report-fit.ts`). A save is reported as soon as the PDM
   confirms it (2026-12-17; before, 0.5 s later), and the document counts as unsaved until then.
6. **About and source.** A page `legal.html` (About/Legal) states the program's origin, licence,
   absence of warranty and where its source is; the version badge links to it and to
   `source.tar.gz` instead of PCBJam's site and repository, and from 2026-12-17 is not shown over
   the editor: Help › About iS1 ECAD Editor (item 11) has the version and both links.
7. **What is built** (2026-12-16). Besides the editors, the build includes the circuit simulator's
   engine (ngspice in its own WebAssembly worker, PCBJam's `ngspice_service`: the simulator and
   live simulation with its sound), the PCB Calculator (`calculator`) and, from 2026-12-17, the
   OpenCASCADE 3D service (PCBJam's `occ_service`, its own WebAssembly worker: STEP, GLB and STL
   export and the STEP/IGES component models of the 3D view), built from the same sources without
   changes. ngspice is under the
   modified BSD licence and the other licences its source lists; its licence files and those of
   the other libraries compiled in are in `licenses/dependencies/`, their source archives in
   source.tar.gz.
8. **Loading on a busy server** (2026-12-17). Requests the editor reads with (GET/HEAD, same
   origin: the project, its files, the WebAssembly, the libraries) are tried again with backoff
   when the server answers 429/502/503/504 or not at all, or sends an HTML page where a script,
   style, WebAssembly or JSON answer was expected, for about 30 seconds at most; writes are never
   repeated (`src/lib/is1-fetch-retry.ts`). The page's own scripts and styles and its lazily
   loaded parts are loaded again the same way (an inline script in `index.html`, a build plugin
   `is1-chunk-retry.ts`). While it waits the page says "The server is busy, retrying…"; if it
   still fails, "Couldn't load" with Try again.
9. **Saving again after a failed save** (2026-12-17). A save the server answered unclearly (429,
   5xx, no answer), which PCBJam treats as "unknown" and after which it refuses every further save
   of that file, is settled by asking the server what it has (`src/lib/is1-save-retry.ts`): when
   the server has the saved bytes it counts as saved; when it is still at the revision the editor
   is based on, the save counts as not made and the next save sends the editor's current content
   against that revision; when the server doesn't answer the question either, the save counts as
   not made ("the server isn't answering", Save again): the next save is a compare-and-swap on the
   same revision, and if the unanswered save did land, its 409 finds the editor's earlier bytes on
   the server and adopts their revision. A newer version saved by someone else stays blocked
   ("Not saved: a newer version is on the server"), and the PDM page offers "Download my version":
   the host bridge's `download` message has KiCad write its state to memory and downloads the
   blocked file. There is no "save under another name" in the vault layer, so none is offered.
   The OpenCASCADE and ngspice workers' files are fetched with the same retries before they start.
10. **Light chrome** (2026-12-17). The toolbars, panels, menus, tabs and dialogs of the light
   theme use the light, neutral colours of iS1 PDM Web (face #f4f6f8, edges and separators
   #b0bac2/#c3ccd3, disabled text #6e767c, selection #2860c6) instead of the classic #d4d0c8
   button face: wxWidgets' system-colour table of the WebAssembly port (`src/wasm/settings.cpp`)
   and its DOM widgets (`build/wasm/wx-dom.js`), by `patches/wxwidgets/0001-is1-light-chrome.patch`.
   The dark theme and the schematic and PCB colour themes are unchanged.
11. **Help menu and About dialog** (2026-12-17). KiCad's Help menu, in every frame, no longer
   offers "Get Involved" and "Donate" (KiCad's own campaigns), nor do the hotkey lists; "Report Bug" opens the editor's
   "Report a problem" (item 2) instead of KiCad's issue tracker. The About dialog names iS1 ECAD
   Editor, its version and Solution.ONE GmbH, and says it is based on KiCad (its version, PCBJam's
   commit), © the KiCad developers; it links to the source code (`/is1-ecad/source.tar.gz`), the
   GPL and the licences of the libraries it includes; KiCad's credits are kept (the tab "KiCad
   credits", naming kicad.org); the Donate button and KiCad's website, forum and bug-tracker links
   are removed. "Copy Version Info" starts with the product and its KiCad base.
   `patches/kicad/0001-is1-help-menu-about.patch`, `patches/wxwidgets/0002-is1-report-problem-own-links.patch`.
12. **3D mouse** (2026-12-17). A 3Dconnexion SpaceMouse moves the views: KiCad's 3D mouse plugins
   (`NL_PCBNEW_PLUGIN`, `NL_SCHEMATIC_PLUGIN`, `NL_3D_VIEWER_PLUGIN`), which PCBJam leaves out or
   stubs, have browser builds that take the motion from the page (`patches/kicad/
   0002-is1-spacemouse-webhid.patch`: `common/spacenav/web_spacemouse.cpp` and one small file per
   plugin). iS1 PDM's page reads the device over WebHID (Chrome, Edge) and posts each display
   frame's view deltas to the editor (host bridge `spacemouse`, `spacemouse-button`); KiCad applies
   them on its event loop to the canvas of its focused window: in the PCB, footprint, schematic and
   symbol editors the cap pans (slide, push/pull) and zooms about the view's centre (press/lift),
   in the 3D viewer it moves and turns the camera about the screen's axes. Only the view changes
   (no tool event). The buttons fit the view (left in the 3D viewer: its reset, Home). KiCad's
   SpaceMouse preferences (speeds, reversed axes) apply and their page is shown in Preferences.
13. **Typed values, dialog keys and buttons** (2026-12-17). Text typed into the PCB Calculator
    reaches it (results update on every change, as in KiCad): the WebAssembly port of wxWidgets
    now declares the JavaScript helpers its DOM bridge calls (`stringToNewUTF8`) itself, so every
    app links them, where an app whose own code didn't use them (the calculator) failed to read
    any typed value. Single-line text fields and labelled buttons get a font-derived minimum
    height, so rows no longer crowd or overlap. Esc in a dialog's text field cancels the dialog
    (a table cell being edited first cancels its edit) and Enter in a single-line field presses the
    dialog's default button, as on the desktop. Push buttons look like iS1 PDM Web's buttons
    (border, hover, pressed, keyboard focus ring, disabled), with the default button (OK) filled
    in the accent colour. `patches/wxwidgets/0003-is1-text-input-events-buttons.patch`.
14. **Report tools for the agent** (2026-12-17). New read-only agent tools answer a typical
    question in one call (`src/lib/agent-reports.ts`, used by `src/lib/agent-tools.ts`): a net's
    pads, tracks, vias, zones, connectivity and DRC items (`ecad_net_report`), a component with its
    symbol (`ecad_component_report`), the schematic read from either editor (`ecad_schematic_read`:
    from the board editor, the schematic files as last saved in the project), DRC and ERC grouped
    by type and net (`ecad_drc_summary`, `ecad_erc_summary`) and several reads at once
    (`ecad_query`). They only combine what the editor and KiCad already give; nothing is changed.
    A tool call that comes while the editor is still loading its document waits for it (up to 30 s)
    instead of failing at once (a turn started as the page opened, slower behind a proxy).
15. **The program's name** (2026-12-17). Where KiCad's user interface names the program (menus such
   as "Getting Started with KiCad", window and frame names such as "KiCad PCB Editor", dialogs and
   messages such as "This file was created by an older version of KiCad", tooltips, preferences), it
   says iS1 ECAD Editor (or "the editor", or nothing where the name adds nothing). KiCad's texts go
   through gettext: every one that contains "KiCad" is classified in
   `brand-strings/classification.csv` (product, format, credit, library, not shown) and the product
   ones form an English catalog compiled into the editor and loaded as KiCad's own when the UI is in
   English (`patches/kicad/0003-is1-brand-strings.patch`); the build stops on a new string with
   "KiCad" until it is classified. KiCad stays where it is right and required: the file formats
   and their compatibility (file types, "KiCad format", import and export, layer and font names,
   versions of KiCad), the credits, licence and "based on KiCad", KiCad's documentation and its
   official libraries. Not translatable, so changed in the source: the drawing sheet's
   `${KICAD_VERSION}` ("iS1 ECAD Editor (KiCad <version>)") and the built-in colour themes'
   names ("Default", "Classic"). The About dialog shows the iS1 ECAD Editor mark instead of
   KiCad's logo (no third-party logos; the "based on KiCad" credit stays in its text); KiCad's
   splash screen is off in this build and the browser tab shows the editor's own icon. The web editor's own texts that named KiCad as the program
   ("Starting KiCad…", "KiCad's font lists", the simulator's "KiCad's model") say "the editor".
16. **The keyboard comes back with a click; a stuck editor says so** (2026-12-17). wx's mouse
   handlers cancel every mousedown on KiCad's canvases, which is also what would move the browser's
   focus back into the editor's frame: after a click on the iS1 PDM page around the editor (its
   header, toolbar or a menu), clicks on the canvas still reached KiCad but every key went to the
   page. No hotkey and no Escape worked, so a paste waiting on the cursor looked like a frozen editor.
   A press anywhere in the editor now takes the focus back first (the host bridge, capture phase:
   schematic and board canvases, 3D viewer, calculator, dialogs), and the page gives the focus back
   to the editor when one of its own dialogs or menus closes. A watchdog in the host bridge tells the
   page when KiCad has been stuck for 20 s (a handler parked with no dialog open, no loop turning
   and no wait resolving; host bridge `stalled`, `stall-over`): the page says "The editor stopped
   responding" and offers Save and reload; a save that can't get through (KiCad's save runs on its
   own loop) is said, with Reload without saving.
   `web/host-bridge.ts`.
17. **Right click is KiCad's** (2026-12-17). Everything wx draws on its own canvases (the hierarchy
   navigator, the layer manager, the properties panel, grids, toolbars, the drawing canvas) let the
   browser's context menu (Back, Reload, Save as, Inspect…) open over KiCad's. The host bridge
   cancels the browser's menu everywhere in the editor except text fields (copy, paste there); only
   the contextmenu event is cancelled, the right button's press and release still reach wx.
   `web/host-bridge.ts`.

18. **The project's libraries are saved** (2026-12-17). Only KiCad's document saves (sheets, board,
   .kicad_pro) reached iS1 PDM. What the Symbol and Footprint Editors write into the project (a
   symbol saved into a project library, a library made with "New Library…" and its sym-lib-table
   row, a footprint in a project .pretty folder and its fp-lib-table row, the board's .kicad_dru)
   stayed in the browser's memory: not in the draft, not checked in by Save to PDM, gone on reload.
   Each such file KiCad finishes writing in the project folder (a rename over the target, or the
   close of a file opened for writing) now goes to the same save as the documents; files the page
   itself puts there, temp files and anything outside the project are not sent.
   `web/project-file-sync.ts`, `web/host-bridge.ts`.
19. **Preferences, spin controls, focus** (2026-12-18). Preferences shows only what applies in the
    browser: no helper applications (text editor, PDF viewer), Open Preferences Directory, Version
    Control, Plugins (Python, KiCad API) and PCB Editor > Plugins, project backup location and
    format, schematic Data Sources (ODBC) or "Remember open files" or "Focus follows mouse" (one editor per page; the hidden settings keep their
    stored values). Spin controls ("File history size", "Maximum total backup size", Board Setup >
    Constraints) are shown a line tall, where they had no height, and step on the arrow keys;
    radio buttons get a line's height. A page of Preferences, Board Setup or Schematic Setup
    taller than the editor's area scrolls instead of drawing its rows over each other. A dialog
    that opens with nothing focused gives the keyboard to its first field (Global Label
    Properties), keys typed while a field is still opening (a table cell) are kept, and choosing
    Place > Draw Filled Zones from the menu no longer puts the first corner where the menu was.
    Tab in a text field (a table cell's editor) moves to the next cell or control instead of out
    of the dialog to the page. The ERC dialog shows errors and warnings until they are unticked
    (a fresh profile had every severity unticked: "Violations (0)").
    `patches/kicad/0004-is1-paged-dialog-pages-scroll.patch`,
    `patches/kicad/0005-is1-preferences-browser-only.patch`,
    `patches/kicad/0006-is1-erc-shows-errors-and-warnings.patch`,
    `patches/wxwidgets/0005-is1-spin-focus-menus.patch` (after the context menu's 0004).
20. **KiCad's menus on its panels** (2026-12-18). The wasm port never sent wxEVT_CONTEXT_MENU, from
   which KiCad's hierarchy navigator (its empty space), net navigator and search pane open their
   menus. A right press nobody handled now sends it, at the pointer, as wxGTK does (a widget that
   opens its own menu on the press, like the tree's item right click, handles the press: one menu).
   `patches/wxwidgets/0004-is1-context-menu-event.patch`.
21. **The agent's reads in a read-only view** (2026-12-17). In a read-only view (Open read-only,
    a reader) the shared document of the board or sheet stays empty, so the agent's reads of it
    (`ecad_find_components`, `ecad_component`, nets, `ecad_read_items`, `ecad_get_items`,
    selection, `ecad_select`, `ecad_highlight`, the summary and the reports) found nothing, and a
    component on the sheet on screen was "on another sheet". There they now read KiCad's file of
    the board or of the sheet on screen, built into a document of its own with PCBJam's
    `fileToDoc`/`docToY` (`src/lib/agent-read-doc.ts`): the same items and ids KiCad shows. The
    changes answer that the view is read-only. WasmTool publishes the session's read-only state
    for this (`window.__is1EcadReadOnly`); an editing session always reads its shared document.
22. **Import non-KiCad project** (2026-12-17): Altium, EAGLE, CADSTAR, EasyEDA Std and Pro.
    KiCad's Altium importers are built into the editor: in `thirdparty/compoundfilereader`,
    `std::basic_string<uint16_t>` became `std::u16string`, and the build includes and registers
    `pcbnew/pcb_io/altium` and `eeschema/sch_io/altium`
    (`patches/kicad/0007-is1-altium-import.patch`). The EAGLE, CADSTAR and EasyEDA (Std, Pro)
    schematic importers are built and registered too (their board importers already were;
    `patches/kicad/0008-is1-import-project-schematics.patch`). A new engine operation imports a
    project of one of these tools into a new KiCad project as KiCad's "Import Non-KiCad Project"
    does, and writes a report of the importers' messages
    (`patches/pcbjam/0005-is1-import-project.patch`, `wasm/bindings/is1_import_project_pcb.h`,
    `is1_import_project_sch.h`).

23. **A read-only view answers KiCad's questions while it opens** (2026-12-17). When KiCad's open
    of a file stopped on a message box ("An error was found when loading the schematic that has
    been automatically fixed"), a read-only view kept its loading cover over the box, the read-only
    lock waited behind the open and gave up after 30 s: "The editor hit an unrecoverable error and
    stopped". Now the cover steps aside while such a dialog is up, so it can be answered, and the
    lock waits for it (its 30 s count only while no dialog is up). An agent's read in a read-only
    view reads the file on screen without waiting for the open. `readonly_open_dialog.py`
    (WasmTool.tsx, wasm/open-flow.ts), `web/agent-tools.ts`.
24. **The agent's tool arguments are checked against each tool's schema** (2026-12-18). Models
    send arguments the schema doesn't allow, and the tools took them as they came:
    `move_footprint` with `x: null` moved the footprint to x = 0 (`Number(null)`), "10mm" became
    `NaN` in the edit, one reference given as text was selected letter by letter ("TP103" → T, P,
    1, 0, 3), a missing required argument became the text "undefined" (`set_field` without `value`
    wrote it into the field) and a group tool's parameters sent beside `args` read "No component
    undefined". Now every call, and every call in an `ecad_query`, goes through `checkArgs`
    (`src/lib/agent-args.ts`, plain functions with unit tests) first: a required argument must be
    given, null means "not given", a number must be a JSON number (a plain number as text is
    taken), one value where a list is asked becomes a list of one; the error names what to send
    ("Its parameters go inside args: …"). Lenient otherwise, as the tools are. `web/agent-tools.ts`.
25. **An agent call held up by a KiCad message box says so** (2026-12-18). When KiCad's open of a
    file stops on a message box ("An error was found when loading the schematic that has been
    automatically fixed", on KiCad's own cm5_minima demo), every agent call waited out a minute and
    failed with "The editor has been opening a file for over 60 s": the model tried again (three
    such rounds end the turn) and nobody was told that the editor waits for an OK. Now a call
    notices the dialog (KiCad's wx element registry, as `readonly_open_dialog.py` does) and after
    8 s answers that KiCad shows a message waiting for the user, to answer it and try again.
    `web/agent-tools.ts` (`editorSettled`).
26. **A read-only session changes nothing, whichever document it reads** (2026-12-18). The agent's
    change tools refused only when the reads came from KiCad's file (21). A read-only session
    (Open read-only, a reader, mode=view, someone else's check-out) whose file couldn't be read yet
    (loading, another sheet) fell back to the shared document, and a change went into it: shown in
    the editor, never saveable. Now a read-only session refuses every change
    (`changeRefusal`, `src/lib/agent-read-doc.ts`). `web/agent-tools.ts`, `web/agent-read-doc.ts`.
27. **KiCad's other tools open in a new tab** (2026-12-18). Tools › Calculator Tools in the
    schematic and PCB editors sent the editor's own page to the calculator's address: in iS1 PDM's
    page the editor was gone (KiCad had saved the work into the draft first). The PCB Calculator,
    and any KiCad tool other than the schematic/PCB editor pair, now opens in a new tab and the
    editor stays (`src/components/wasm-tool/tool-navigation.ts`).
28. **No hotkey list in the PCB Calculator** (2026-12-18). PCB Calculator › Help › List Hotkeys...
    (and Ctrl+F1) froze the calculator's tab for good, then the browser killed it: KiCad's hotkey
    list (`common/dialogs/dialog_hotkey_list.cpp`) asks the schematic and PCB KiFACEs for their
    actions without checking them, and in the calculator's program both are null (only the Gerber
    and drawing sheet ones are checked, by pcbjam). The host bridge leaves the entry out of the
    calculator's menu and keeps Ctrl+F1 from KiCad there; the four editors still list their
    hotkeys (`web/host-bridge.ts`). The lasting fix, with the next wasm build: `if( kiface )`
    before the FACE_SCH and FACE_PCB `GetActions` calls too.
29. **Preferences › Set Language works** (2026-12-18). Every language, Default included, said "The
    KiCad language file for this language is not installed" (no catalog in the browser). The web
    step now compiles KiCad's translations (`kicad/translation/pofiles/*.po`, msgfmt) into
    `locale/<code>/kicad.mo` beside the editor (43 languages, ~1 MB each, none in the first load;
    `build-is1-ecad.sh` build_locale). Choosing a language fetches its catalog and writes it where
    KiCad looks (`<KICAD_DATA>/internat/<code>/`) before KiCad gets the click; the choice is kept in
    the browser and the next start fetches the catalog beside the wasm and starts in it. Default
    follows the iS1 PDM page's language (`<html lang>`, English today: LANG of KiCad's process). In
    the translated texts where the program names itself (the product rows of
    `brand-strings/classification.csv`) it is iS1 ECAD Editor, as in English (`brand_strings.py
    localize`). The `.po` files are in KiCad's source in source.tar.gz. `web/languages.ts`,
    `web/menu-fixes.ts`, `rebrand.py` (boot.ts).
30. **Help › Help and Help › Getting Started open KiCad's documentation** (2026-12-18). They asked
    "Help file 'pcbnew' could not be found. Do you want to access the KiCad online help?" (File Not
    Found). They now open KiCad's documentation of this version in a new tab, in the UI's language
    where docs.kicad.org has it (docs.kicad.org/10.0/<language>/pcbnew/pcbnew.html, eeschema,
    pcb_calculator, getting_started_in_kicad). No documentation is bundled. `web/menu-fixes.ts`.
31. **File › Open Recent lists the user's recent designs of the PDM project** (2026-12-18). The
    schematic and PCB editors listed only the open file, by its in-memory path, and Clear Recent
    Files did nothing visible. Open Recent now shows the schematics (or boards) of the PDM
    project the user opened lately in the editor (kept by the PDM page in the browser, per user and
    project: `web/src/pages/ecadRecent.ts`), and an entry opens through the page as a file of the
    project tree does (unsaved work saved into the draft first). Clear Recent Files clears that
    list. `web/menu-fixes.ts`, `web/src/pages/EcadEditor.tsx` (messages: docs/is1-ecad.md).
32. **PCB File › Rescue says why there is nothing to rescue** (2026-12-18). KiCad 10 still lists
    Rescue ("get last rescue file automatically saved") but no tool handles its action (the
    autosave files it restored are gone from KiCad 10): it did nothing, on the desktop too. In iS1
    PDM the draft is the rescue (each Ctrl+S, and the editor reopens it after a crash; Revert goes
    back to it), so the entry says so instead of doing nothing. `web/menu-fixes.ts`.
33. **The plugin entries say that plugins don't run in the browser** (2026-12-18). PCB Tools ›
    External Plugins › Open Plugin Directory / Refresh Plugins and the schematic's Tools › Refresh
    Plugins did nothing: the wasm build has no Python (KICAD_SCRIPTING off) and KiCad's plugin API
    needs plugin processes and sockets (nng is a stub). They now say so. `web/menu-fixes.ts`.
34. **View › Symbol Library Browser** (2026-12-18). No window opened: PCBJam's eeschema kiface
    returns no frame for FRAME_SCH_VIEWER in the wasm build, although the browser is compiled in
    and its libraries come from the same table as the chooser's. With the next engine build it opens
    (`patches/kicad/0009-is1-symbol-library-browser.patch`); until then the entry says that this
    build has none and points to Place › Add Symbol (only when no browser window opened).
    `web/menu-fixes.ts`.
35. **Drawing to Clipboard puts an image on the clipboard** (2026-12-18). Edit › Copy as Text
    already reached the browser's clipboard (text, navigator.clipboard.writeText, with a
    selection). Schematic File › Export › Drawing to Clipboard gave nothing: the wx port's
    clipboard took only text. With the next engine build a bitmap goes to the browser's clipboard as
    image/png (`patches/wxwidgets/0007-is1-clipboard-image.patch`).
36. **KiCad's windows name the PDM's paths** (2026-12-18). File › Revert asked "Revert
    '/home/kicad/documents/kicad/10.0/projects/<slug>/probe.kicad_pcb' to last version saved?".
    KiCad's in-memory project folder in the texts of its windows now reads as the KiCad project's
    vault folder (from the PDM page). `web/menu-fixes.ts`.
37. **The PCB Calculator's File › Close closes its tab** (2026-12-18). Close and Quit went to the
    project's address, which the server answers with a page that closes the window; by then the
    tab had a second history entry, and a browser closes a tab opened with noopener only while it
    has one: the tab was left on the PDM's Data page. The calculator now closes its own tab
    (`rebrand.py`, quit-hook.ts); where the browser keeps it open, it goes back to the KiCad
    project's editor page (server: topLevelEcad).
38. **File choosers no longer freeze the page** (2026-12-18, 0.4.5-is1.29). The path rewriting of
    36 wrote every text with `/home/kicad/documents/` back, changed or not; writing a text node is a
    mutation again, so a text the pattern leaves alone (a file chooser's folder) was rewritten
    forever and the page hung: File › Open and New, Revert, Place Reference Images, Import Sheet.
    A text is now written only when it changes. `web/menu-fixes.ts` (unit: menu-fixes.test.ts).
39. **Desktop menus** (2026-12-17). The menu bar's menus, their submenus and the context menus
    look and work like a desktop tool's: 13 px text in compact rows, KiCad's menu icons and the
    check / radio marks in a column of their own, the shortcuts (Undo Ctrl+Z, Copy Ctrl+C,
    Find Ctrl+F…) right-aligned, chevrons for submenus, which open on hover beside their row;
    a rounded highlight, muted disabled items, thin separators, a soft shadow; light and dark.
    A menu stays inside the window and scrolls when it is taller (a phone). The keyboard moves
    through them (arrows, Home/End, Enter/Space, Esc, Left/Right into and out of submenus and
    across the menu bar, a letter to the next item starting with it). A menu bar menu shows its
    check marks and disabled items as they are when it opens (they were never updated).
    `patches/wxwidgets/0006-is1-desktop-menus.patch` (wx-dom.js, and the shortcuts and icons
    in the menu data of `src/wasm/menu.cpp`: a build of the wasm).
40. **KiCad 10.0.9** (2026-12-18). The engine was PCBJam's KiCad (tag 10.0.7 and 168 PCBJam
    commits); KiCad's tag 10.0.9 is merged into it (`patches/kicad/0000-kicad-10.0.9.patch`, six
    conflicts resolved as docs/is1-ecad.md "KiCad 10.0.9" lists; `patches/pcbjam/0010` adapts
    PCBJam's wasm layer to 10.0.9's focus calls), and KiCad's libraries are 10.0.9 (taken from
    KiCad's own Docker image, pinned: `kicad-libs/10.0.9.json`). File formats are unchanged:
    files of desktop KiCad 10.0.9 open here and the reverse. One new KiCad text names KiCad (the
    Allegro importer's user layers, not built here): classified as the file format.
41. **The hotkey list needs no schematic or board editor** (2026-12-18). KiCad's Hotkey List
    asked the schematic and board kifaces for their actions without checking that they exist; in
    the PCB Calculator's program both are missing and the list froze and crashed the tab (item 28
    hid the entry). It now skips a missing kiface, as it did for the Gerber viewer and the drawing
    sheet editor (`patches/kicad/0010-is1-hotkey-list-without-editors.patch`). The page's
    workaround (28) stays until this build has been verified.
42. **KiCad's About shows the build's version** (2026-12-18). The version in KiCad's About
    dialog, Copy Version Info and the agent's reports is compiled into the wasm; builds that
    rebuilt only the web part after a version bump showed the older one (0.4.5-is1.25 in the
    is1.26 and is1.27 builds). This build compiles the wasm again with its own version, and the
    build now refuses to assemble a wasm of another version unless told to
    (`ECAD_ALLOW_OLD_WASM=1`, written into BUILD-INFO.txt as `wasm-kicad-version`).
43. **Save Symbol As can put the saved symbol on the schematic** (2026-12-18). The symbol
    editor's Save Symbol As has "Use the saved symbol on the schematic (N placed)" when the
    schematic editor is open and has placed symbols of the symbol being saved: the one the editor
    was opened from (with its other units), or every symbol placed from that library symbol. They
    switch to the saved copy's library link as Change Symbol does with its default options
    (references, values, field texts, positions and attributes stay; fields only the new symbol
    has are added; alternate pins it lacks are cleared); one undo step in the schematic. The
    copy's library is saved first (the checkbox says so; any other unsaved change in that library
    is saved with it) and the placed symbols are relinked only when that succeeded: a link to a
    copy that is only in the symbol editor's unsaved buffer named a symbol the schematic's
    libraries don't have (ERC "symbol not found" after reopening). If the save fails, nothing is
    relinked and the info bar says so. The
    agent's `ecad_relink_symbols` (`ecad_schematic relink_symbols`) does the same for given
    references and a library symbol. `patches/kicad/0011-is1-save-symbol-as-relink.patch`
    (`eeschema/is1_relink_symbols.h`), `patches/pcbjam/0011-is1-agent-relink-symbols.patch`
    (engine operation `relink_symbols`, engine version 5), `web/agent-engine-tools.ts`.
44. **PCB Preferences › Colors lists the layers** (2026-12-18). The page's list of layers was
    empty (every row drawn at one point): the rows were added after the list was laid out and no
    size event reached it in the browser. The list is laid out after its rows are made and when
    the page is shown, as the schematic's Colors page does
    (`patches/kicad/0012-is1-pcb-colors-layer-list.patch`).
45. **A click counts on a dialog's control only when it was pressed there** (2026-12-18). A press
    that opens a dialog under the pointer (KiCad's label tools open theirs on the canvas' press)
    left its release over the new dialog, and the browser's click ticked the check box there
    ("Multiple label input"). A click whose press was elsewhere now changes nothing in a control;
    keyboard clicks are unaffected (`patches/wxwidgets/0010-is1-click-pressed-on-the-control.patch`).
46. **The About window's copyright notice** (2026-12-18). Copy Version Info / the Version tab and
    the About tab say, after the version and the KiCad base (PCBJam commit): "iS1 ECAD Editor ©
    2026 Solution.ONE GmbH. Modifications and browser integration. Based on KiCad © KiCad developers and
    PCBJam © its authors. Free software under the GNU GPL v3 or later, with NO WARRANTY. Source
    code: https://github.com/JuanCerezuela/is1-ecad-editor/tree/is1.<revision>", the same as the
    legal page (`patches/kicad/0001-is1-help-menu-about.patch`, legal.html). The link is this
    version's tag in iS1 ECAD Editor's public repository (filled in by the build from
    IS1_REVISION; also the editor's repository link, VITE_REPO_URL, and `source=` in
    BUILD-INFO.txt); source.tar.gz, the complete corresponding source of the build, is still made,
    served beside the editor and attached to that tag's GitHub release.
47. **Open Recent with the Desktop menus** (2026-12-18). The PDM's Open Recent rows (31) are laid
    out like the Desktop menus' own rows (39): icon column, label, same height
    (`web/menu-fixes.ts`). The file chooser freeze is fixed as 38 says.
48. **The demo jail** (2026-12-18). iS1 PDM lets demo visitors (people without an account) open a
    demo project's design, with nothing to take away: the PDM puts its jail script first into the
    editor's page (it refuses downloads, blob windows, print, the save pickers and the clipboard,
    and sets `window.is1Policy = { exports: false, saves: false, demo: true }`). With that policy the
    host bridge refuses "download" with "Export isn't available in the demo", publishes no agent
    tool that returns a file's content or makes files (the outputs group, items and sheets as
    KiCad text, the project's library items, the Specctra DSN), refuses calls to them and drops
    files from results (`src/lib/is1-demo-lock.ts`). Without the policy nothing changes.
49. **No Donate or Get Involved in the command palette** (2026-12-18). The Help menu has had
    neither since item 11 (`patches/kicad/0001`), but the PDM's Ctrl+K palette took KiCad's action
    table as it is: they are left out of the table (`kicad-actions.py`, `ecadKicadActions.ts`) and
    never listed, from a menu row or as a shortcut (`web/src/pages/ecadPalette.ts`).
50. **Built from Solution.ONE GmbH's fork of PCBJam** (2026-12-18). PCBJam is fetched from
    github.com/JuanCerezuela/pcbjam (its main is PCBJam's commit ad61129, v0.4.5, unchanged); the
    submodules (KiCad, wxWidgets, the shared packages) still come from PCBJam's repositories at
    the commits it pins (`build-is1-ecad.sh` PCBJAM_REPO).
51. **The agent gets no file contents; error reports say less** (2026-12-18; in 0.4.5-is1.31). ecad_export_file
    downloads the file to the user's browser instead of returning it as base64 to the model, and no
    tool result carries file contents to the model (`src/lib/agent-safety.ts`, withoutFileBytes);
    the confirmation of a large edit shows the agent's label quoted and marked as its own words
    (agentWords). Error reports name the project but not the file (page address and route
    breadcrumbs), send a rejection that isn't an Error as its type only, and redact as the server
    does (credential fields of JSON, JWTs, API keys). `web/agent-tools.ts`, `web/agent-safety.ts`,
    `web/error-reporting.ts`.
52. **"settled" to the PDM page** (2026-12-19; 0.4.5-is1.31). The editor tells the page around
    it when KiCad has come to rest: once after it is ready, after each of the agent's tool calls
    has answered, and when the page asks (`{type: "settled", after, id?, ms, dialog?}`;
    `src/lib/is1-engine-settled.ts`, posted by the host bridge). At rest: none of KiCad's handlers
    parked, no wait resolved, the main thread idle, the design's shared document there and
    unchanged, no save uploading and no tool call running, for half a second (after boot one and
    a half). `web/engine-settled.ts`, `web/host-bridge.ts`.
    After is1.42: `dirty` says `working`, when a command runs or the editor was used in the last 5 s. Close asks for "settled" then: KiCad marks
    the board as changed only when the zones are filled (2.2 s on a large board), and closing meanwhile lost the fill without a word.
53. **Import non-KiCad project starts at once** (2026-12-19; 0.4.5-is1.31). Every import (Altium,
    EAGLE, CADSTAR, EasyEDA) began with 30 s of nothing: the tool waited for the editor's shared
    document, which an editor opened without a file (the import's) never gets. The import tools no
    longer wait for it (`web/agent-read-doc.ts` waitsForDocument, `web/agent-tools.ts`).
54. **Altium boards with components import** (2026-12-19; 0.4.5-is1.31). An Altium board whose
    components carry a source hierarchical path that is no UUID (KiCad's own test project
    eDP_adapter_dvt1; any board made from a schematic) ended the import with "RuntimeError:
    unreachable": KiCad gives such an id a new random one in the handler of the failed parse
    (`KIID::KIID( const std::string& )`), and built for WebAssembly that handler was compiled to a
    trap. The random id is now made after the handler (`patches/kicad/0013`); the only handler of
    the editor compiled that way.
55. **The maker is Solution.ONE GmbH** (2026-12-20; 0.4.5-is1.32). The About window (Copy Version
    Info, the Version tab, "by ..." after the version, the KiCad credits note), the legal page and
    the notices name the company Solution.ONE GmbH (until 0.4.5-is1.31: "iSolution"); the domain
    isolution.one is unchanged (`patches/kicad/0001-is1-help-menu-about.patch`, legal.html).
56. **Impedance profiles from the layer stack, with a field solver** (2026-12-20). KiCad 10's
    Board Setup › Tuning Profiles calculated track widths with closed-form microstrip and stripline
    formulas over one averaged Dk, without solder mask or coplanar ground. The page is now
    "Impedance Profiles", right after Physical Stackup, and calculates with a 2D quasi-static
    field solver of our own (`common/transline_calculations/field_solver_2d.{h,cpp}`, new, GPL v3
    or later, Solution.ONE GmbH): finite elements on the line's cross-section built from the
    stack-up being edited in the dialog (every dielectric layer with its own thickness, Dk and
    loss tangent, the conformal solder mask of an outer layer, the copper thickness); microstrip,
    embedded microstrip, symmetric and asymmetric stripline, coplanar lines with or without a
    ground plane (new column Coplanar Gap) and the edge-coupled pair of each. A row shows the
    impedance (Z0 or Zdiff), effective Dk, delay and loss (conductor plus dielectric, at the
    frequency in "Loss at"); "Calculate All" sizes every layer's width (and a pair's gap) for the
    target impedance. Each row's results are recalculated when its sizes or layers change. The
    profile's coplanar gaps and loss frequency are saved in the project file (`is1_coplanar_gap`,
    `is1_loss_frequency`; KiCad ignores them). The DRC check "Tuning profile track geometries"
    (a track's width, a pair's gap, on its layer, against the profile of its net class) is an
    error by default instead of ignored. The solver's reference table (exact Cohn, Wheeler,
    Hammerstad-Jensen, Kirschning-Jansen, Ghione, IPC-2141A, losses) is
    `engine-tests/field_solver_2d_test.cpp`. `patches/kicad/0014-is1-impedance-field-solver.patch`.
57. **Signal chains across parts** (2026-12-20). A signal chain is one signal from its driver to its
    receiver through series parts (resistors, AC-coupling capacitors): its nets, driver first
    (Altium calls them xSignals). New Board Setup page Design Rules › Signal Chains: name, nets,
    the series parts, a limit as Length or Delay (Min, Max), a Match Group with its Tolerance and
    the chain's routed length and delay. Route › Create Signal Chain (and "Add from Net..." on the
    page) follows the selected net through 2-pin parts in both directions (not into supply or
    ground nets: zones, power names, more than 8 pads), puts the end with an output pin first, and
    makes both chains of a differential pair in one group. DRC's length, skew and via-count checks
    measure the nets of a chain together, as one connection named after the chain, for these
    limits (implicit rules "signal chain NAME" and "signal chain group NAME") and for custom
    rules alike; the length tuners (single track, differential pair, skew) add the rest of the
    chain to the tuned net, so they tune the whole chain to its target. Saved in the project file
    (`board.design_settings.is1_signal_chains`; KiCad ignores it). `pcbnew/signal_chains.{h,cpp}`,
    `pcbnew/dialogs/panel_setup_signal_chains.{h,cpp}` (new, GPL v3 or later, Solution.ONE GmbH),
    `patches/kicad/0015-is1-signal-chains.patch`.
58. **Signal chains through connectors** (2026-12-21; 0.4.5-is1.33). A chain that reaches a connector
    goes on through the mating pin when the mate is known in the project: the footprint field
    Mate names it (`J4` on the same board, `daughter.kicad_pcb:J1` on another board of the project
    folder), or another board's connector names this one; the field Mate Pins `reverse` mates pin n
    with pin N+1−n. Other boards are read from the project folder; their nets appear as
    `daughter.kicad_pcb:RX`, the connector pair as `J1↔daughter.kicad_pcb:J2`, and their routed
    length counts in the chain's length and in DRC. Without a known mate (or with an unconnected
    mating pin) the chain stops there and Board Setup › Signal Chains says where and why. Supply
    nets and branches still stop a chain. `patches/kicad/0016-is1-signal-chains-through-connectors.patch`.
    After is1.42: from is1.36 on DRC runs in a worker, whose copy has no other board: the part there counted 0 mm, and a chain that is too long passed
    without a word. A board with a limited chain to another one is checked on the page now (the worker declines; `web/drc-boards.ts`,
    `patches/pcbjam/0046`), which stands still meanwhile and says so. The other boards are fetched anew before: their saved state counts, not the one this
    window opened with. What would count 0 mm without being so is an error of the check ("could not be checked", with its reason), never a pass: a board
    that is gone, damaged or couldn't be fetched, a net that is gone (also one of the open board) or has no tracks there, a limit by delay (never measured
    on the other board). A chain without a limit has nothing to check, nor has a match group without a tolerance or of one chain, as in KiCad. KiCad's own
    window can't list such a chain, so the page says it (notice `chain-unchecked`).
    In the engine from is1.43 on (B-180; the page goes on declining such boards for now, and names what it can't check itself, so there the engine
    doesn't; `check-parts.py` stops a build of this engine without that page; a net that is gone on the open board is named by the engine in its worker,
    and the page says it only when the engine hasn't; `patches/kicad/0035-is1-signal-chains-that-cannot-be-measured.patch`,
    `patches/pcbjam/0040-is1-drc-worker-has-the-other-boards.patch`): from is1.36 on DRC runs in a worker that had only the open board. It now works
    in a folder of its own under the editor's own paths, removed however the check ends, with the boards the chains go on to and their projects:
    lengths there count, delays too where that board's net class has an impedance profile with a delay for the layer. A net on another board that
    can't be measured makes the chain an error with its reason. Texts with `${FILENAME}`, `${FILEPATH}` and `${PROJECTNAME}` get their real length,
    and a variable in the drawing sheet that nothing resolves is reported. The request to the worker has the key `files` with such an engine.
    Tests: `engine-tests/drc-folder.test.ts`, `e2e/ecad-drc-worker-boards.e2e.ts` (needs the build).
    A chain limited by delay (`patches/kicad/0036-is1-signal-chains-without-a-delay.patch`): KiCad itself counts 0 ps for a net whose class has no
    impedance profile with a delay for the layer, so a maximum was kept with nothing measured. One warning for each chain says which net, class and
    layer. It goes with a profile that has a delay for that layer (Board Setup › Impedance Profiles, Calculate All) and "Enable time domain
    tuning" switched on, chosen for the class (Net Classes, column Tuning Profile), or with a limit by length.
    It has KiCad's type "Missing tuning profile": a project that ignores that type doesn't see it, and the chain passes there. A warning on
    purpose: boards that had no finding would fail.
    Each chain is measured and judged whole (`patches/kicad/0037-is1-signal-chains-measured-whole.patch`). Its limit was a rule on its nets, and KiCad
    takes one rule for an item: a net of two chains, one that a custom rule had taken, one that is gone, or one with this board's own file name before
    it counted 0 without a word; a chain on other boards only had no rule. A net that can't be added up is an error with its reason now. A custom rule
    still replaces a chain's own limit when it has all of the chain's nets on this board; one that has only some of them is for these nets, each on
    its own, not for their sum. A net that branches into two chains counts whole, all its branches, in both. By delay, a chain with a net whose delay isn't known is
    neither compared in its match group nor called too short; the warning says why.
    Known limit: vias. A profile's delay for vias ("Via Propagation", Global unit delay) is a plain number, 0 until somebody sets it. "Not set" and
    a deliberate 0 are the same in the dialog and in the file, so vias that count 0 ps are not warned about.
59. **The agent's high-speed tools** (2026-12-21). The editor's design agent lists, reads, creates,
    calculates (Calculate All), assigns to net classes, renames and deletes impedance profiles, and
    lists, creates from a net, limits and deletes signal chains (group `ecad_high_speed`; each change
    confirmed by the user, as Board Setup has no undo). The row solver moved out of the dialog into
    `pcbnew/is1_impedance.{h,cpp}` so the page and the agent compute the same
    (`patches/kicad/0017-is1-impedance-rows-shared.patch`); the engine operations are
    `wasm/bindings/is1_agent_pcb3.h` (`patches/pcbjam/0012-is1-agent-high-speed.patch`, operations
    version 6); the tools `agent-high-speed-tools.ts` (new).
    From is1.43 on `impedance_profile_set` takes `time_domain_tuning` (`patches/pcbjam/0041-is1-agent-time-domain-tuning.patch`): KiCad uses a
    profile's delays only with "Enable time domain tuning" on. Left out, a new profile has it off and another one keeps its setting; each profile in
    an answer says which, and what it means when it is off. An older engine doesn't know the word and leaves it as it is.
60. **Copper roughness in the conductor loss** (2026-12-21). Impedance profiles get a roughness model
    (Smooth, Hammerstad-Jensen, Huray cannonball) and each row a copper foil (Smooth, Standard ED,
    RTF, VLP, HVLP, with typical Rq/Rz); the conductor loss is multiplied by the model's factor at
    the loss frequency and shown with it (new column Conductor Loss). Saved as `is1_roughness_model`
    and `is1_copper_foil` (KiCad ignores them). Checked against published values
    (`engine-tests/copper_roughness_test.cpp`). `common/transline_calculations/copper_roughness.{h,cpp}`
    (new, GPL v3 or later, Solution.ONE GmbH), `patches/kicad/0018-is1-copper-roughness.patch`.
61. **The whole ERC/DRC report for the Verify dialog** (2026-12-21; 0.4.5-is1.34). ecad_drc and
    ecad_erc called by iS1 PDM Web's Verify dialog with `full: true` (not in the schema the agent
    sees) return KiCad's whole report, cut only past 8 M characters and then marked trimmed
    (`check-report-fit.ts`, new); the agent's answers stay capped for its context.
62. **The company library's 3D models** (2026-12-22; 0.4.5-is1.35, web part only). The first company
    footprint library carries PCBJam's path variable `IS1_COMPANY_DIR` (`paths`, libs 0020), so the
    3D view and the STEP export fetch a company footprint's model from the PDM when they need it
    (`src/wasm/libs/is1-company-source.ts`).
63. **The agent beside a long DRC** (2026-12-23; for the next build, web part only). A report that waited 80 s for the DRC looks
    once more before it says "still running": the DRC holds the page's thread, so the wait used to end just after the DRC and just
    before its result. `ecad_net_report` takes `drc: "last"`: the last DRC while the board is unchanged, never a new one. A change
    asked for while a DRC runs is refused at once (`CHECK_RUNNING`) instead of after 30 s (`agent-drc.ts`, new).
64. **The last DRC and ERC only while the design is the same** (2026-12-23; for the next build, web part only). The fingerprint of
    the open design is made from a Yjs snapshot, so it has the deletions too (a deleted track, an added one undone), and takes in
    the project file and the design rules file (`agent-doc-state.ts`, new); it is made once for each change (8 ms on `vme-wren`,
    27 ms on the Jetson board). After a change of the agent's no earlier DRC or ERC is reused. Routes aren't applied to a board
    that lost something since they were exported. `CHECK_RUNNING` says to wait and try again; a DRC without an answer for 10
    minutes is given up; `ecad_net_report` with `drc: "last"` says "Not checked" when there is no result for the board as it is.
    The page hears of every change of the design (`{type: "revision", revision, at}`), so its "Checked at" goes at once.
65. **The agent's tools on a big board** (2026-12-23; for the next build, web part only). `ecad_list_nets`, `ecad_net`,
    `ecad_summary`, `ecad_find_components`, `ecad_component`, selecting and highlighting read the document field by field
    (`agent-read-doc.ts`): no item is rendered and parsed, nothing is kept, and the nets come from the pads alone. One question for
    the nets of KiCad's Jetson demo board (376,771 items) had crashed the tab. The net, component and DRC reports take one item
    after the other and keep none above 50,000 items. `ecad_net` counts pads of footprints without a reference too, and gives
    the pads in order. `ecad_get_items` and `ecad_read_items` work above 50,000 items (`next_cursor` counts top-level items only;
    there the answer says that there is no revision). A board file above 10 MB in a read-only view, or asked about from the
    schematic editor, is never read whole: `BoardFile` finds where its items begin and reads each when it is asked for
    (Jetson: 0.3 s for the first question more, and no second document; a document of it was more than the tab had left).
66. **A check without a schematic** (2026-12-23; for the next build, web part). With no schematic file, or an empty or cut one, the
    DRC runs without the comparison, and its result says why (`parity_code`). KiCad opened a window about it that a check waited for
    without end. While a check stands still with a window of KiCad's open, the page is told (`{type: "check", dialog: true}`).
67. **"Saved" is what the server confirmed** (2026-12-23; for the next build, web part). KiCad takes its "*" away once the file is in
    the editor's memory. The host bridge compares the file as KiCad last wrote it with what was sent (`save-failure.ts` `SaveLedger`):
    written and not sent, given up, or saved again behind an upload: still unsaved, and after 5 s "save-failed". `save-failed` and
    `dirty` say why (`why`, `status`), for the page's own words; the refused files are what "Download my version" gives.
68. **Two versions of a file in two windows never merge** (2026-12-23; is1.38, web part; `room-files.ts`, `room-windows.ts`,
    patch 0015). The windows of one browser share a file's document over a `BroadcastChannel`. A window that still showed version 1
    gave its document to one that opened a colleague's version 2, and Save to PDM checked version 1 in over it, without a conflict.
    Boards, schematics, project, rules and drawing sheet files: a window says which contents it opened or saved last (SHA-256 of the
    bytes from or to iS1 PDM) and is answered only by one on the same; an answer names its receiver and the contents; a change is taken
    only from a window known from such an answer (names by chance, so a thrown-away draft doesn't come back). The asking window waits
    for a large document's answer (up to 15 s), and gives what it wrote before it was answered.
    A window that has a document already (it went on alone, or took one) takes another only from a window it knows, so that nothing shows
    twice; a save counts for every window that shares the document. The channel has a new name: a window
    with an older editor, left open over an update, neither hears these windows nor is heard; the new one loads from iS1 PDM.
    A window that only looks and was too busy (KiCad loads) to answer the one that edits asks again when it hears a change, and follows from
    then on. Two windows opened at the same moment both found no document and both filled one from the file (a rules file had every rule
    twice): now one at a time does (a Web Lock, asked for right before the file is filled in: the provider's `activate`), and the next one
    looks again first. A read-only window never takes that turn. If the window whose turn it is hangs, or the browser refuses the lock five
    times, the next one goes on alone after 12 s at most, and the two never share: a hung window can't keep another from opening.
    Presence and comments keep their channels. Tests: `is1-room-windows.test.ts` in the patch.
69. **Board Setup, net classes and rules are saved** (2026-12-23; is1.38, web part; `settings-save.ts`, patch 0017). PCBJam
    keeps `.kicad_pro` and `.kicad_dru` in a room that its server stores, and doesn't send them; in iS1 PDM that room is only in the
    browser's windows. Every change of the project's settings and rules was gone with the last window, with "Saved … (collab room)" shown
    (up to is1.37, confirmed with is1.36 in a browser). Both files now go to iS1 PDM whenever KiCad has changed them, with the revision
    check; the room only shows a change in another window at once. Sent is this window's change since it last agreed with the server, put
    into the server's file: the board's and the schematic's editor both write the whole project file. After a 409 the newer file is read
    and the change put into it. The same setting changed in both: the one saved last stands, and that window says so. Rules changed in the
    same lines: nothing is written over, and it is said. Without a change nothing is sent. What the server didn't take, and what KiCad
    wrote without saying so, goes with the next save of any file. What comes through the room from a window with is1.37 is sent by this
    one after 5 s; windows with is1.36 or older are never heard (68). A sub-sheet opened on its own is a project of its own for KiCad:
    what Schematic Setup changes there isn't the project's, and no second project file is made of it. iS1 PDM Server keeps `.kicad_dru`
    like the project's other files: "Save to PDM" makes a version of it (seen in a browser). KiCad's schematic editor
    writes the project file several times in one save: with nothing new in it, it counts as saved (`hostUpToDate`; without it the editor
    said "Not saved" after 5 s, and kept back the "saved" of the sheets beside it). Tests: `is1-settings-save.test.ts`,
    `is1-settings-said.test.ts` (with the real host bridge), `save-flow-settings.test.ts`.
70. **The log button** (2026-12-23; is1.39, web part). "console (N)" at the lower left covered the X and Z coordinates of
    KiCad's status line. It is there while the editor loads and after a failure, not over an open drawing.
71. **The project's settings between windows and computers** (2026-12-23; for the next build, web part; `settings-save.ts`, patch 0018). A window
    that hears another one's change of the settings counts as unsaved until the server has it (looked up after 2 s, or at once with "Save to
    PDM"). What KiCad writes here is saved, also where it brings back a value from before another window's change (a dialog that was open
    meanwhile does): that is said, for only the user knows which one is meant. Rules heard and rules saved at once: both.
    Changes heard one after the other each get there; where both changed the same entry of a list without names, the one saved
    last stands, and it is said (entries added to the list stay). The room keeps such a list whole, so two windows adding to it within a moment
    lost one entry without a word: a save is now put into what the room has by then, and what was saved here in the last 1.5 s goes back in
    where another window's write took it out, an older editor's too (`sidecar-rooms.ts`, patch 0020). In a new
    project KiCad's defaults never take the place of a value saved first on another computer; net class patterns and exclusions of both stay. What the user must know goes to the page as `{type: "settings", why}` and is said in their
    language. A sheet below the root is shown in the project's schematic (`{type: "show-sheet"}`), not opened as a project of its own; a
    board or schematic named otherwise than the project: the page says where its settings would have to go.
    A save the server didn't take is said once, by the page; the editor's own red bar and status line ("local base …, server …") say
    nothing beside it, and without the page the same plain words (`saveFailureWords`, patch 0021).
    For the next engine build: `patches/kicad/0034-is1-setup-severities-own-change.patch`.
    A project file that KiCad never wrote in full (a new project): its default written over what another window had set is said, too (0022).
    Not said (after is1.42, B-164, test: patch 0045): the board's editor writes such a file with an empty title block revision (`board.ipc2581.sch_revision`)
    and with top sheets without ids, and the schematic's fills them in. The page's own two editors were taken for two windows that disagree. The
    filled in value is kept; from another computer the empty one stayed until now. Any other difference in them is said as before.
72. **A board opens before its shared document is made** (2026-12-23; for the next build, web part;
    `patches/pcbjam/0019-is1-board-opens-before-its-document.patch`, `late-document.ts`, `late-board.ts`, `late-start.ts`). PCBJam
    held the page for the whole of it: for KiCad's Jetson demo board (84.8 MB, 376,771 items) 26 of the 38 s to "ready". Now "ready"
    comes when KiCad is. The document follows right after it, in slices; for a board file above 10 MB only when something needs it
    (the agent, a check, a second window; the schematic beside it no longer, 110). It is made from KiCad's snapshot at that moment, written once
    (before: the file's items, then KiCad's over them), with KiCad's own header over the file's; changes reported meanwhile wait and
    are applied after it. An item that can't be read: no document (another window would delete it from its board). Two different
    top-level items of one kind by one number: the document has the last of them, as before, and is for this window and its agent alone.
    Of different kinds (a track and a drawing, or a footprint's pad): no document, for KiCad finds an item by its number and the agent
    would change the wrong one. The user is told either way. It is made before it is shared, so nothing of it is encoded for nobody (it was a 287 MB message).
    One window makes it, the one that holds the room's Web Lock. A second one asks at the room's door (`openDoor`, `askAtDoor`), is
    shown without it when that one was silent for 25 s (its page hangs), or not done after 90 s, else gets it as any file's document (68).
    A read-only window says at the door that it looks, so a big board gets its document for it, too. A lock the browser refuses is asked
    for again until it comes. If another window has a document of its own of the same contents (an older editor), the page says so. A window that made its document before it shares it counts as having
    one: it takes no other. The page hears `{type: "document", state}`. A view reads the file's header only.
    Without a document (it can't be made) DRC, Gerbers and all that KiCad does itself go on; only what reads or changes the document says why
    it can't. Tracks from an autorouter are then applied only when the user says so, for nobody can tell whether the board changed.
    KiCad writes Board Setup into the project's file with OK only once its snapshot was taken: on a board without its document it is taken when
    Board Setup opens (`watchSetup`), else a change of the schematic's in that file would undo it. Another dialog that changes a setting
    (a net class assigned): the user is told to save the board. For the next engine build: `checkProject` before the snapshot's baseline.
    Tests: `late-document.test.ts`; `is1-late-board.test.ts` `is1-late-start.test.ts` and `is1-late-agent.test.ts` in the patch; `e2e/ecad-late-document.e2e.ts`.
    A read-only window opened before the one that edits is not known to it then: it follows because it asks again when it hears a change (68).
    A board that is opened first asks (0.3 s) whether another window has a document of the same contents: the one that made it can be closed,
    and a read-only one still has it, with what was never saved. Only then it opens without. A window that was asleep and answers later: taken
    over while nothing was changed here (`listenOn`), else said, unless it says the same (`differs`).
    A read-only window that gets the document after it opened compares it with its own board and takes only what differs (`kicad-binding.ts`):
    all of it, item by item, held the page for minutes on a board of 90,000 tracks (seen in a browser).
    So a document is shared whole or not at all. If KiCad's board can't be read then, the window says that it shows an old state, and tries again.
73. **A window's drawing area moves with the window** (2026-12-24; for the next build, web part; `gl-follow.ts`, B-061). A drawing area is a canvas of
    its own beside the windows' boxes, and the wx port places it when wx gives it a size. A window that is only moved gives its panel the place and
    size it had, so the canvas stayed where the window had been, over everything: Symbol and Footprint Editor, library browsers, previews in dialogs
    (not the 3D viewer: its canvas is in the frame's own layout). wx tells the page where each of its windows is (`wxElementRegistry`); the canvas is
    put there after each move, and when a panel moves within its window (Choose Symbol opened again). Tests: `gl-follow.test.ts`, `e2e/ecad-window-moved.e2e.ts`.
74. **Every drawing area is painted** (2026-12-24; for the next build, web part; `gl-share.ts`, B-061). Symbol Editor and the previews in dialogs (Choose
    Symbol) were black: each drawing area has a WebGL context of its own, but KiCad's WebGL code makes the rectangle that copies the picture to the
    screen and the bitmap font's texture once, in the first one, and the browser refuses them in every other ("object does not belong to this
    context"). A context that is given another one's gets a copy of its own, read once and kept, for the window that made it can be closed. That goes
    for the first context, too: on a board it is the Design Blocks preview's, not the main drawing's. For the next engine
    build: `GetFullscreenQuad` and `g_fontTexture` per context. Tests: `gl-share.test.ts`, `e2e/ecad-window-moved.e2e.ts`.
75. **Design rules are put together rule by rule** (2026-12-24; for the next build, web part; `rules-merge.ts`, patch 0024; tests in 0023). The rules'
    room looked for the place of a change by the letters around it: a rule changed in two board windows at once put its value into another rule, and a
    rule was there twice when another window changed one beside it. Now a rule is one thing, by its name. The room gets the rules once iS1 PDM
    has them (`confirmed`), whole rules only. The same rule changed in two windows: nothing is written over, the room doesn't hear of it, and the user is
    told which rule (`"same-rule"`). Board Setup writes its whole text with OK: when another window's rules came while it was open
    (`kicadCollabHeaderBlocked`), its text counts as a change of the one it had read, so theirs stay. An engine that can't say so: `"put-back"`, as for the
    project file. A save that waited for the one before it no longer takes back what was heard meanwhile (the project file too).
76. **On a bad line the user's own save is never "a newer version on the server"** (2026-12-24; for the next build, web part; `save-retry.ts`). Every save
    without an answer is remembered (its SHA-256), not only the last one. One of them found on the server: its revision is the base, and the
    refused save goes over it at once. No answer to the question what the server has: "not saved", tried again, never a conflict.
77. **What KiCad deletes in a project's library is deleted** (2026-12-24; for the next build, web part; `project-file-gone.ts`, `project-file-sync.ts`, patch
    0025). A footprint taken out of a library was back when the project was opened again, and a renamed one was there under both names. A `DELETE` over the
    revision this window has takes the file out of the user's draft; Save to PDM deletes it in the vault (to its deleted items), after everything else is
    in; Discard brings it back. A newer version from another window or person stays, and that is said (`"not-deleted"`).
78. **Design blocks of the project are saved** (2026-12-24; for the next build, web part; patch 0026). `design-block-lib-table` was refused by iS1 PDM Web, and the
    files of a block (`Library.kicad_blocks/Block.kicad_block/`: sheet, board, `.json`) were never sent. They are no sheets of the schematic.
79. **OK in Schematic Setup and Preferences needs no gigabytes** (2026-12-24; for the next engine build; `patches/kicad/0021`, `0022`,
    `wasm-functions.py`). KiCad built its table of simulation models then, 17 parts merged into one function of 1.6 MB, for which the browser's
    optimising compiler needed 3.8 GB for half a second. The parts stay functions of their own, and no simulation values are looked up when there are
    no results. The build fails when a function of `kicad_editor.wasm` is over 1 MB.
80. **A board is painted once when it opens** (2026-12-23; for the next engine build, not compiled yet;
    `patches/kicad/0030-is1-board-painted-once-when-opened.patch`). KiCad painted a large board twice in full on the way, about a second
    each. The canvas's painting is held from the moment the board's file is read until the board is complete, by an object, so that
    an error or any other way out ends it and paints. Test: `engine-tests/paint-hold.test.ts`.
81. **Files are read in blocks** (2026-12-23; for the next engine build, not compiled yet;
    `patches/kicad/0031-is1-files-read-in-blocks.patch`). KiCad read a board's file twice, a call for every byte: to count its lines, then
    to parse it. Lines are now searched in blocks of 64 KB, and counted without being made. A reader that was given an open file reads
    as before. Test: `engine-tests/read-lines.test.ts`, against KiCad's own loop.
82. **Only the clearances that are drawn are evaluated at opening** (2026-12-23; for the next engine build, not compiled yet;
    `patches/kicad/0032-is1-clearances-of-what-is-drawn.patch`). KiCad evaluated the rules for every track, via and pad on every copper
    layer before it showed a board; by default it draws the pads' clearances only. After a change of the preferences what is drawn then
    is evaluated on the worker threads; before, KiCad did it item by item while painting. Any other one is evaluated when asked for.
83. **The net inspector's list is built once when a board opens** (2026-12-23; for the next engine build, not compiled yet;
    `patches/kicad/0033-is1-net-list-built-once.patch`): setting its filter text built it once more just before.
84. **The fonts a file names are searched in its bytes** (2026-12-23; for the next build, web part;
    `patches/pcbjam/0030-is1-fonts-searched-in-the-bytes.patch`). The page made a text of the whole file for it before every opening.
    Tests: `local-fonts.test.ts` in the patch.
85. **No text of a board is made for a 3D view that isn't open** (2026-12-23; for the next build, web part;
    `patches/pcbjam/0031-is1-no-text-of-a-board-for-the-3d-view.patch`): the bytes are kept until it opens. Test:
    `models-bridge.test.ts` in the patch.
86. **One edit costs what it changes, not what the board has** (2026-12-23; for the next build, web part;
    `patches/pcbjam/0032-is1-one-edit-costs-one-edit.patch`, `kept-children.ts`). For every edit the web part read the whole shared
    document to find what is inside the one part that was moved: a list of all items, who is inside whom in the document and in what
    KiCad last had, and a copy of the list; another window did so twice. In Node, 156,480 items: 340 to 530 ms per edit, now 2 to 7 ms
    (medians). Now that is kept from edit to edit (`KeptChildren`, one per document), and items are read when they are asked for. The
    rules of merging are the same. What is kept only says who may be inside whom; every answer is looked up in the document first, so
    something deleted or moved elsewhere is never in it. What could be missing is noticed: it hears each transaction before all others
    and knows the state it has heard up to; if the document is in another one, or in a transaction not told yet, everything is read
    again. A board made in slices (72) tells it slice by slice: nothing to read at the end (about 14 MB for the Jetson board's 376,771).
    Still read whole: at opening, when a library definition changes in another window (schematics), and the layout check of a window that
    gets an item drawn or deleted elsewhere (`repairLayoutY`). Tests: `is1-kept-children.test.ts` in the patch: random edits in three
    windows against a binding that reads everything (`OLD_BINDING`: against the file from before), and the number of items one edit looks
    at, the same on 200 and on 4,000 items.
    Open, in the engine: by its source KiCad doesn't report a track whose net alone changed because a pad with a net touched it. Then the
    shared document keeps the old net until that track is changed itself. Not confirmed in a browser yet.
87. **One item never costs a window the rest of a message** (2026-12-23; for the next build, web part;
    `patches/pcbjam/0033-is1-one-item-never-loses-the-rest.patch`, `web/agent-tools.ts`). When edits cross, a part in the shared document
    can name a pad that is gone. Showing it threw, and that window missed the whole message. The shortest way there (4 steps, every shorter
    one tried): one window deletes a part, another hears of it, deletes it too before its KiCad has shown it, and undoes that. Three causes:
    - What KiCad last had (`nativeView`) kept a deleted part's pads if the document had lost them already. An undo brought the part back, its
      pads were taken for "deleted by another", and were gone for everyone. Now an item goes out of it with all that is inside.
    - A removal waiting for KiCad was carried out though the item was back in the document by then. Now it isn't.
    - Two windows can be right at once: one deletes a part and undoes it, the other deletes a pad of it. Then the name stays without its pad.
    The last can't be cured, so it is shown without the pad. The document isn't cleaned: every window reads the same document by the same
    rule, so all show the same without writing; a window that only looks couldn't clean; and a pad on its way back by an undo elsewhere
    would lose its place in the part for good. Every item of a message is shown on its own: one that can't be is left out, the others go
    through. Both are said in the console, once each, also with the collab log off. The agent reads such a part without the pad, too.
    A window that opens with a file that still has the pad (or only looks, and gets the document later, 72) takes it off its board, too.
    Tests: `is1-gone-items.test.ts` in the patch: every sequence of up to 4 steps in two windows, random edits in three; no error, and
    all boards equal to the document. `is1-kept-children.test.ts` compares with the file from before (73): on boards where nothing crosses
    document, messages and KiCad's board are the same, with no exception but the test's own undo of the document.
    Not run in a browser. The strict readers (`docToFile`) still refuse a document with such a name.
88. **Library names are searched in a file's bytes, too** (2026-12-24; web part; `patches/pcbjam/0034-is1-library-names-searched-in-the-bytes.patch`).
    After opening, the page looks which libraries the file names. That made a text of the whole file, about 160 MB for a board of 85 MB, for a
    moment. Now blocks of 64 KB are searched one after the other, as for the fonts (0030). Test: `kicad-runner.is1-nicknames.test.ts` in the patch.
89. **A board with teardrops gets its shared document** (2026-12-24; web part; `web/late-board.ts`). KiCad writes teardrops without a number of
    their own. Since a board opens before its document (72) the document wasn't made at the first of them: the agent's tools refused such a board, and
    a read-only window didn't show what the other one changed. Now teardrops are left out of it, as they always were of the messages between
    windows: each window's KiCad makes its own from the pads and tracks, and none takes another's off its board. Any other item without a number
    still stops it. Tests: `is1-teardrops.test.ts` (patch 0035).
90. **Nothing of a board is kept for a 3D view that isn't open** (2026-12-24; web part;
    `patches/pcbjam/0036-is1-no-board-is-kept-for-the-3d-view.patch`). A board's whole text was held from its opening on, for the 3D view's search
    for models: 160 MB for a board of 85 MB (since 0031 its bytes, 85 MB). Now the file is read again when the view opens first, so a model
    that came with a later save is found, too.
91. **A part of several units has its marks and its name in the agent's reports** (2026-12-24; web part; `web/agent-tools.ts`, `web/agent-read-doc.ts`).
    With the schematic editor open KiCad names each unit ("U40A"), the files and the document name the part ("U40"): the report found no marks
    for it ("in BOM" though not fitted) and no U40. Now the engine's name is put back to the part's, marks are looked up for each unit, and
    "U40A" is understood wherever the agent names a part to read, select or change (all its units for its fields, that unit to select).
92. **No unit test of the editor fails by habit any more** (2026-12-24; tests only; `patches/pcbjam/0037-is1-tests-say-what-this-editor-says.patch`). 41
    of PCBJam's tests expected its name, its pages or the order of things before our changes. They say what this editor does now.
93. **An engine that stopped is the page's to answer** (2026-12-24; for the next build, web part; `host-bridge.ts` `hostStopped`). PCBJam's memory watch
    left for its airlock page at every abort; within the PDM's page the browser refused that page, and the editor came back without the last edits and
    without a word. The page is told instead (once; whether memory was refused, the engine's size, a save on its way), loads the last draft and says
    what is lost. An error of a script no longer loads the editor again. Tests: `host-bridge-stopped.test.ts`, `e2e/ecad-abort.e2e.ts`.
94. **The drawing stays after Fallback Graphics was on** (2026-12-24; web part; `web/gl-share.ts`, B-064). Preferences › Fallback Graphics closes the
    drawing area, switching back makes a new one. The rectangle and the font's texture that KiCad makes once (74) were gone with the closed one,
    and nobody had asked for a copy: the drawing was black. Now what a drawing area made and never deleted is read when it is closed: only
    small buffers and textures that were given a picture, never the drawing's own. Tests: `gl-share.test.ts`, `e2e/ecad-fallback-graphics.e2e.ts`.
95. **KiCad's message on opening is in front at once** (2026-12-24; web part; `patches/pcbjam/0038-is1-message-on-opening-in-front.patch`, B-137). A board of
    an old KiCad stops its opening on a message. The page went on, asked the engine for room for docked panels and waited 10 s for an answer that
    can't come while KiCad waits for the user, with the loading cover over the message. Now the cover steps aside while a dialog of KiCad's is up,
    in every window (a read-only one did so for its lock already). Tests: `open-flow.test.ts` in the patch, `e2e/ecad-old-board-message.e2e.ts`.
96. **A window in front lies in front whole** (2026-12-24; web part; `web/gl-follow.ts`, B-065). wx.js gives every drawing area but the first the highest
    layer number a browser has, and no window can be raised above that: a newer window's drawing (3D viewer) showed through an older one in front of
    it (Footprint Editor). Now the windows get small numbers in their order, and each drawing area the one right above its own window's, below the
    next window; the main window's lie below all. Which window an area is in, wx's registry says; as long as it can't be told for
    one that is shown, no number is changed: a message with a small one would lie behind that drawing.
    Tests: `gl-follow.test.ts` (windows raised in turn, a dialog and a dropdown above), `e2e/ecad-windows-raised.e2e.ts`.
    Two windows at exactly the same place and size (Footprint Editor and 3D viewer open so) are told apart by the order they were made in, which the page
    and wx's registry share: wx has no titles of its frames, and the one raised stayed behind the other (2026-12-24, after is1.42).
97. **A user's own editor settings are there again** (2026-12-24; web part and iS1 PDM Web's server; `web/user-settings.ts`,
    `patches/pcbjam/0039-is1-own-settings-stay.patch`, `server/src/ecadUserSettings.ts`, B-116). KiCad's settings files were only in the page's memory.
    Now a named list of settings (`KEEP`: panels, colours, grid, display, editing, mouse; not the window's place, last files or searches) is kept by
    iS1 PDM for each user, put into the files before KiCad starts, and what KiCad writes is sent, only what changed. Nothing stays in the browser.
    An editor still open after somebody else signed in saves nothing for them (409); a refused save goes with the next change. No answer in 4 s: KiCad's defaults, and that window saves nothing. A
    broken file is dropped with a line in the log; after two starts that stopped on the way the next one goes without the settings.
    KiCad writes these files with OK in Preferences. What is only switched at a toolbar (a panel shown or hidden) is written with it, not before:
    KiCad does that when its window is closed, which never happens in a browser. For the next engine build: an entry that writes them.
    Two windows: each sends what changed in it, the last one stands. Tests: `is1-user-settings.test.ts` in the patch,
    `server/test/ecadUserSettings.test.ts`, `e2e/ecad-own-settings.e2e.ts`.
98. **While a file's opening waits on KiCad's message, only the message is used** (2026-12-24; web part; `web/load-message.ts`, B-066). A message box holds
    KiCad on a desktop; in the browser the rest of the editor went on, on a file read by half: with a schematic whose sheet is missing, Place Symbol
    then ended the engine in older browsers. Presses and keys for the rest of KiCad go nowhere until the message is answered, as long as
    a window of KiCad's is really shown on the page (one only in KiCad's list holds nothing back); the page's own panels
    aren't touched. The cause within the engine isn't known. Tests: `load-message.test.ts`, `e2e/ecad-load-message.e2e.ts` (`E2E_CHROME`).
99. **A file that KiCad hasn't opened is nobody's** (2026-12-24; web part; `patches/pcbjam/0047-is1-a-file-kicad-did-not-open.patch`, `web/host-bridge.ts`,
    `web/late-document.ts`, `web/late-start.ts`). KiCad's question while it opens a file ("Undefined Layers Warning") answered with Cancel, or a file it
    can't read, leaves an empty board without a name. KiCad says so, and nobody listened: the editor was "ready", the empty board could become the
    file's shared document and empty it in another window, and Ctrl+S asked for a file's name. Now nothing KiCad writes from there on is sent, what is
    shared is let go, tool calls are refused, and the page covers the editor: "The board wasn't opened." with "Load it again" (`not-opened`).
    Whoever waits for that editor (moving to KiCad 10, an agent's call) is told at once, not after three minutes.
    Tests: `open-flow.test.ts`, `save-flow.test.ts`, `is1-late-start.test.ts` in the patch, `late-document.test.ts`, `host-bridge-settled.test.ts`.
100. **A schematic KiCad can't read isn't "none"** (2026-12-24; web part; `web/easyeda-source.ts`, B-186). KiCad's EasyEDA importer answers "no schematic" both
    for a file without one and for one it can't read (`SCH_IO_EASYEDA::CanReadSchematicFile` drops every error), and the import's report said "No schematic in
    the project." When KiCad finds none, the page looks into the file itself (.json, .zip, a .zip in a .zip): is there one, the report, the dialog and the
    agent's answer say that KiCad can't read it. Reading it is for KiCad's importer. Test: `easyeda-source.test.ts`, `e2e/ecad-altium-real.e2e.ts`.
101. **The project's design blocks are in the schematic editor's panel after a reload** (2026-12-24; for is1.43; `patches/kicad/0038-is1-design-blocks-of-the-project.patch`,
    B-183). KiCad fills the panel when the window is made, before the project is there, and later only while it is showing. It is filled now whenever
    the libraries are loaded, as in the board editor. A preload asked for while another one runs is made after it, not dropped: a project
    opened at that moment stayed without its libraries, in both editors. Tests: `engine-tests/design-block-preload.test.ts`; the browser case is
    in `e2e/`.
102. **Enter answers KiCad's message boxes** (2026-12-24; web part; `web/load-message.ts`, B-176). A board of KiCad 5 opens on a message whose OK has the keyboard:
    Space and Escape answered it, Enter did nothing. The engine cancels the browser's own Enter on a button (`src/wasm/app.cpp` KeyCallback), and its
    buttons only listen for clicks (`src/wasm/button.cpp`). The page presses the focused button of a message box now; one press answers one message, a
    key held down no second one. Other dialogs are as they were ("Set Hotkey" takes Enter as a key): for the engine. Tests: `load-message.test.ts`,
    `e2e/ecad-old-board-message.e2e.ts`.
    2026-12-25: the message is found by its place and size, not its title: KiCad's list of windows has no titles, so Enter still did nothing in the real
    editor. A question with more than one answer takes Enter only after the user went to one with Tab or an arrow.
103. **An EasyEDA Standard backup brings its schematic** (2026-12-24; for is1.43; `patches/kicad/0039-is1-easyeda-schematics-in-a-zip.patch`, B-196). KiCad's
    schematic importer reads a .zip, but named only .json as its files: of a backup (.zip) only the board came. Test: `e2e/ecad-altium-real.e2e.ts`.
104. **The file to open is fetched while the engine starts** (2026-12-24; web part; `patches/pcbjam/0048-is1-board-fetched-before-the-engine-is-up.patch`, F-043). It was
    asked for only when the engine was up. The bytes fetched and the version they belong to stay together: a file somebody saves in between opens as it was
    fetched, and the next save meets the newer version as ever. Fails the early fetch, it is asked for again as before. Test: `wasm/is1-read-ahead.test.ts`.
105. **The end of an opening is heard at once** (2026-12-24; web part; `patches/pcbjam/0050-is1-the-end-of-an-opening-is-heard-at-once.patch`, F-043). The page looked by the clock
    whether KiCad was done. It is woken by the end of the opening now, and looks for the engine's file system and the editor's window more often. What counts as
    done is unchanged. Test: `wasm/open-flow.test.ts`.
106. **No search for the libraries a design uses where nothing listens to them** (2026-12-24; web part; `web/company-libs.ts`, F-043). After opening, the whole board was searched for
    its libraries' names, for live updates of libraries that only PCBJam's own library server sends. Our libraries have none. Test: `web/company-libs.test.ts`.
107. **Another window is asked for the board's document while KiCad opens the board** (2026-12-25; web part; `web/late-start.ts` `askAhead`, `web/room-files.ts` `holdContents`,
    `patches/pcbjam/0051-is1-another-window-is-asked-while-the-board-opens.patch`, F-043). It was asked after the opening, with 0.3 s of waiting each time. Only the question goes
    out early: the board's seat is taken once it is open, as before, and an answer about other contents, or for a board KiCad didn't open, is dropped. Until the answer is
    settled, a save in another window doesn't change this one's contents: a document that followed the save is used, and with it the contents are the saved ones; without one the
    board is shown as opened and the user is told that it is an old state. Test: `wasm/collab/is1-late-start.test.ts`, every case with both ways of asking.
108. **A large copper area's layers are made ready for drawing at the same time** (2026-12-24; for the next engine build;
    `patches/kicad/0050-is1-copper-areas-drawn-layer-by-layer.patch`, F-043). KiCad gave one worker a whole zone with all its layers when a board
    opens and whenever its connections are built anew. Not compiled or measured yet; to be proven: the triangles of every layer as before, on all demo boards.
109. **The shadow of a locked text is drawn without making the outline of its letters** (2026-12-25; for the next engine build;
    `patches/kicad/0051-is1-shadow-of-locked-texts-without-outlines.patch`, F-043). It is only a rectangle around the text; KiCad united and widened
    the outlines of all letters for it, a third of the first painting of a large board with locked parts. Knockout texts as before. Compiled, not yet run in a browser.
110. **A large board doesn't stand still right after opening** (2026-12-25; web part; F-043). The document of a board above 10 MB was made at
    once although nobody needed it, 2.5 s in one piece for KiCad's Jetson demo board: for the page's guide, which asks for the stackup of a board
    with a USB pair (`web/agent-read-doc.ts` `waitsForDocument`, the mark `own` of a call; the Agent's question waits for the document as before,
    another window can hold an unsaved change), and for the schematic open beside it (`patches/pcbjam/0049-is1-the-schematic-needs-no-document-of-the-board.patch`).
    What is selected in one editor is selected in the other without it, by KiCad's cross-probe messages, and what is changed in the schematic,
    saved or not, comes into the board window's files as before, for Update PCB; missing on such a board until something
    has the document made, now also with the schematic open: the outline that shows the other editor's selection as well (in both editors). Tests: `agent-read-doc.test.ts`, `ecadCalls.test.ts`, `e2e/ecad-large-both.e2e.ts`.
111. **The notice for a browser that is too old names the browsers iS1 supports** (2026-12-25; web part; `patches/pcbjam/0052-is1-browsers-named-in-the-notice.patch`, B-170): Chrome,
    Edge and Firefox, no longer Safari. Test: `preflight/capabilities.test.ts`.
112. **A worker finds what the opening has to know of a large board's file** (2026-12-25; web part; `patches/pcbjam/0053-is1-what-the-opening-needs-of-a-large-file-by-a-worker.patch`,
    `web/room-files.ts`, F-043): its SHA-256 and the fonts it names, on the bytes fetched early (104). They go to the worker and back without a copy; other bytes are looked
    through anew, and lost ones fetched again. Files below 8 MB as before. Test: `wasm/is1-about-file.test.ts`.
113. **Opening a large board: items are sorted into the view once, and the drawing memory grows with one copy** (2026-12-25; for the next
    engine build; `patches/kicad/0052-is1-search-trees-rebuilt-only-when-items-moved.patch` and `0053-is1-drawing-memory-grows-with-one-copy.patch`,
    F-043). Compiled, not yet run in a browser; to be measured: up to 0.15 s and part of 0.09 s on the Jetson board.
114. **Comments pinned in the editor are kept in iS1 PDM** (2026-12-25; web part and server; B-204; `patches/pcbjam/0055-is1-comments-are-kept-in-the-pdm.patch`,
    `web/stored-comments.ts`, `web/stored-comments-bind.ts`, `server/src/ecadComments.ts`). PCBJam keeps them in a shared document on its server, which
    iS1 PDM doesn't have: they were gone with the last window of the browser. Now they are the design's review comments: everybody who may read the
    project sees and writes them, they are listed under Review, exported and deleted with the project, and kept read-only with a release. What isn't
    stored yet lies in the browser, says "not saved yet" and is sent again; what the server refuses stays with the reason. Boards above 10 MB and
    read-only views have them without the shared document. Gone: emoji reactions and "report", which nothing would keep. Tests: `stored-comments.test.ts`,
    `server/test/ecadComments.test.ts`, `e2e/ecad-comments.e2e.ts`.
115. **Update PCB asked again: what is new first, then the parts that go** (2026-12-25; web part; `web/agent-tools.ts`, `web/agent-safety.ts`, `lib/is1-update-lines.ts`). When the list is another one
    than the user allowed in iS1 PDM's panel, the editor's own box says what is new, counts, and names every removed part; KiCad lists those last. The page sorts with the
    same file (`web/src/agentPlain/updateLines.ts`). Test: `web/src/agentPlain/updateLines.test.ts`.
116. **A new interface beside KiCad's own** (2026-12-24; trial, web part; `new-look.ts`, `new-look-tools.ts`). On with `?look=new`, which the PDM page
    adds when the user chose it; KiCad's own interface stays the default and is untouched without it. KiCad's settings files are written before it
    starts (they live in memory only): one short toolbar with track width and via size, no bars at the sides, Properties at the right. A tool bar
    over the drawing (groups: hold, right click, arrow down) and, below it, the board's layers or the schematic's sheets run KiCad's actions by
    name; the room below is KiCad's second toolbar, empty. A read-only window has only what shows something; phones and tablets keep their layout.
    They let everything through under KiCad's windows, during a drag and while a dialog or a tool call runs. A build without what they need, or
    whose bars aren't there after 8 s: the page is told and loads KiCad's own interface.
    Each user's choice is on the server, and an administrator can forbid it (`server/src/ecadLook.ts`, 2026-12-25). The panels of the two interfaces
    are kept apart, all other settings belong to both (`user-settings.ts` `apart`, `together`; 97).
    What KiCad's own interface has only as buttons at the sides (grid, units, crosshairs, line and router modes, grouping, locking …) opens from the
    button at the right end of the tool bar (`new-look-more.ts`); the variant and "Override locks" are in the toolbar. `new-look-reach.test.ts` proves
    that every command of KiCad's menus, toolbars and lists (`kicad-reach.json`, made from the source by `kicad-reach.py` with each new KiCad) is there.
    For the next engine build: an action by name with an answer, the running tool and what is possible now, layer changes made by key. Tests:
    `new-look.test.ts`, `user-settings-looks.test.ts`, `e2e/ecad-new-look.e2e.ts`.
117. **What is switched outside Preferences can be written, and KiCad's own keys are known** (2026-12-25; for the next engine build, not compiled yet;
    `patches/pcbjam/0056-is1-own-settings-written-and-own-keys-known.patch`, `patches/kicad/0055-is1-settings-of-a-living-window.patch`, B-116). `Module.is1WriteUserSettings()`: KiCad writes the panels shown,
    their sizes and the grid when its window is closed, which never happens in a browser. `Module.is1DefaultHotkeys()`: the keys KiCad gives every
    command, so that only a user's own are kept (its hotkey file has all of them). The page asks whether they are there; an engine without them works as before.
    To prove with the built engine: a panel shown, the grid off and a panel made wider are there after a reload, in both interfaces; nothing is
    written while a board is only looked at; one key changed in Preferences is kept, and only that one; a menu open for 20 s is still open and its
    entry runs (KiCad made its menu bar anew whenever a living window's settings were written: kicad/0055).
118. **A sheet saved while another one is shown still reaches the open board** (2026-12-25; web part; B-203; `web/room-files.ts`, `web/room-windows.ts`,
    test in `patches/pcbjam/0057`). The board's window follows the sheet somebody shows, and lets go of it 30 s after nobody does. Saved after that, the sheet
    had other contents than the board knew, windows on other contents never share, and nothing of that sheet reached Update PCB any more until the board was loaded
    again. Now each save of a sheet is told to the project's other windows ("from these contents to those"), and a board goes on from there. Only a board, which never
    changes a sheet; a window that edits one still goes by what it opened itself.
119. **Every schematic of an EasyEDA archive is imported** (2026-12-25; engine of is1.43; `patches/kicad/0054-is1-easyeda-every-schematic-of-a-zip.patch`,
    `web/agent-engine-tools.ts`; B-197). KiCad's importer took the first schematic document of a .zip and left the others out without a word. Now the
    sheets of those that lie side by side are one design below one root. A .zip in the .zip is another project (EasyEDA's backup): the first one with a
    schematic is taken, the report names the others. No sheet gets a file name that the root, another sheet or another design in the folder has. A board
    with something odd in it no longer stops the schematic; a schematic without sheets has a message instead of a crash.
120. **A second key set beside KiCad's own** (2026-12-25; web part; `key-set.ts`). On with `?keys=second`, which the PDM page adds when the user chose
    it; KiCad's keys stay the default. For people who know other editors: Space turns, L changes the side, Q the units, G the grid, Shift+S one layer
    alone, 2 a via while routing. KiCad's `user.hotkeys` is written before it starts, only with what differs; a command keeps KiCad's own key as its
    second one wherever nobody else needs it. The user's own keys (97) go over it, and the set gives up a key they gave to something else; keys
    changed while it is on are kept apart ("second-keys.user.hotkeys.json") and never reach KiCad's own set. While something is drawn on the board Space
    changes how lines run (KiCad's Shift+Space) or does nothing: KiCad would turn the part under the pointer. "Reset to Defaults" gives KiCad's keys
    until the next load, and says so. On a Mac the four keys with Option are left out. An editor from before it shows no switch (`is1KeySet`). The
    choice is on the server (`server/src/ecadLook.ts`), apart from the interface's. Tests: `key-set.test.ts`, `e2e/ecad-key-set.e2e.ts`.
121. **A large board's shared document goes again when no other window is there** (2026-12-25; web part; `web/late-release.ts`, `web/window-stand.ts`,
    `patches/pcbjam/0058-is1-the-document-goes-with-the-other-window.patch`, B-208). The document of a board above 10 MB, made for a second window, stayed in
    memory until the first one was closed. Now it goes a minute after the last other window: each holds a Web Lock of its own (one that sleeps keeps it),
    KiCad has nothing left to do, and every item that ever came from outside is read back from KiCad (`kicadCollabTestItemBlob`) and compared, for
    KiCad leaves out what it can't read. In doubt it stays: also beside an editor from before this, and where the Agent or a check asked for it.
    A window that comes afterwards has a new one made from KiCad's own state. Tests: `wasm/collab/is1-late-release.test.ts`, `e2e/ecad-document-goes.e2e.ts`.
122. **The first use of the Agent or a second window doesn't stop a large board** (2026-12-25; engine of is1.44; B-206;
    `patches/pcbjam/0059-is1-the-items-of-a-large-board-in-steps.patch`, `web/late-board.ts`, `web/late-document.ts`, `web/layout-of.ts`). For the
    shared document KiCad wrote all items of the board in one go, and the page read the board's file again for its header: 2.45 s without an answer on
    KiCad's 85 MB board. Now KiCad gives its items in portions of some milliseconds, found by their number each time, and a worker reads the header. What
    is changed, undone or cancelled in between is reported by KiCad and applied before the document is given to anybody; an item in the user's hand is
    read when it is let go, but nothing is waited for without end; a board loaded again begins from the start. One item is written whole. Board Setup,
    whose first opening switched KiCad's reports on the same way, starts them without reading the items. Tests: `wasm/collab/is1-snapshot-steps.test.ts`
    (400 runs by chance, compared with the board as it is at the end). In the browser: with the 85 MB board the longest
    standstill fell from about 3.8 s to 0.35 to 0.65 s; two windows, items changed, deleted and undone between the steps: every item the same.
123. **A save on its way counts as a change** (2026-12-25; web part; `web/host-bridge.ts` `hostUnchanged`, `web/late-start.ts`,
    `patches/pcbjam/0060-is1-a-save-on-its-way-is-a-change.patch`). A window that answers late gives its shared document to a board where nothing was
    changed. That was read from KiCad's "*" alone, which is gone once the file is written, seconds before a large board has reached the server.
    Now an upload that runs, waits or was refused counts, too. Tests: `web/host-bridge-save.test.ts`, `wasm/collab/is1-late-start.test.ts`.
