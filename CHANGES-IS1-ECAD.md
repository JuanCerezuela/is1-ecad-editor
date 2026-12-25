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

Modified by iSolution for iS1 PDM, 2026-12-16 (first version, PCBJam v0.4.5, commit ad61129).
The changes are made by `rebrand.py` at build time; the exact result is `is1-ecad.patch` in the
source archive. KiCad's C++ sources, wxWidgets and the build of the WebAssembly are not changed.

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
   library of live simulation (`/is1-ecad/sim-library`, empty unless iSolution fills it: KiCad's
   own SPICE models run) is served by iS1 PDM too; hosted plugins (PCBJam services) are off.
3. **Served under `/is1-ecad/`.** The web editor's base path, its addresses
   (`/is1-ecad/projects/<project>/…`, scope `is1-ecad`), the memory "airlock" page and its icons
   follow that path; it reads projects from iS1 PDM (`/api/v1/ecad`) and its
   WebAssembly from `/is1-ecad/wasm`.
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
   `source.tar.gz` instead of PCBJam's site and repository. KiCad's own About dialog is unchanged.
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
