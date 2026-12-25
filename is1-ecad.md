# iS1 ECAD Editor: the KiCad editor of iS1 PDM Web

iS1 ECAD Editor is the schematic and PCB editor iS1 PDM Web shows at `/is1-ecad/`. It is
[PCBJam](https://github.com/PCBJam/pcbjam) (KiCad 10 compiled to WebAssembly, with a web editor
around it; GPL-3.0-or-later), built from source at a pinned commit, renamed and stripped of
PCBJam's hosted services. The engine is KiCad 10.0.9: PCBJam ad61129's kicad submodule (f8ddacd,
KiCad's tag 10.0.7 plus 168 PCBJam commits) with KiCad 10.0.9 merged in by our patch (Updating
PCBJam, "KiCad 10.0.9"); KiCad's libraries are a separate pin (`ECAD_LIB_TAG`, 10.0.9, Libraries). It is not PCBJam or KiCad and is not affiliated with their authors.

## Licence boundary

- **iS1 PDM stays closed.** The editor is a separate program under the GNU GPL v3 or later. The
  PDM does not link, import or bundle any of its code: the PDM page shows it in an `<iframe>` and
  the two talk only over HTTP (the editor reads and saves project files through the PDM's
  `/api/v1/ecad`) and `postMessage`. That is communication between separate programs, so the
  GPL covers only the editor.
- **What the GPL asks of us, and how it is met.** The editor is conveyed to every browser that
  loads it, so:
  - §6(d) corresponding source: `/is1-ecad/source.tar.gz` is served next to the editor, from
    the same place, at no charge; it holds the complete source of exactly what is served (below);
  - §5(a) notice of changes: `/is1-ecad/CHANGES-IS1-ECAD.md` (with date) and the patch in the
    archive;
  - §5(b), §4 notices: the licences of PCBJam, KiCad, wxWidgets and the MIT shared packages
    under `/is1-ecad/licenses/`, and in `licenses/dependencies/` the licence files of the
    libraries compiled into the wasm (ngspice: modified BSD and the others its `COPYING` lists;
    OpenCASCADE, Cairo, FreeType, HarfBuzz, Boost, ...), taken from their source archives; KiCad's own About dialog is unchanged; the editor's version
    badge links to an About/Legal page (`/is1-ecad/legal.html`) that says (as KiCad's About and
    Copy Version Info do): *"iS1 ECAD Editor © 2026 Solution.ONE GmbH. Modifications and browser
    integration. Based on KiCad © KiCad developers and PCBJam © its authors. Free software under
    the GNU GPL v3 or later, with NO WARRANTY. Source code:
    https://github.com/JuanCerezuela/is1-ecad-editor/tree/is1.<revision>"* (from 0.4.5-is1.30: the
    build fills in IS1_REVISION; the tag's GitHub release carries source.tar.gz, which is also
    still served here) and, with the
    libraries served, *"KiCad libraries © KiCad contributors, CC-BY-SA 4.0"* with the
    exception and links to the three licences (symbols, footprints, 3D models): see Libraries.
- Keep it that way: no PDM code in the editor's tree (changes go through
  `scripts/is1-ecad/rebrand.py`, which is part of the published source), and no editor code in
  `web/src` or `server/`.

## Building

```
scripts/build-is1-ecad.sh                      # everything, a few hours the first time
BUILD_DIR=/mnt/big/is1-ecad scripts/build-is1-ecad.sh  # the work tree on another disk
scripts/build-is1-ecad.sh --only rebrand,web,assemble  # after a change of the rebrand only
docker build --build-context ecad=$HOME/.cache/is1-ecad-release/<commit> -t is1-pdm-web .
ECAD_DIR=$HOME/.cache/is1-ecad-release/<commit> scripts/deploy-iedemo.sh build   # solidcraft-pdm
```

The script's header lists the steps (fetch, source, rebrand, wasm, web, libs, assemble), the
pinned commits and the environment it reads. It refuses to start with less than 55 GB free with the default apps (45 for the editors
alone; most of it goes to Docker's data root: PCBJam's build keeps its dependencies and KiCad's build tree
in named volumes, removed at the end unless `ECAD_KEEP_VOLUMES=1`), caps the builder at 20 GB of
memory and six compile jobs, and waits for an iS1 MCAD build to end (one heavy build at a time).
A private build (another `BUILD_DIR` and `ECAD_OUT_ROOT`) names its own Docker build cache with
`ECAD_COMPOSE_PROJECT` (default `is1-ecad-<commit12>`, the shared one). KiCad's About dialog shows
the version compiled into the wasm: assemble refuses a wasm of another version than the build's
(a web-only build after a bump of `IS1_REVISION`) unless `ECAD_ALLOW_OLD_WASM=1`; BUILD-INFO.txt
says which (`wasm-kicad-version`).

The result, `~/.cache/is1-ecad-release/<PCBJam commit>/`:

| Path | What |
|---|---|
| `index.html`, `assets/`, `recover.html`, ... | the web editor (Vite, base `/is1-ecad/`) |
| `wasm/<hash>/` | KiCad in WebAssembly: `kicad_editor` (the four editors), `ngspice_service` (the simulator's engine), `calculator` (PCB Calculator), `wx.js`, `images.tar.gz`, ...; the folder is named after their content (16 hex of a sha256), and the build's hashed `assets/main-*.js` names it, so a browser never pairs one build's cached `kicad_editor.js` with another build's `kicad_editor.wasm` (an abort at start: "No EM_ASM constant found", then "unreachable") |
| `sim-library/` | the simulation library live simulation reads: `current.json` + a snapshot; empty unless `ECAD_SIM_LIBRARY` names a folder |
| `brand/`, `favicon.*` | iS1 ECAD Editor's icons |
| `legal.html`, `licenses/`, `LICENSE`, `CHANGES-IS1-ECAD.md`, `BUILD-INFO.txt` | notices |
| `source.tar.gz` | the complete corresponding source |
| `*.br`, `*.gz` | precompressed copies for the server to send |

The build fails if `pcbjam.com`, a Sentry or Better Stack endpoint or an analytics service is
anywhere in what is served (the wasm's strings included), or if a page still names PCBJam.

## What the server must do (the adapter, not this script)

- Serve the folder at `/is1-ecad/` with `Cross-Origin-Opener-Policy: same-origin` and
  `Cross-Origin-Embedder-Policy: require-corp` (KiCad's threads need a cross-origin-isolated
  page; the worker script `wasm/<hash>/kicad_editor.js` must carry them too), except `/is1-ecad/recover`
  (→ `recover.html`), which must be served **without** them (it exists to leave the isolated
  process when the browser runs out of memory), but **with** them when it is framed (`Sec-Fetch-Dest: iframe`). The PDM page that holds the iframe must allow
  that isolation as well.
- Workers: the simulator (`ngspice_service`, with its own threads), live simulation and the 3D
  service start Workers from `blob:` URLs that load `wasm/*.js` with `importScripts`. A
  Content-Security-Policy on `/is1-ecad/` must allow `worker-src 'self' blob:`,
  `script-src 'self' 'wasm-unsafe-eval' blob:` and `connect-src 'self'`; nothing else is needed
  (every request is same-origin: wasm, libraries, simulation library, API).
- `/is1-ecad/libs/` from `ECAD_LIBRARY_DIR` (KiCad's official libraries, published apart: see
  Libraries), with the same isolation headers, `Cache-Control: immutable` and the
  `Content-Encoding` the publish recorded (`_uploads.json`).
- `wasm/<hash>/` with `Cache-Control: public, max-age=31536000, immutable` (it never changes; the
  ~56 pthread workers load `kicad_editor.js` again each and must not reach the server).
- `sim-library/current.json` with `Cache-Control: no-cache` (it names the current snapshot);
  the snapshot folders never change.
- Single-page routes: `/is1-ecad/projects/<project>/<file>` and `/is1-ecad/projects/<project>/-/<tool>`
  answer `index.html`. The router has no basename (Vite's base is `/is1-ecad/`): it sees the whole
  path, so `is1-ecad` is the scope of every project (App.tsx's `/:scope/projects/:name/*`), as it is
  for PCBJam's `currentScope()` (the path's first segment) and the API calls
  (`/api/v1/ecad/api/scopes/is1-ecad/projects/…`). Hard navigations go through `withBase()`, which
  leaves these already based paths alone.
- `wasm/<hash>/images.tar.gz` is sent as raw bytes, without `Content-Encoding` (the editor unpacks it).
- The editor calls `VITE_API_BASE_URL` + PCBJam's contract paths, i.e.
  `/api/v1/ecad/api/projects`, `/api/v1/ecad/api/projects/:project/files/*`, `/api/v1/ecad/api/me`,
  and so on (web/pcbjam-shared in the source).

## iS1 ECAD Viewer (View)

View on a KiCad design (the gate card, the Data tab's rows and ECAD card, the design panel, board
links) opens `/projects/:id/ecadview?path=…` (`web/src/ecadview/`), not the editor: a read-only
viewer written for iS1 PDM Web. A Web Worker reads the `.kicad_sch` / `.kicad_pcb` (KiCad 6–10, and
KiCad 5 boards; KiCad 5 schematics through the editor's converted copy in `<folder> (iS1 ECAD)`)
into typed arrays (strokes, pads, triangles per layer) that WebGL2 draws: instanced pads, vias and
strokes with anti-aliased edges, zones triangulated once. Copper and the outline come in the first
frame, the rest in the next. The file is read with `download?view=1` (sealed for demo projects,
masked per user), so nothing new on the server.

- Cache: the read drawing per user, file and version hash in IndexedDB (`is1-ecadview`), and the
  last few in memory. The Data tab and the gate card load the viewer's code and worker and read the
  drawing while the browser is idle (hover on View too), with the designs list already on the page,
  so the click paints from memory before the rest of the viewer loads; the server's current
  version is checked after the first frame and the drawing replaced only if it changed. Sealed files
  are never cached.
- Edit in iS1 ECAD Editor goes to `ecadUrl(...)`; while a writer views, the editor's scripts and
  wasm are fetched at low priority (`prewarm.ts`; `localStorage["is1-ecad-prewarm"]="0"` turns it
  off). Keeping editors alive is the editor page's job, not the viewer's.
- Text: KiCad's Newstroke font (CC0 1.0), laid out with KiCad's metrics. TrueType faces (KiCad 7+)
  are drawn with the browser's font when it is installed (rasterised in the worker, cap height =
  the text size), otherwise with the stroke font. Triangulation: earcut (ISC, via three's
  `Earcut.js`, MIT). The rest is our code.
- Also drawn: dimensions (KiCad 5's lines; 6+ aligned, orthogonal, leader, centre, radial built as
  KiCad does), targets, pictures (PNG/JPEG at their ppi and scale), tables, rule areas (outline and
  hatching; the schematic's as their outline).
- Not drawn: groups' frames, netclass and directive flags, intersheet references,
  zone outlines of copper zones (their fill is), text effects of TrueType text (overbars,
  sub/superscript: plain).
- Tests: `web/src/ecadview/*.test.ts`, `e2e/ecad-viewer.e2e.ts`; `scripts/ecadview/bench.ts`
  (timings per file) and `fidelity.ts` (pixel diff against `kicad-cli` plots).

### iS1 ECAD Compare (two versions of a KiCad project)

`/projects/:id/ecaddiff?path=…&from=…&to=…[&kind=sch|pcb][&item=…]` (`web/src/ecadview/diff/`), also
inside the design panel's Compare tab for KiCad designs (Altium and other files keep the thumbnail
comparison), from *Compare with previous* on a row of the design's history, and from *Compare with
rev …* on a release page. `from`/`to`: a version number, `latest`, or `rev:<revision>` (a
release's revision is its version). Read access is enough; nothing is exported or downloaded.

- Files: the design at the exact version; the other KiCad files of the folder (the sheets, the
  board) as they were when that version was made (newest version before the next version of the
  design, for a release before its release time), as the BOM comparison does. Fetched with
  `designs/download?view=1&hash=` (the viewer's route): no new server route.
- In the worker (`run.ts`): both versions parsed once, the hierarchy followed (every sheet instance,
  references per instance), the drawing built with each instance tagged with the item that drew it
  (`SceneBuilder.tagOwners`, `keys.ts`: symbols, footprints, labels, sheets and zones by uuid;
  wires, tracks, vias and graphics by geometry), then compared (`compare.ts`): components / footprints
  by sheet path + uuid, else reference (value, footprint, fields such as MPN, position, rotation,
  mirror, side, DNP, pad nets); nets from connectivity (`nets.ts`: wires, junctions, labels, power
  symbols, hierarchical pins; matches KiCad's netlist on a 135-net project), renamed nets matched by
  members; tracks and vias per net and layer (a renamed net is one row, not every track again);
  zones, board outline (with its size), graphics per layer, sheets, notes. Rows grouped, each with its
  box; the statuses go into the drawing's net slot and the WebGL shader colours by status (added
  green, removed red, changed amber, unchanged grey; the older place of a moved item as a faint
  red ghost; what changed at least two pixels wide).
- Overlay (the newer drawing plus what is gone) or side by side with one view (pan, zoom, pinch
  synced); per sheet; on boards layer sets (front, back seen from below, copper, silkscreen,
  outline, all) and each layer on its own. J/K next/previous change, F fit.
- Demo projects: the files never leave the server for their visitors (`demo-pictures`), so they get
  no comparison (the page says so; the Compare tab keeps the thumbnails); administrators compare.
- Not compared: buses as nets (bus members), changes only inside `lib_symbols` (a symbol's
  library drawing), KiCad 5 schematics; TrueType text and pictures are drawn from the version shown
  (not coloured). Review comments can't be attached to a comparison row (pins are page/3D points).
- Tests: `web/src/ecadview/diff/compare.test.ts` (fixtures in `fixtures.ts`), `e2e/ecad-diff.e2e.ts`
  (`ECAD_DIFF_REAL=<KiCad folder> ECAD_DIFF_REAL_V2=<changed .kicad_pcb>` for timings on a real board).

## Libraries

KiCad's official libraries are one global set for every company and every editor session; the
company's own ECAD library is one more set per PDM instance; a project's own libraries stay the
project's files. A part's own models (its SPICE model, its own symbol, footprint and STEP) stay
attached to the part (part-models), not here.

**How PCBJam loads libraries** (commit ad61129, read from its source). KiCad's global
`sym-lib-table` and `fp-lib-table` are written at boot into the wasm file system
(`wasm/boot.ts`) from a `LibsSource` (`wasm/libs/source.ts`): one row per library, type `PCBJAM`
/ `PCBJAM_FP`, URI `/mnt/pcbjam/<id>`. KiCad's lib plugins call back into JavaScript
(`window.kicadLibs.request`: list, bodies, get, save, delete, index) for every library access, so
no library file is in the wasm file system and nothing is in the editor's bundle. With
`VITE_LIBS_SOURCE=cdn` the source is `cdnLibsSource`: a top `manifest.json`, then per library on
its first use one `bundle` (all its items), kept in IndexedDB under the tag (a warm open fetches
nothing), plus `fp-index.json` for the footprint filter; the library index (libs 0028) is built
in the browser. 3D models: every `KICAD*_3DMODEL_DIR` points at a lazy folder
(`wasm/libs/models-bridge.ts`); a board's referenced models are fetched one file each through
`cdnModelsSource` (per-library manifests, bodies by SHA-256), kept in IndexedDB. Before this
change the build bundled the symbol and footprint set into the editor's release (`libs/`, raw,
~530 MB with gzip copies) and had 3D models off.

**What iS1 changes: lazy libraries** (`scripts/is1-ecad/web/lazy-libs.ts`, in the tree as
`wasm/libs/is1-lazy-libs.ts`). PCBJam's boot warmed every library of the open editor's kind
(presync: 155 footprint or 223 symbol bundles) and then built the library index from every
symbol and footprint bundle, so opening a board or a schematic sent ~170-210 requests in its
first 10 s and ~230-450 in its first minute: more than the per-address limit in front of the PDM
(80 in 10 s, 300 a minute). iS1's editor starts with the library list and one combined index of
every library's items (`/is1-ecad/libs-index/<tag>/index.json`, ~0.6 MB brotli, built with the
editor by `scripts/is1-ecad/web/build-libs-index.ts` from the published bundles with PCBJam's own
indexer): the choosers list and search all libraries from it, and a library's bundle is fetched
the first time one of its items is opened. Without the index (an editor built before the
libraries were published) a chooser indexes a library from its bundle when it asks for it.
3D models are fetched when the 3D view or an export needs them, in every session (PCBJam
prefetched a board's models at project open except in read-only viewers). Measured on KiCad's
pic_programmer demo (headless Chromium, cold cache, requests reaching the server): board 172 →
~45 in the first 10 s, schematic 210 → ~45.

**What is bundled, what is served.**

| What | Where | Size (measured at 10.0.5) | Loaded |
|---|---|---|---|
| The editor (wasm, JS, images) | the editor's release, `ECAD_DIR` | ~1 GB | at open |
| KiCad symbols (223 libraries) and footprints (155) | `ECAD_LIBRARY_DIR/libs/kicad/<tag>/`, at `/is1-ecad/libs/kicad/<tag>/` | ~420 MB raw, ~15 MB stored brotli | a library's bundle on its first use (chooser, editor, placed symbols), then IndexedDB |
| Their combined index (every item's name, description, keywords, pins/pads) | the editor's release, `libs-index/<tag>/` | 11 MB raw, 0.6 MB brotli | at open (one request), then the browser's cache |
| KiCad 3D models (STEP, ~7,200 files in 105 libraries) | `ECAD_LIBRARY_DIR/libs/kicad-models/<tag>/` + `…/blobs/sha256/<hash>` | 3.4 GB raw, ~0.5 GB brotli (median model ~35 KB) | a library's manifest when a board refers to it, then each model a board shows, then IndexedDB |
| The company ECAD library | the vault, `ECAD_COMPANY_LIBRARY` (`Libraries/ECAD`) | small | the list at boot, a library (one request) on its first use; never cached in the browser |

The library folder is built by `scripts/build-is1-ecad.sh` (step libs; `ECAD_LIBRARY_OUT`,
default `~/.cache/is1-ecad-release/libs`; `ECAD_MODELS=off` leaves the models out) with PCBJam's
own `publish-libs.ts` / `publish-models.ts` (local layout, `_uploads.json` with each file's
`Content-Encoding`), once per tag: a published tag is never rewritten, a new KiCad library
release is a new tag next to it, so older editor builds keep theirs. Mount it read-only into
every PDM container of a host and set `ECAD_LIBRARY_DIR`; nothing is copied per company. The
editor build pins the tag (`ECAD_LIB_TAG`, written into `VITE_LIBS_MANIFEST_URL` /
`VITE_MODELS_MANIFEST_URL` and `BUILD-INFO.txt`).

### Which libraries are KiCad's own

The public parts library (`/library`, `server/src/publicLibrary.ts`) shows KiCad's official release and nothing else, and knows it by its
content: `server/data/kicad-official.json` has a hash of every library and every folder of 3D models per KiCad version
(`server/src/kicadOfficial.ts`). A library with one part changed or added isn't shown, wherever it lies; a version that isn't in the
list shows nothing. So with **every new tag**, after the steps libs and libs-report:

```bash
node --import tsx scripts/is1-ecad/kicad-official.ts <tag> ~/.cache/is1-ecad-release/libs ~/.cache/is1-ecad-build/cache/kicad-libs/<tag>
```

It compares every published symbol and footprint with KiCad's own file and every 3D model byte for byte, and writes only when all of them
match. KiCad's files are the ones the libs step unpacked and checked against `scripts/is1-ecad/kicad-libs/<tag>.json` (git blob ids of KiCad's
repositories). Commit the file. `server/test/kicadOfficial.test.ts` fails when the tag the editor build uses isn't in the list, and, with
`IS1_KICAD_LIBS=<published libraries>`, when the published libraries and the list don't match.

**Moving the tag** (10.0.5 → 10.0.9 on 2026-12-17: 77 symbol, 41 footprint and 9 3D-model
commits; same file formats, symbols 20251024, footprints 20260206). A project never depends on
the published libraries to open: a schematic carries a copy of every symbol it places
(`lib_symbols`) and a board a copy of every footprint, so the editor draws, edits, checks and
saves them as before. What a library change does show: a symbol or footprint renamed or removed
in the new tag is "not found" when KiCad looks it up (the bridge answers `get` with no body,
KiCad's normal not-found): ERC reports it as a library-link warning (`lib_symbol_issues`),
Update Symbols from Library / Update Footprints from Library leave it unchanged and say so, and
Change Symbol offers the new name. 10.0.5 → 10.0.9 renames Relay:G6K-2 → Omron_G6K-2,
Relay:G6KU-2 → Omron_G6KU-2, Auxiliary_Items:MountingScrew → Mounting_Screw,
Logic_Programmable:PAL20RS10 → PAL20RS10xNS, and removes Logic_LevelTranslator:TXB0102DCT
(TXB0102DCU and TXB0102YZP remain); no footprint is removed. Browsers keep each tag's bundles
under the tag, so nothing of 10.0.5 is mixed into a 10.0.9 session. Where the libraries come from (`ECAD_LIB_SOURCE`, step libs): for a tag
with a pin, `scripts/is1-ecad/kicad-libs/<tag>.json`, from KiCad's own Docker image
(`kicad/kicad:<tag>-full` on Docker Hub, pinned by digest): `kicad-libs-image.py` unpacks its
`/usr/share/kicad/{symbols,footprints,3dmodels}` into the three repositories' layout (the
symbols are packed one file per library in the image, by kicad-symbols' own
`tools/kicad_lib_pack.py`; unpacking gives back the repository's files byte for byte) and checks
every file's git blob id against the pin, which was made by comparing the image with the tag's
trees (10.0.9: 22,937 symbols, 15,472 footprints, 7,258 3D models, all identical; the tag's
`tusb564.kicad_sym` comes out as `TUSB564.kicad_sym`, the symbol's name). The libraries'
LICENSE.md (the same file in all three repositories, unchanged since 10.0.5) is kept in
`scripts/is1-ecad/kicad-libs/`. A tag without a pin falls back to a git clone from gitlab.com,
whose robots.txt disallows automated clones: a person runs it (`kicad.json`,
`manual_download_commands`). Either way the result is
`$BUILD_DIR/cache/kicad-libs/<tag>/kicad-{symbols,footprints,packages3D}`. A new tag: pull the
`-full` image, unpack it, compare it with the tag's trees once, write the pin
(`kicad-libs-image.py pin <dest>`).

**URLs and caching.** `/is1-ecad/libs/kicad/<tag>/{manifest.json, fp-index.json, sizes.json,
<id>/manifest, <id>/bundle}`, `/is1-ecad/libs/kicad-models/<tag>/{manifest.json, <lib>/manifest}`,
`/is1-ecad/libs/kicad-models/blobs/sha256/<hash>`: public like the editor, same origin (the
editor's `connect-src 'self'` holds), `Cache-Control: public, max-age=31536000, immutable` (the
tag or the hash is in every address), ETag, `Content-Encoding: br` as stored (a client without
br gets it decompressed by the server). The publish scripts' `_uploads.json` and
`blobs/registry.json` are not served. `GET /api/v1/ecad/api/libraries` (signed in) says what
there is: each tag with its library and item counts, the tag the installed editor reads, the
licence and attribution, and the company libraries.

**The new interface.** Beside KiCad's own interface there is a second one: a tool bar over the drawing, the board's layers or the schematic's
sheets as tabs below it, Properties at the right (the editor's CHANGES, 116). Each user switches with the button in the editor's header or
More › Interface; what isn't saved is saved first, and the editor loads again. The choice is kept on the server, so it goes along to other computers;
KiCad's own stays the default. Panels are kept apart for each interface, all other settings belong to both (`web/user-settings.ts`). What is switched outside
Preferences (a panel, its width, the grid) and a user's own keys are kept with an engine that has `patches/pcbjam/0056`; KiCad's first write after
opening is only the starting point; it is taken within half a second, and not at all when the user has switched something before. An
administrator forbids it for everybody in Administration › Editors; `ECAD_NEW_INTERFACE=off` does for the installation. A choice made before has no
effect then and is there again when it's allowed (`server/src/ecadLook.ts`).

**The second key set.** Beside KiCad's own keys there is a second set for people who know other editors, with a switch of its own beside the
interface's (`scripts/is1-ecad/web/key-set.ts`; `PUT /api/v1/ecad/keys`). KiCad's keys stay the default. Keys a user
changes in Preferences with KiCad's set go along into the second one; those changed in the second one are kept apart and stay in it, so that they never
put two commands of KiCad's set on one key. While something is drawn on the board, Space changes how lines run or does nothing. With each new KiCad, `scripts/is1-ecad/kicad-actions.py` and `kicad-reach.py` make their lists anew, and the tests
`key-set.test.ts` and `new-look-reach.test.ts` say what no longer fits.

**The company ECAD library.** A vault folder, `Libraries/ECAD` by default (`ECAD_COMPANY_LIBRARY`;
`off`: none), made like any library folder; its folder permissions in iS1 PDM decide who reads and
who writes. Below it (subfolders allowed, e.g. `Symbols/`, `Footprints/`):

- `<Lib>.kicad_symdir/<Symbol>.kicad_sym`: a symbol library, one file per symbol (KiCad 10's own
  layout, recommended: each symbol has its own versions, releases and check-outs);
- `<Lib>.kicad_sym`: a symbol library in one file (works; a save is a new version of the file);
- `<Lib>.pretty/<Footprint>.kicad_mod`: a footprint library.

Each is a row of the editor's global tables named `Company_<Lib>` (`ECAD_COMPANY_LIB_PREFIX`; kept
when the name already starts with it), next to KiCad's, with ids `co-sym-…` / `co-fp-…`.
`wasm/libs/is1-company-source.ts` (ours, `scripts/is1-ecad/web/company-libs.ts`) wraps PCBJam's
`cdnLibsSource` (rebrand.py): KiCad's rows pass through untouched and read-only; the company's
are read from `/api/v1/ecad/api/company-libs` (a derived symbol comes with the symbols it derives
from), and KiCad shows them writable only to users who may write the folder. Saving a symbol or
footprint in KiCad's symbol or footprint editor is one check-in in the PDM (the file checked out,
the new version, checked in again; left checked out if it was yours; a new item: a new file;
KiCad's rename: a delete and a save; comment `Saved in iS1 ECAD Editor: Company_X:Name`). A
released or obsolete file, or one checked out by someone else, is refused with the reason in
the editor; releasing, revising and permissions are done in iS1 PDM Web like for any design. The
editor reads the latest version. The company footprints join KiCad's in the footprint filter of
Add Symbol (the merged footprint index); the library index of the choosers covers KiCad's only
(the company's are parsed when opened, which is quick for a company library's size). New company
libraries are made in the vault (a new `.pretty` or `.kicad_symdir` folder), not from the editor;
project libraries stay as they are (the project's `sym-lib-table` / `fp-lib-table`, Save to PDM).
**On the Libraries page** of iS1 PDM Web, "Company KiCad library" lists every symbol and footprint
with who added it and when (its file's first version) and its last change. A part's zip of KiCad
files dropped there (SnapMagic's "Download Symbol and Footprint", format KiCad) goes in in one step:
the symbol into a symbol library, the footprint into a footprint library, the 3D model into
`<Lib>.3dshapes/` next to it, the symbol's Footprint and the footprint's model set to point at them
(`${IS1_COMPANY_DIR}/<Lib>.3dshapes/<file>`). A new library (`SnapMagic` by default) needs write
access to the company folder. The editor's 3D view and STEP export fetch such a model when they need
it (is1.35, web part only): the first company footprint library carries PCBJam's path variable
(`paths`, libs 0020), the engine hands every `${…_DIR}/…` model to the page, and the page reads it from
`GET …/company-libs/models/<path below the company folder>`. Imports made before that wrote
`${IS1_COMPANY_MODELS}`, which the engine ignores: the server renames it in the footprints it gives the
editor; on a board that already has one, Tools › Update Footprints from Library brings the new name.
The routes are in iS1 PDM Web's docs/api.md.

**Agent tools.** `ecad_library search_library` searches KiCad's libraries and the company's
(results from the company marked `company: true` and listed first); `library_symbol` and
`library_footprint` read any library of the global tables through KiCad itself.

**Attribution.** KiCad's libraries are CC-BY-SA 4.0 with the KiCad libraries exception (designs
made with them are not bound by the licence). `legal.html` (the version badge's About/Legal page)
names them with links to the symbols', footprints' and 3D models' licences
(`/is1-ecad/licenses/`), and `ECAD_LIBRARY_DIR/licenses/` holds them next to the files.

**What the next build must verify** (none of this has run against a built editor yet):
`rebrand.py` applies (the two `config.ts` edits) and `tsc --noEmit` passes with
`is1-company-source.ts`; `publish-libs.ts --compress br` and `publish-models.ts` into one
`--out` (one `_uploads.json`) and their times (models: ~7,200 brotli files); the editor opens
`/is1-ecad/libs/kicad/<tag>/manifest.json` from the server (not its own `libs/`, which is gone)
and the browser takes `Content-Encoding: br` bundles under COEP; a board's 3D view fetches only
the models it shows; the company rows appear with `Company_` names, read-only for a reader
(KiCad's read-only banner, libs 0031) and a save from the symbol and footprint editors lands as
a new version in the vault; the merged footprint index is accepted by Add Symbol's footprint
filter (`v` with `+co:`); search_library returns company parts.

## Error reports, usage, problem reports

PCBJam's Sentry/Better Stack and Plausible modules are replaced by ours
(`scripts/is1-ecad/web/`); everything goes to the PDM that serves the editor, nothing to a third
party, and failures are ignored. Base: `/api/v1/ecad` (`VITE_API_BASE_URL`). Release:
`is1-ecad@<version>+<pcbjam sha7>`. Both POSTs are JSON, same-origin credentials, sent with
`fetch(keepalive)` or `navigator.sendBeacon` (on `pagehide`).

- `POST /api/v1/ecad/api/client-errors`, batched over about 2 s, at most 20 events a page:
  `{events: [{id, at, type, message, stack?, terminal?, cascade?, url, release, app?,
  breadcrumbs?: [{at, kind: "click"|"route"|"fetch", label?, path?, method?, status?}]}]}`.
  `at` is ms since the epoch; `url` has no query; messages and stacks are scrubbed of
  credentials; after a terminal wasm error later traps are only counted (`cascade`).
  `id` (a UUID) is what a problem report lists in `errorEventIds`.
- `POST /api/v1/ecad/api/usage`: `{event: "open", session, at, release, app?, project?,
  load_ms?, browser: {ua, memory?, cores?, webgl?}}` once the editor is ready (or after 2 min),
  and `{event: "close", session, at, release, duration_ms}` on `pagehide`.
- "Report a problem" is PCBJam's own (problem-reports 0001): ts-rest client at
  `/api/v1/ecad/api/problem-reports` (contract in web/pcbjam-shared), on in this build.

## Switching Schematic, Board and Route (one frame per editor)

The editor runs eeschema and pcbnew as separate page loads of `kicad_editor` (a fresh wasm instance
each, ~1-1.4 GB). The ECAD page (`web/src/pages/ecadFrames.ts`, `EcadEditor.tsx`) keeps one iframe
per editor: once the schematic and the board have each been opened, both stay alive and a switch
(the step bar, the header's Schematic/PCB, KiCad's own "Switch to PCB Editor", the agent's
`switch_editor`, exports that need the other editor) only shows the other frame. Measured with
rc14 on a heavily loaded machine: 0.04-0.1 s to the first paint (before: 2-4 s, a new instance and
~52 requests per switch). Route is the board's frame with KiCad's router (`pcbnew.InteractiveRouter
.SingleTrack` through `Module.kicadTestRunAction`), never a reload; Autoroute stays in the header.

- **Pre-warm**: when the first editor is ready and the browser idle (4 s, then `requestIdleCallback`),
  the other editor loads hidden, once per session; not with Save-Data, nor when
  `navigator.deviceMemory` is under 8 (Chrome's highest answer); `localStorage["is1-ecad-prewarm"]
  = "0"` turns it off. Not with a big board ("Big boards"), whichever editor is shown.
- **Memory**: at most the two editors. Under 4 GB (`deviceMemory`) only one lives (a switch reloads,
  saving first, as before). With both alive, `performance.measureUserAgentSpecificMemory()` every
  minute: over the budget (60 % of the device's memory) the hidden editor is saved and unloaded; an
  editor that runs out of memory (its error, or the airlock's `?oomRetry`) drops the hidden one and
  no second editor is kept for the session. An unloaded editor loads again when shown (the fallback).
- **The hidden editor** keeps its size (`visibility: hidden`, `inert`: no focus, clicks or 3D mouse);
  its animation frames are held back while it is idle (not while it loads or saves). `inert` doesn't
  stop the frame's own `window.focus()`: KiCad focuses its canvas while it boots, and a hidden editor
  would then get every key typed into the shown one (a focus move between two frames fires nothing
  on the page, and the shown frame can't take it back from inside). The page mutes a hidden frame's
  focus calls (its `window.focus` and `HTMLElement.prototype.focus`, same origin; set again on every
  load, restored when shown: `muteFocus`), and, as a safety net, checks every 250 ms and gives the
  focus back to the shown editor (`EcadEditor.tsx`, e2e `ecad-paste`: "the schematic pre-warming
  behind the board doesn't take its keys"). TODO: drop the 250 ms check once the muting has run in
  production for a while (or wx skips SetFocus in a frame told it is hidden).
- **Saves**: a switch doesn't wait for a save. The hidden editor's unsaved edits are saved into the
  draft in the background (its Ctrl+S); Save to PDM, Verify, Export and Close flush both editors.
  A frame that is replaced (another sheet, a device short of memory) is saved first, as before.
- **Update PCB from Schematic**: what one editor saves is copied into the other's memory file system
  (the same project paths; pcbnew re-reads the schematic from there on every update), so the board
  sees the schematic's last save without a reload; the agent's `update_pcb` saves the schematic first.
- Messages: each frame's messages are told apart by `event.source`; the page keeps each editor's
  state (ready, unsaved, refused save, crash) and shows the shown one's; the agent's tools, Verify
  and the palette talk to the shown editor. Both frames carry the frame guard (no "Leave site?").
- One wasm instance for both editors (desktop KiCad's kiway): `kicad_editor` already links both
  kifaces and pcbnew opens a hidden schematic frame for Update PCB, but showing a second top-level
  frame needs wx-dom (one canvas/DOM root per page), KiCad (raise/hide a player from the host) and
  the web shell (one tool, route, title, save and dirty tracking per page) to change: not done.

## Big boards

The page, both editors and the shared document live in one tab's JavaScript heap (about 4 GB in Chrome). KiCad's Jetson
demo board (84.8 MB, 376,771 items) ran out of it 8 to 10 s after "ready" (0.59.0, 0.60.0): the guide asked the editor for
the USB nets, and the answer parsed every footprint and kept it. Without that question it stayed open.

- **What the page asks by itself costs nothing, on any board.** The guide's net names come from the board's file in the
  editor's memory, 1 MB at a time (`ecadNetNames.ts`). No call to the editor's tools without the user that reads the whole
  design.
- **The agent's questions** (nets, summary, find components, select) read the document field by field and keep nothing
  (`agent-read-doc.ts`); the reports take one item after the other (`agent-tools.ts` `KEEP_ITEMS`). In a read-only view, which has no document, a
  board file above 10 MB is read in pieces (`BoardFile`), not made into one.
- **The other editor** isn't started by itself beside a board of more than 50,000 items (`ecadFrames.ts` `mayWarmBoth`).
  Where the count isn't known (a read-only view; the schematic is shown and the board would start), the board file's size
  decides: 10 MB. Neither known: not started. A switch loads it as usual.
- **"Describe a board"** doesn't compare a board file above 10 MB with what it drew: the panel says so, with "Compare now".
- Something left out for a board's size is said where the user would miss it, with a way to ask for it.

Tests, only when asked for (GBs of memory): `e2e/ecad-heap.e2e.ts` (`HEAP_BOARD`: the heap's peak while the board opens, in
the minute after "ready", and with an automatic draft) and `e2e/ecad-big-agent.e2e.ts` (`BIG_AGENT_BOARD`: the agent's first
questions). Not measured yet.

**Measuring an opening.** `scripts/is1-ecad/measure-open/run.sh` measures one build of the editor on a stack of its own, on a computer
that does nothing else: openings of the big demo boards, a trace of every thread, each demo board as the editor saves it with its DRC
and two pictures, and 50 openings in a row. Run it for the old build (`before`, and `again` for what differs by itself) and the new one
(`after`); `compare.mts` then says what was won and which board isn't the same any more. A change of the engine's opening counts as
done only when no board differs.

## Automatic drafts

The page saves what an editor holds into the user's draft by itself (the working copy on the server, NEVER a
version): 30 s after a change, at the next pause. `web/src/pages/ecadAutosave.ts` decides (pure, unit tested),
`ecadPause.ts` reads what the editor is doing, `EcadEditor.tsx` asks once a second and saves with the same
`save` message as before. `localStorage["is1-ecad-autosave"]`: "0" turns it off in that browser, a number is
the seconds after a change (the e2e tests).

- **Why never during a tool** (KiCad 10.0.9's sources): Save (`common.Control.save`) neither cancels nor commits
  a running tool. `TOOL_MANAGER::processEvent` offers the event to the tools first; the move tools, the router
  and the wire tool hand it on (`SetPassEvent`), and `BOARD_EDITOR_CONTROL::Save` / `SCH_EDITOR_CONTROL::Save`
  write the file as it is in memory, without asking whether a tool runs. The move tool moves the board's own
  items while the user drags (`edit_tool_move_fct.cpp`: `commit->Modify`, then `item->Move`), so the file gets
  the half-way position; `SavePcbFile` clears the modified mark, and Esc (`BOARD_COMMIT::Revert`) puts the item
  back without setting it again: a wrong draft, and nothing left to save. That is also so for a Ctrl+S pressed
  during a move. The router keeps its track in a world of its own: a Save then writes the board without it.
- **A tool running**: `Module.kicadPluginSelectItems("[0]")` answers `TOOL_ACTIVE` while KiCad's tool stack
  holds anything, else `INVALID` (an entry that is no text): refused before anything is selected, so the question
  changes nothing (`collab_presence_core.h` `pluginSelect`; `kicadPluginSelectVersion` must be 1: look at it again
  when PCBJam is updated). An editor that can't be asked is never saved by itself.
- **The router up without a track** (the Route step puts it up): the tool stack can't tell it from a track under
  way. Taken as a pause only after an Esc that reached it, until the next press or key. Someone who routes on
  and on without Esc gets no automatic draft until then. An export of the router's `RoutingInProgress()` would
  close that gap (an editor build).
- **Dialogs**: the frame's `pcbjam:editor-event` (`dialogShown` / `dialogClosed`, also those that don't block, as DRC
  and Find), and the wx scheduler's `modal` / `nested` waits. The 3D viewer and the library editors are windows,
  not dialogs. Also held: a button or finger down, an open menu, a text field typed in within 10 s, any key,
  press or wheel within 3 s, the pointer moving (until the change is 2 minutes old), a call of the agent's, KiCad
  at work.
- **The page**: not in a read-only or demo session, with the session ended or offline, in a background tab
  (KiCad gets no frames there), with one of its dialogs open, during Save to PDM (also from another window: it asks
  this one to save, then this one waits for its end, 60 s at most), checks, exports, imports.
- **At the latest after 2 minutes** (10 where KiCad stands still for over 2 s to write the file, or for a board over 10 MB until that is measured): a change that old no longer waits for the 3 s of rest, only for a moment between two actions (0.3 s after the last
  key, press or wheel, looked for four times a second). Everything else above still holds: never during a tool, a dialog or a drag, and the 20-fold wait after a slow save.
- **Cost**: KiCad writes the file on the editor's main thread, which the page and a hidden editor share: a save waits
  for the pause in both, one at a time. The next one comes at least 20 times the last one's duration later (10
  minutes at most). A save asked for meanwhile (a switch, Save to PDM) waits for the one under way. The console
  has both times: "draft written by KiCad (pcb) in … ms", "draft saved by itself (pcb) in … ms".
- **The top bar**: "Draft saved 14:32" ("✓ 14:32" on narrow and touch screens) for every draft the server
  confirmed; "Draft not saved" with the reason and the next try (10 s, doubling, 5 minutes at most), without a
  toast; the banner over the editor comes at the third failure, or at once when the server has a newer version.
  A refused file without new edits is handed to the editor's upload again (`kicadCollab.onSave`): KiCad's
  schematic editor takes it as saved and would write nothing ("Save again" had no effect there).
- **After a crash or a closed tab** the editor opens the draft, as before; new is the notice "You are working on your
  draft from …" with "No, open the version in the PDM" (throws the draft away, asked first; it waits while the crashed page still counts as open, 45 s, because the
  server keeps the draft that long). `draftAt` in the
  status says when it was saved.
- **Not covered**: what KiCad marks as changed while it converts a KiCad 5 file isn't saved by itself (it isn't
  the user's edit, and the two can't be told apart), so the first save of such a project is the user's. PCBJam's save hook keeps
  64 MB of files (`MAX_RETAINED_SAVE_BYTES`): a larger board isn't uploaded by any save, and only the editor's own
  status says so.
- Tests: `ecadAutosave.test.ts`, `ecadPause.test.ts`, `e2e/ecad-autosave.e2e.ts` (real editor; prints "[autosave-perf]").

## A picture of the board while the editor loads

`EcadStandIn.tsx`, `ecadStandIn.ts` (F-039; on: `PICTURE`; a browser's localStorage `is1-ecad-picture` "1" or "0" says otherwise). KiCad needs seconds for a large board, and holds the page meanwhile.
A board of 5 MB or more that this browser has opened before is seen at once: a drawing by our own viewer, by a worker (`ecadview/standIn.worker.ts`), over the editor's frame.

- **Which drawing:** made after an opening or a save, once the editor is at rest, from the bytes it has; kept in this browser under the bytes' SHA-256, the user and the reader's version. The file list says which bytes
  the server has (`hash`), and whether they are a draft's (`draft`). Another hash, or a draft: no picture. None for demo projects and for who sees iS1 IDs in place of part numbers.
- **It can be moved and zoomed**, nothing else: the frame is `inert`, no click or key is kept for later, Ctrl+S says that there is nothing to save yet, and a line says that editing starts in a moment.
- **It goes** once the editor is ready AND KiCad has drawn, at the same place; and at once when the editor stops or its page doesn't load, when KiCad hasn't opened the file or asks something, or when the server has other bytes by then.
  Its worker ends then, and gives its graphics connection back.
- **Memory:** only where the browser says 8 GB or more (Chrome and Edge; Firefox doesn't say).
- Tests: `ecadview/standIn.test.ts`, `e2e/ecad-picture.e2e.ts`, `e2e/ecad-picture-big.e2e.ts` (84.8 MB, in turns with and without).

## When the editor stops

KiCad's engine can abort (memory full, a fault). Nothing in it can be saved any more. PCBJam's own watch (`recovery/oom-watch.ts`) would leave for the
airlock page; within the PDM's page it tells the page instead (`host-bridge.ts` `hostStopped`, message `error` with `dead: true`, whether the engine
was refused memory, its size, a save still on its way). `EcadEditor.tsx` `engineStopped`, pure parts in `ecadAbort.ts`:

- what KiCad had written whole arrives first (`nothing-on-its-way`, however long it takes; the user can cut it short), also when another file of that save is
  refused; a refused one is only in that editor, so it isn't loaded again before that is saved after all or the user says so; short of memory, the hidden editor is saved and unloaded;
- the editor is loaded again with its last draft, at most twice in 5 minutes, then only by the user's click;
- a notice says when and why it stopped, which draft is loaded (each file's `draftAt` in the status, read then) and whether changes are lost. It stays until "I've read this", also after a
  reload of the page (sessionStorage);
- the server's log gets `ecad-abort` (editor, build, engine's memory, KiCad's last command, no names of the design). `ecad-freeze` comes when the
  watchdog finds KiCad stuck, and when it computed for 10 s or more without a break (long tasks: Chrome and Edge only). A freeze that never ends isn't reported.

Schematic and board are two engines, and one can stop alone. The Agent's turn goes on in the other (`ecadStops.ts`):

- only the calls sent to the stopped editor end, at once: which editor it was, that changes since the last save may be missing, that it is loaded again. The other editor's
  calls go on; when it has to make room for want of memory, it is saved and unloaded after they have ended;
- nothing is sent to a stopped editor: a change is refused at once, a look waits until it is loaded again;
- what may be missing is told to every open task of the Agent that has used that editor's design, once each, with its own next call that uses it or that switches editors, also when
  the editor is back by then; a task that never used it isn't held up. A change made by the Agent counts as saved
  only when the page knows it, so it can be told of one that is there;
- only an answer that reaches the Agent counts as told: not a look at a running check, the names read for a question, the selection before a message, or a call of a message the user stopped;
- Update PCB, a DRC with the schematic comparison and reading the schematic from the board are refused until the schematic is loaded again: the board's memory can still hold what was
  lost, as it had it live (PCBJam's sibling restage). When the schematic is ready again, the page copies its files over those;
- files for the PDM (`ecad_pdm_outputs` make) are refused while either editor is stopped, and once for every task that hasn't heard that changes may be missing;
- a hidden editor is unloaded for want of memory only once KiCad is at rest in it and has been asked what is unsaved; without rest or an answer it is saved as if something were, and
  stays when that fails.

An older build of the editor still goes through the airlock; framed, that page is answered isolated (`ecadIsolated`), or the browser refuses it.
Tests: `ecadAbort.test.ts`, `ecadStops.test.ts`, `host-bridge-stopped.test.ts`, `e2e/ecad-abort.e2e.ts`, `e2e/ecad-one-stops.e2e.ts`.

## Demo visitors: the demo jail

A demo visitor (no account, server/src/demoVisitor.ts) opens a demo project's KiCad design on
/demo/:id/ecad. What reaches their browser stays in the editor (server/src/demoJail.ts,
demoJailClient.ts, web/src/demoJail.ts):

- The project's files come only with the page's grant (`POST /api/v1/demo/:id/grant`, 10 minutes,
  bound to the visitor session, the project and the editor, renewed by the page), sent by the
  frame as `X-IS1-Demo-Grant` on a page's fetch (Sec-Fetch-* same-origin/cors/empty, Referer
  /is1-ecad/…). The address with the cookie only, or opened as a page, gives 403. Answers:
  `private, no-store`, inline, CORP same-origin.
- The server puts `/is1-ecad/is1-demo-jail.js` first into the editor's page for a visitor: it adds
  the grant and refuses downloads (links with `download` or to blob:/data:, dispatched or clicked),
  blob windows, the save and folder pickers, print and Ctrl+P, Ctrl+Shift+S, clipboard writes and
  reads (KiCad pastes its own copy), copy/cut, and KiCad's Plot, Print, Export ›, Fabrication
  Outputs ›, Save As, Save a Copy, Archive Project, BOM and Drawing to Clipboard menu entries
  (greyed; English names, the exits above hold in every language). Each refusal says "Export isn't
  available in the demo" in the frame and on the page. It sets `window.is1Policy = {exports:
  false, saves: false, demo: true}`.
- The frame is sandboxed (`allow-scripts allow-same-origin allow-forms allow-popups
  allow-popups-to-escape-sandbox`: no downloads, no modals) and gets no clipboard permission.
- Inside the editor (from the next web build, `is1-demo-lock.ts`, CHANGES-IS1-ECAD.md 48): with
  that policy the host bridge refuses "download" and leaves out the agent tools that return a
  file's content or make files. No engine (C++) change: KiCad's exports end in the page's
  download, window and clipboard calls, which the jail refuses.
- Saves are answered and discarded (nothing reaches the vault or the server's drafts).
- Only with an editor build that has the in-editor lock: BUILD-INFO.txt `demoLock=1` (written by
  build-is1-ecad.sh), or for builds before that line, version 0.4.5-is1.30 or later
  (server/src/ecadBuild.ts). With an older build demo readers and visitors get no iS1 ECAD Editor:
  no button, and the grant, entry step and editor address answer 409 `not-available`.

What remains: the files are in the visitor's browser while the editor shows them. Someone who
opens the developer tools can still read the page's memory, or replay the frame's requests while
the grant lives. The jail closes every way the product offers (downloads, exports, prints, the
clipboard, plain file addresses, caches), not a determined person's own tools.

## Messages with the PDM page (postMessage)

`src/lib/host-bridge.ts` (`scripts/is1-ecad/web/host-bridge.ts`), only when the editor is in a
frame, only with the same origin (`targetOrigin = location.origin`; incoming messages are taken
only with `event.origin === location.origin` and `event.source === window.parent`).

Editor to page, all with `source: "is1-ecad"`:

| Message | When |
|---|---|
| `{type: "ready", app}` | the editor can be used (load trace `ui:ready`) |
| `{type: "document", state, error?}` | the board's shared document, which comes after `ready`: `"none"` (a file above 10 MB: made when something needs it, and gone again a minute after the last other window when only that needed it), `"building"`, `"ready"`, `"failed"` (drawing and saving go on; `error` says why) |
| `{type: "dirty", dirty, app, file?, working?}` | the modified state changes, and in answer to `query`; `working`: `"command"` (a command of KiCad's or an agent's call runs), `"check"` (only a rules check) or `"input"` (used in the last 5 s): KiCad marks what comes of it as changed only when it is done, so the page asks for `settle` before it closes |
| `{type: "settings", why, file, project, rule?}` | what became of the project's settings where the user must know: `"same-setting"`, `"first-kept"`, `"put-back"`, `"own-project"`, `"same-rule"` (with `rule`: its name) (`ecadSettingsSaid.ts`) |
| `{type: "notice", why, uuid?, one?, other?}` | what else the user must know, said by the page in their language (`noticeSaid`): `"preparing"`, `"apart"`, `"old-state"`, `"save-board"`, `"same-number"`, `"mixed-up"`, `"not-shared"`, `"not-deleted"` (`one`: the file) |
| `{type: "sheet", file, ok}` | in answer to `{type: "show-sheet", file}`: the sheet is shown; `ok: false`: the open schematic has none in that file |
| `{type: "not-opened", app, file}` | KiCad hasn't opened the file: its question was answered with Cancel, or it can't read it. It shows an empty board or sheet then; nothing of that is saved, sent or shared, and every tool call is refused. The page covers this editor and offers to load it again |
| `{type: "saved", app, files: [paths], at, dirty}` | (`app`: the editor that says it; a hidden one speaks for itself. Each `save` the page asks for ends with one, `files: []` when KiCad had nothing to write, or with `save-failed`; never with the project file's answer alone, nor before KiCad has run the save. When it can't save now, or doesn't come to it within 110 s, there is no such word.) the PDM committed the PUT of these files (a save), sent as soon as the last upload of that save is confirmed; until then the document counts as unsaved (`dirty`) |
| `{type: "error", message}` | the wasm instance died (a terminal error); also if `save` cannot run |
| `{type: "stalled", seconds, on, dirty}` | KiCad has been stuck 20 s: a handler parked with no dialog open, no loop turning (the paste-move's sleeps) and no wait resolving; the page shows "The editor stopped responding" with Save and reload; a save that can't get through (KiCad's save runs on its own loop) is said, with Reload without saving |
| `{type: "stall-over"}` | it moves again (the page drops the notice unless a save and reload is under way) |
| `{type: "settled", after, id?, ms, dialog?}` | the engine has come to rest (from 0.4.5-is1.31; `src/lib/is1-engine-settled.ts`): `after: "boot"` once after `ready`, `after: "call"` after each `result` (with the call's `id`), `after: "ask"` in answer to `settle`; `ms` since then; `dialog: true` when KiCad waits in a dialog of its own. At rest for 500 ms without a break (after boot 1.5 s: PCBJam's start-up passes run on one-second timers, e.g. the format upgrade of an older file's shared document): no handler of KiCad's parked (but the library context, the frame wait, a dialog), no wait resolved, the main thread taking its 100 ms timer on time, the design's shared document there (for an open file, at most 15 s after `ready`) and unchanged (the editor fills it from KiCad a moment after KiCad is done: `docState`, the agent's "board unchanged since", follows it), no save uploading, no tool call running. Not seen: work on KiCad's worker threads alone. Not sent for an engine that died or does not come to rest within 120 s |

Keyboard focus: wx cancels every mousedown on KiCad's canvases, which would otherwise be what
moves the browser's focus back into the editor's frame; the host bridge takes the focus back on
any press in the editor (capture phase, `window.focus()` when the document hasn't it), and the
page gives it back to the frame when one of its own dialogs or menus closes.

Page to editor: `{target: "is1-ecad", type: "save"}` runs KiCad's `common.Control.save` (what
Ctrl+S does) through the merged editor's existing `kicadTestRunAction` export;
`{type: "query"}` (target optional) is answered with a `dirty` message;
`{target: "is1-ecad", type: "settle", id?}` with `{type: "settled", after: "ask", id?}` once the
engine is at rest. The end-to-end tests wait for `settled` instead of a fixed pause after `ready`
(`e2e/lib.ts` `saysSettled`: boot-retry, ecad-agent-tools, -args, -security; an editor before
0.4.5-is1.31 never says it: there they keep the pause).

Agent tools (the page relays them to the Agent: GitHub Copilot through iS1 Agent, or the PDM's
own models):

- `{target: "is1-ecad", type: "tools"}` → `{source: "is1-ecad", type: "tools", tools: [{name,
  description, input_schema, effect, actions}]}`: nine **group tools**, not one tool per
  operation. `input_schema` is `{type: "object", properties: {action: {enum: [...]}, args:
  {type: "object"}}, required: ["action"]}`; `actions` maps each action to its effect
  (`"read"|"view"|"change"`), and `effect` is that effect when all actions share it, else
  `"mixed"`. The page asks for approval per action (`actions[args.action]`), not per group.
  Each description lists its actions, one line each, and points to `ecad_help`.
- `{target: "is1-ecad", type: "call", id, tool, args, agreed?}` → `{source: "is1-ecad", type: "result", id,
  ok, result?, error?, files?}`. For a group: `tool: "ecad_board", args: {action:
  "move_footprint", args: {ref: "U1", x: 20, y: 30}}`; the action runs the operation listed
  below under its flat name, unchanged. `ecad_help {action: "describe", args: {tool, action}}`
  returns that action's description, its effect, the editor it needs and its exact JSON schema
  (`args_schema`); without `args.action`, the group's actions. An unknown action is answered
  with the valid ones; an action for the other editor (`ecad_board` in the schematic) says how
  to switch. The flat names (`ecad_move_footprint`, ...) stay callable with their own `args`,
  but are not listed. Calls run one at a time. In a read-only view (Open read-only, a reader) the
  shared document stays empty: the reads use KiCad's file of the board or of the sheet on screen
  instead (`agent-read-doc.ts`), so they answer as in an editing session, and changes say the view
  is read-only. Errors are sentences the model can act on
  ("U7 is on another sheet (power.kicad_sch): show it with ecad_zoom_to ... first"). Results are
  compact JSON; above about 24 000 characters a list is cut with `{items, truncated: true, total,
  note: "truncated to N of M; narrow with ..."}`.
  `agreed`: the user's yes in the panel to this very call (`true`), or to the changes of an Update PCB they were shown (their
  texts); the editor then doesn't ask for it again. It never comes from the agent's arguments, and another list of changes asks again.

Report tools, published on their own beside the groups (all read; `scripts/is1-ecad/web/agent-reports.ts`
computes, `agent-tools.ts` gathers the inputs): each answers a typical question in one call, with
units in the keys (`x_mm`, `length_mm`, `area_mm2`), lists cut with a last entry `"truncated, N more"`,
a `source` (live editor, saved file, KiCad's DRC) and, for nets, `status` {verified, unverified, missing}.

| Tool | Arguments | Result |
|---|---|---|
| `ecad_net_report` | `net` or `nets` (≤ 8, wildcards), `drc` auto/last/run/skip, `schematic`, `max_pads`, `max_vias` | pads (ref, pad number, SMD/THT/NPTH, layers, position, pin name/type), components with the nets of their other pins, tracks per layer (segments, length, widths), vias, layer changes (vias, THT pads), zones (layers, filled area, island removal, fill islands), KiCad's Net Inspector numbers, connectivity from KiCad's DRC (unconnected items, copper groups, unrouted positions; the last DRC is reused while the board is unchanged), the net's DRC items. From the schematic editor: the board file as saved, no connectivity |
| `ecad_component_report` | `ref`; or `refs` patterns with `missing_fields` (e.g. MPN; common aliases such as Manufacturer_Part_Number count), `include_dnp` | footprint (library id, side, position, mount, DNP/BOM attributes, 3D models), pads with nets and pins, symbol (library id, sheet, units, pins), fields, BOM flags, schematic/board differences; or the parts lacking the fields, grouped by value and footprint |
| `ecad_schematic_read` | `net`, `ref`, `symbols`, `sheets` | sheet hierarchy, a net's pins and labels, a symbol. Schematic editor: live (KiCad's connection graph). Board editor: the schematic files as last saved in the project (the editor's file system), so unsaved changes never block it and no switch is needed |
| `ecad_drc_summary` | `net`, `max_per_type`, `fresh` | DRC grouped: counts, violations by type with nets and positions, unconnected items by net, parity |
| `ecad_erc_summary` | `sheet`, `max_per_type`, `fresh` | ERC grouped by type and sheet with positions |
| `ecad_query` | `calls` [{tool, action?, args}] (≤ 12, reads only) | the results bundled within the result size, big ones cut, with a summary |

The groups (action: effect → the operation it runs, described in the tables below):

| Group | Actions |
|---|---|
| `ecad_inspect` | summary, selection, find_components, component, net, list_nets, read_items, get_items, schematic_sheets, sheet_items, schematic_symbols, schematic_nets, zones, board_setup, board_stackup: all read |
| `ecad_view` | select, highlight, zoom_to, switch_editor, open_drc, open_erc, open_calculator: all view |
| `ecad_schematic` (schematic editor) | set_field, set_footprint, add_symbol, annotate, edit_items, new_sheet, add_sheet_pins, relink_symbols: all change |
| `ecad_board` (board editor, except place/update_pcb) | move_footprint, flip_footprint, change_footprint, add_footprint, fill_zones, edit_items, place, update_pcb, board_setup_change, set_layer_count, set_stackup, import_ses, autoroute: change; export_dsn: read |
| `ecad_high_speed` (board editor) | impedance_profiles, signal_chains: read; impedance_profile_set, impedance_profile_delete, signal_chain_create, signal_chain_set, signal_chain_delete: change (no undo, the user confirms) |
| `ecad_checks` | erc, drc, board_stats, net_lengths: all read |
| `ecad_outputs` | export, export_file, export_plot, export_positions, export_fabrication, export_step, netlist, bom: all read |
| `ecad_simulate` | run: read |
| `ecad_library` | search_library, library_symbol, library_footprint, project_libraries, library_item: read; library_create, library_save: change |
| `ecad_help` | describe: read |

Action `x` of a group runs the operation `ecad_x` (`ecad_simulate.run` → `ecad_simulate`;
`edit_items` in either editing group → `ecad_edit_items`, refused in the other editor). An
action whose operation is missing from the build is left out of `actions`.

Generic tools (PCBJam's plugin API: `document-api.ts`, `edits.ts`, `placement.ts`,
`update-pcb.ts`, `browser-exports.ts`):

| Tool | Effect | Arguments | What |
|---|---|---|---|
| `ecad_read_items` | read | `types`, `cursor`, `limit` (≤200) | top-level items of the open document (board, or sheet on screen) as KiCad s-expressions with ids, children inside; `next_cursor`; `revision` |
| `ecad_get_items` | read | `ids` (≤100) | those items as s-expressions; `revision` |
| `ecad_edit_items` | change | `label`, `upsert` (s-expressions), `remove` (ids), `lib_symbols` | ONE KiCad commit (one undo step); large edits confirmed by the user; engine codes as sentences with what to do (HELD, MISSING, INVALID, UNKNOWN_NET, BUSY, TOOL_ACTIVE, EDIT_PENDING, READ_ONLY, TOO_LARGE, ...) |
| `ecad_place` | change | `sexpr` | interactive placement: checked and cleaned in a worker, then on the cursor until the user clicks (or Esc) |
| `ecad_update_pcb` | change | `dry_run` (default true), `delete_unused` | Update PCB from Schematic; removals/rewiring confirmed by the user |
| `ecad_export` | read | `kinds` (gerbers, drill, ipc356, fab-components), `options` | the editor's KiCad writes them; result: `export_id`, names, sizes, mimes; the bytes go to the page in the result message's `files` (≤16 MB together) |
| `ecad_export_file` | read | `export_id`, `name` | one file as base64 (≤4 MB), also in `files` |
| `ecad_open_drc` / `ecad_open_erc` | view | – | open KiCad's DRC/ERC dialog for the user (results not readable, below) |

Edit format (also in the tool's description): KiCad file s-expressions, one top-level item per
entry, mm and degrees; a change is the whole item with the same `(uuid "…")`, a new item a new
random uuid; nets by name, `(net "GND")`. Board kinds: segment, arc, via, zone, footprint,
gr_line/arc/circle/rect/poly/curve/text/text_box, dimension. Schematic kinds: symbol, wire, bus,
bus_entry, junction, no_connect, label, global_label, hierarchical_label, netclass_flag, text,
text_box, polyline, rectangle, circle, arc, bezier.

Convenience tools (thin wrappers over the same reads and `ecad_edit_items`' path):

| Tool | Effect | Arguments | What |
|---|---|---|---|
| `ecad_summary` | read | – | editor, project, file; schematic: sheets, components on the sheet and in the hierarchy; board: components, nets, layers used, size from Edge.Cuts |
| `ecad_selection` | read | – | the selected items |
| `ecad_find_components` | read | `query`, `reference`, `value`, `footprint`, `field` + `field_value` (wildcards) | matching components; in a schematic also references on other sheets |
| `ecad_component` | read | `ref` | fields, value, footprint, library id, position, rotation, layer, units, pins (board: net and pin function) |
| `ecad_net` | read | `name` | board: the pads on the net |
| `ecad_list_nets` | read | `pattern` | board: nets with pad counts |
| `ecad_select` | view | `refs` | KiCad's selection |
| `ecad_highlight` | view | `refs`, `nets`, `seconds` | KiCad's highlight for a while |
| `ecad_zoom_to` | view | `refs`, or `x`, `y`, `width`, `height` (mm) | moves the view (schematic: to the sheet) |
| `ecad_switch_editor` | view | `editor`: `schematic`/`pcb` | the file of the same name in the other editor, in this frame (refused with unsaved changes; `ready` again after) |
| `ecad_set_field` | change | `ref`, `field`, `value` | sets or adds a field; schematic Reference also in the sheet instances |
| `ecad_set_footprint` | change | `ref`, `footprint` | schematic only (then `ecad_update_pcb`) |
| `ecad_move_footprint` | change | `ref`, `x`, `y`, `rotation`, `side` (checked only) | board: move/rotate; no flipping |

The result message of `ecad_export`/`ecad_export_file` carries `files: [{name, mime, base64}]`
next to `result`, for the page to offer as attachments; the page should not pass them to the
model.

ERC and DRC (with schematic parity) come from the editor engine itself: the engine patch
(`patches/pcbjam/0001-is1-agent-engine-operations.patch`, branch is1-ecad-engine) exposes them
through Embind and its agent tools (`ecad_erc`, `ecad_drc`, ...) run them in the browser, on
the open design with unsaved changes. PCBJam's headless `kicad_tools` is not built (it has no
parity and would cost ~18 GB and hours of build). `ecad_open_drc`/`ecad_open_erc` still open
KiCad's dialogs for the user.

How: reads come from the shared document the editor binds, items rendered back to KiCad's text;
selection, highlight, view, placement, exports and Update PCB are PCBJam's plugin calls; every
change is one native KiCad commit through `plugins/edits.ts`: one undo step (Ctrl+Z), the
document marked modified, collaborators updated. Schematic nets (KiCad's connectivity is not
in the sheet's document), flipping and changing a board footprint's library footprint need the
engine operations below.

`app` is the tool of the route (`pcbnew`, `eeschema`, ...), `file` the route's file path. The
modified state is KiCad's own: its frames prefix their title with `*` while the content is
modified, and the wx port makes the top frame's title the page's title, which the bridge
watches. No change to the wasm was needed.

### KiCad's menus in the PDM (Set Language, Help, Open Recent, …)

`src/lib/is1-menu-fixes.ts` and `src/lib/is1-languages.ts` (`scripts/is1-ecad/web/menu-fixes.ts`,
`languages.ts`; CHANGES-IS1-ECAD.md 29-37) take the clicks on a few of KiCad's menu rows before
KiCad does (wx-dom's popups are DOM; the rows are told by their text in the language shown, with
KiCad's catalog of that language): Set Language fetches the language's catalog
(`/is1-ecad/locale/<code>/kicad.mo`, built from KiCad's `.po` files by the web step) first, Help
and Getting Started open docs.kicad.org/10.0/<language>/… in a new tab, Rescue and the plugin
entries say why they can't work here. Default is the PDM page's `<html lang>` (LANG of KiCad's
process); a chosen language is kept in localStorage (`is1-ecad-language`) and its catalog is
fetched beside the wasm at the next start.

File › Open Recent (schematic and PCB editors) shows the user's recent designs of the PDM
project, which the page keeps in localStorage per user and project (`web/src/pages/ecadRecent.ts`):

| Message | Direction |
|---|---|
| `{source: "is1-ecad", type: "recent-designs-query"}` | editor → page: when a menu opens (and at the start) |
| `{source: "is1-ecad", type: "open-recent", path}` | editor → page: open that vault path (a file of the KiCad project shown: switched to; another KiCad project: its editor page, unsaved work saved into the draft first) |
| `{source: "is1-ecad", type: "clear-recent"}` | editor → page: Clear Recent Files (the page answers with the empty list) |
| `{target: "is1-ecad", type: "recent-designs", designs: [{path, label, kind}], folder}` | page → editor: that editor's kind only (boards or schematics); `folder` is the KiCad project's vault folder, which replaces KiCad's in-memory project path (`/home/kicad/documents/kicad/10.0/projects/<slug>/`) in the texts of KiCad's windows (File › Revert's question) |

## Several windows (each workflow step in its own window)

Each step of the editor page's workflow bar (Schematic, ERC, Board, Route, DRC, Outputs, Release) can
open in its own browser window, so an engineer can tile them: schematic on one monitor, board on
another, the DRC list beside it. `web/src/pages/ecadWindows.ts` (coordination, unit tested with fake
locks and channels), `EcadWindows.tsx` (the windows' parts), `EcadEditor.tsx` (wiring).

- **Open in new window** (for the user: schematic and board side by side): with the board editor
  shown, the main page's header has a button "Open in new window" (icon and words; the tooltip says
  what happens). It opens the PCB Editor in its own window (the Board step's window, Route's when
  Route is the step) and this window goes on with the Schematic Editor; both stay editable, each
  owning its own file (below). The button is a real link too (right-click › Open link in new window).
  The words stay longest in the folding row ("New window" from fold 8, the icon alone only on a
  phone). Pop-ups blocked: the toast says how to allow them (the blocked-window icon in the address bar ›
  Always allow) and to press the button again; nothing changes in the page. Closing the board's
  window: the main page shows the board again from the Board step (`newWindowStep`,
  `popupBlockedText` in ecadWindows.ts).
- **Opening**: the window icon beside a step (on hover or keyboard focus), the step's right-click menu,
  or a middle / Ctrl / Cmd / Shift click on the step. The icon is a real link,
  `/projects/:id/ecad?path=<KiCad project folder>&step=<step>&window=1`, so the browser's own "Open
  link in new window" works too. Windows are named per KiCad project and step, so opening a step again
  brings its window to the front instead of opening a second one. Phones (narrower than 721 px) don't
  get the option.
- **A step's window** has a compact header (project, KiCad project, a step switcher, the check-out
  state, Verify, Close window, Save to PDM) and no workflow bar. The step switcher changes what that
  window shows (saving its editor first when the editor changes).
- **Heavy and light windows**: Schematic, Board and Route load KiCad (one wasm instance each). ERC,
  DRC, Outputs and Release never load it: they show reports and the PDM's state (results that come
  in from the editing windows, else the newest kept report; the outputs list; every step's state and
  Release to vault). Measured with rc13 on KiCad's ecc83 demo (headless Chromium): each editor window
  added 0.96 to 1.4 GB (the whole browser's RSS), so opening a third editor window asks first ("about 1.2 GB each").
- **Editing safety**: one KiCad project is never edited by two wasm instances writing the same file.
  The schematic editor and the board editor may be in different windows (as KiCad's separate frames
  on the desktop: a schematic save writes only the `.kicad_sch` files, a board save only the
  `.kicad_pcb`; checked with rc13). Each of the two has exactly one editing window: the holder of the
  Web Lock `is1-ecad:<slug>:sch` / `:pcb` (`navigator.locks`). A second window on the same editor
  loads it with KiCad's own `?mode=view` (no saves, the frame locked; view tools such as select and
  zoom still work) and says "Read-only here: being edited in the Board window", with **Edit here**:
  that asks the editing window over the project's `BroadcastChannel` (`is1-ecad:<slug>`) to save its
  editor (Ctrl+S), let the lock go and reload read-only; the asking window waits on the lock itself
  and reloads editing when it gets it. A window that can't save refuses ("Not saved: …"); a window
  that closes or crashes loses its locks (the browser's doing), and the read-only window then says
  "Nobody is editing the board now". Detaching the step the window edits (e.g. Board from a main
  window on the board) hands it to the new window, and the main window goes on with the schematic.
  The server's compare-and-swap on each file's revision stays the last guard.
- **Save to PDM collects from every window**: in any window it first asks every editing window to save
  its editor: who must answer comes from the Web Locks held, not from the windows' heartbeats (a
  minimized window's timers are throttled by the browser); it waits for each, 25 s at most, and one
  that can't save, or doesn't answer, is named and nothing is checked in, then checks in the user's working copy on the server, which holds every
  window's saves. (Alternative not taken: one owner window for check-in, which would make the user
  find that window.) Discard in one window closes the others; Close in a window with others open
  closes only that one (its editor saved first), and the check-outs it made pass to the others: the
  last window to go gives them back, as before. Each window is its own editor page for the server
  (`page` id, ecad.ts holders): a window that goes while others stay tells the server so (a discard
  with no paths, no undo, drafts kept), and the release's "open in another window" banner counts
  only pages beyond this browser's coordinated windows. Closing a step window never asks "Leave
  site?" (it sets the page's leaving flag for editorFrameGuard); a step window switches editors
  through the same save-into-the-draft step as the main window, and KiCad's own Schematic⇄PCB
  switch there opens (or brings forward) the other step's window. Step windows of a View page are
  View pages. The 3D mouse moves the editor of the focused window only (EcadSpaceMouse routing);
  light windows have no editor and never take it.
- **A refused lock request is asked again.** Chrome rejects a Web Locks request ("The provided
  callback is no longer runnable", reported against Window.open) when the lock is granted while
  another window of the site is inside `window.open`, as with Restore windows (one window per click)
  or a step window opened while another loads. The hub asks again (5 tries, 80 ms apart and
  growing); should it still fail, the window opens read-only with Edit here, never without its
  editor. Seen about once in 40 e2e runs before the fix (the restored Board window stayed blank).
- **One row** (the editor page's header, `EcadEditor.tsx`, `ecadFlyout.ts`): "‹" (the project's name
  and "Back to the project overview" on demand), the iS1 ECAD Editor mark, the current step's chip
  ("✓ Board · 3/7"), the KiCad project's chip (its name and check-out state, details in its
  tooltip), then the command search, Chat, Agent, Verify, Export, Autoroute, Discard, ⋯, Close,
  Save to PDM and Release to vault. The step bar (every step with its state and note) is on demand:
  hovering the chip shows it under the header after 150 ms, over the editor (the canvas doesn't
  move); it stays while the pointer is over the chip or the bar and goes 300 ms after it leaves; a
  click or Enter pins it until a click outside, Esc or a pick; on touch a tap shows it and a tap
  outside hides it. ←/→ (Home/End) move between the steps, Enter picks, and Alt+1…7 pick a step
  from anywhere (in the board editor KiCad keeps its own Alt+3, the 3D viewer: Board is the step
  shown there anyway). A step open in its own window is marked so, and picking it brings that
  window forward; each step's "open in its own window" button shows on hover. The fade is 120 ms,
  none with reduced motion. The Schematic/PCB toggle is gone (the steps switch). The row never
  wraps: it folds as measured, one level at a time and only while it overflows (`data-fold`
  1…10; refitted when the web fonts arrive): the search's words; Discard and Autoroute into ⋯; the
  3D mouse's word; Verify and Export into ⋯; the word "windows"; the brand's words; Chat into ⋯ and
  short "Release" and "Save"; the step's "1/7" and the words of Agent, Save and ⋯; icons only; at
  last the 3D mouse, the windows chip and the KiCad project chip's words (a phone). The open step
  bar lies under the page's banners (Read-only here, Restore windows…), over the tree and the canvas
  with a light shadow: it covers no banner and moves nothing.
  A step's own window keeps its compact header (one line too).
- **Live updates**: a save in one window refreshes the others' state; ERC/DRC run in any window update
  every window's workflow bar and the ERC/DRC windows' lists ("Run DRC" in the DRC window runs it in
  the board's editing window, without a dialog there); clicking a violation in the DRC window zooms the
  board's window to it. Check-ins, exports, kept reports and releases refresh the others too.
- **Cross-probing** (select a part in one editor, the other selects it and brings it into view; both
  ways): KiCad's own. The engine's SendCommand calls the frame's `kicadCrossProbeSend(tool, cmd,
  explicit)` with KiCad's cross-probe text (`$SELECT: 0,FR1,…`, `$NET: …`, `$CLEAR`) and runs a
  received one with `Module.kicadCrossProbeExec(cmd, force)` (KiCad's Kiway selection mail, with its
  own zoom/centre settings). The page hooks the send in its own frames (same origin, at each
  editor's "ready"; `ecadProbe.ts`) instead of the editor page's own transport, which would open a raw
  editor tab: the probe goes to this page's other frame when it is loaded (also hidden: the switch
  then shows the part already selected), else over the windows' channel (`probe` message) to the
  window with that editor, else it is kept (newest per editor, 120 s) until that editor is ready.
  KiCad's explicit Select on PCB / Select on Schematic also brings the other editor up: a switch in
  the main page, the other window to the front (its name; the opener for the main window; else a
  note), or, from a step's window with nobody having that editor, that step's window opened. A send
  from an editor within 400 ms of a probe run in it is taken as KiCad's echo. An engine without
  those two functions keeps the earlier way: in the focused window the editor's selection is read
  every 0.9 s (`ecad_inspect selection`, only while a window of the other editor is open) and
  selected and zoomed to in the other window (`ecad_view select`, `zoom_to`); that polling is off for
  an editor with native cross-probing.
- **A board above 10 MB in a second window** (B-059): each window with KiCad's Jetson board takes several GB, so a window that is about to load a
  board another one has asks first (`asksForSecond`, `whoHas` in ecadWindows.ts; `SecondWindowAsk`): "Show that window" (its tab is marked with ▶,
  for a browser lets a page raise only windows it opened) or "Open it here, too". Until then its role stays "pending": no frame, no lock asked for.
  It opens by itself when the other window has been gone for 5 s (not when that one is only reloaded). The Agent and checks hear that the user is asked. Not asked with `?take=1`. The size comes from the page's status (`files[].size`).
- **Update PCB from Schematic** with the schematic in another window: the board's wasm has the
  schematic it loaded with, and over it what the sheet shown in the other window has now, saved or not
  (PCBJam's sibling restage, over a BroadcastChannel; also for a large board without its shared document,
  `patches/pcbjam/0049`). It gets it only while both windows started from the same saved contents of that
  sheet. A save made while another sheet is shown counts, too: it is told to the project's other windows (`web/room-files.ts`). When the schematic window saves, the board window says so and offers to load the new
  one (it saves the board, then reloads the editor); Update PCB run from the page or the agent does
  that first by itself. KiCad's own menu entry inside the editor can't be intercepted: use the banner.
- **Comments** pinned in the editor (session menu, Comments) are the design's review comments: `server/src/ecadComments.ts` stores them in
  `review_comments` with a pin of their own kind (`kind: "editor"`, places in mm, the KiCad item the pin follows), and `ecad_comment_keys`
  remembers the browsers' numbers, so that nothing is stored twice. The editor keeps each action in the browser's storage until the server
  has it (`scripts/is1-ecad/web/stored-comments.ts`), asks every 30 s while the window is looked at, and needs no shared document. A release
  before 0.75.0 lists them under Review with their place in words, without a pin.
- **With instant switching** (one frame per editor, above): a step's own window keeps one editor
  (no second one kept after a switch, no pre-warm there: that is what the windows are for). The main
  page keeps no hidden instance of an editor another window has open (shown or edited there,
  `hiddenToDrop` in ecadWindows.ts): opening the Board step's window saves the main page's hidden
  board into the draft at once, and drops it when that window says it is open; one that can't be
  saved stays, said once. The main page's pre-warm skips the editors open in windows (`mayWarmHere`),
  and Board or Route in its step bar bring the Board window forward instead of loading the board
  again. Web Locks follow the shown editor: a hidden one holds none, and shown again it asks for its
  lock while its frame stays as it was (no reload unless another window edits it meanwhile, then
  KiCad's `?mode=view`). The Route step's window puts KiCad's router up in its board, as Route does
  in the main page.
- **Restore windows**: each step's window keeps its place (screen position and size) in
  `localStorage` per user and KiCad project; closing it while the main window is open forgets it.
  Opening the editor again offers "Restore windows", one window per click (pop-up blockers allow one
  window per user click).

## The editor's own addresses (/is1-ecad/projects/<slug>/…)

The editor runs in the frame of the PDM page; its own addresses are no pages of the PDM. The address
bar of the PDM page and of a step's window always shows the PDM's address (`/projects/<id>/ecad?…`).

- **Opened as a window of its own** (a pasted frame address, a bookmark, a tab the editor opened):
  the server answers a top-level request (`Sec-Fetch-Dest: document`) with a redirect to the PDM
  page, `/projects/<id>/ecad?slug=…&file=…` (`topLevelEcad` in ecad.ts), before any of the editor
  loads. The page asks `GET /api/v1/projects/:id/ecad/locate` for the vault path and opens that
  file. A stale or foreign slug ends on the project's page ("Project not found", no access) with a
  note; a slug that names no project at all on the start page. Frames are served as before, and so
  is a browser that sends no Sec-Fetch-Dest.
- **The calculator** (`…/-/calculator`) may be a window of its own (Verify › Calculators, the agent
  open it so; KiCad's Tools › Calculator Tools opens it in a new tab). Its File › Close / Exit closes
  its tab (the quit hook, rebrand.py: a tab opened with noopener may close itself while it has one
  history entry); a tab the browser keeps open goes to the project's page, which the server answers
  with a page that closes the window, else goes back to the KiCad project's editor page.
- **In the frame**, KiCad's quit (`wxAppTopWindowClosed`, File › Close / Exit / Ctrl+Q) goes to the
  page (editorFrameGuard `quit`): the calculator, opened in the frame from KiCad's Tools menu, goes
  back to the step's editor; the editor itself closes the page as Close does (unsaved work asks
  first; Cancel loads the editor again): the main page goes back to where the user came from (Data,
  Overview…), a step's window closes (a window the browser won't close goes to the KiCad project's
  PDM page). Should the frame still land on the editor's project page, the page treats it the same.
  KiCad's Schematic⇄PCB switch was the page's already (no new tab of the editor's addresses).

## Simulation, PCB Calculator, DRC/ERC

- **Simulator.** Schematic editor › Inspect › Simulator, as in KiCad. KiCad's simulator code is
  in `kicad_editor`; ngspice runs in `wasm/ngspice_service.js/.wasm`, a Worker the editor starts
  on first use (a crash of ngspice restarts the worker, not the editor). ngspice's code models
  (analog, digital, spice2poly, table, tlines, xtradev, xtraevt, PCBJam's own) are linked into
  that wasm and its `spinit` is embedded: nothing is fetched besides the two files.
- **Live simulation** (the Play button on the schematic toolbar, the Session menu, LiveSound)
  runs the same engine continuously. It reads the simulation library at
  `/is1-ecad/sim-library` (`VITE_SIM_LIBRARY_URL`); the build serves an empty one, so a symbol
  runs on KiCad's own SPICE model (Simulation_SPICE symbols, `Sim.*` fields) and a symbol with
  none is left out with a note. Library parts (models, chip emulators) can be added later as a
  folder in PCBJam's format (`web/pcbjam-shared/src/sim-library/format.ts`) passed in
  `ECAD_SIM_LIBRARY`; PCBJam's own library and its publish step are not in its source.
- **PCB Calculator** is its own wasm app (`wasm/calculator.*`). A "Calculators" entry in the PDM
  opens `/is1-ecad/projects/<project>/-/calculator` (the project's route with the
  tool, like the other file-less tools), in the iframe or a new tab. The bridge's `ready`
  message comes with `app: "calculator"`; it has no document, so no dirty/saved.
- **ERC/DRC**: in the browser, from the editor engine (above); nothing runs on the server.
- Not built: Gerber Viewer, Drawing Sheet Editor and headless KiCad (`gerbview`, `pl_editor`,
  `kicad_tools`). PCBJam's own
  project page lists them; the PDM should not offer them.

## Generated drawings (fabrication and assembly)

Export › Manufacturing › **Fabrication and assembly drawings…** (and the Drawings folder of the
manufacturing package) makes iS1 PDM's counterpart of a draftsman tool's drawings. They are not
plots of layers: the PDM page computes them in the browser from the checked-in `.kicad_pcb`
(`web/src/ecaddrawings/`, PDM code that reads the KiCad file format; no editor code, see Licence
boundary) and writes PDF (pdf-lib, Helvetica), SVG and DXF itself. The editor's engine isn't
asked, so the drawings need no engine build and come out the same whatever build is served.

- **Fabrication drawing**: the board outline (Edge.Cuts joined into contours: the largest is the
  outline, the others cutouts; two lines and two half circles are a routed slot) with its overall
  width and height and the outline tolerance; the datum (the board's lower-left corner, or the
  drill/place file origin) with "0,0"; mounting holes (KiCad's MountingHole footprints, H1/MH1)
  and non-plated holes, routed slots and cutouts tagged (H1, S1, C1), with ordinate dimensions
  from the datum when there are at most 24 different positions per axis, and listed with their
  positions, sizes and tolerances in a table; every hole with its drill symbol (one per tool);
  front and right edge views with the thickness. Tables: drill table (symbol, finished diameter,
  slot length, plated or not, tolerance, count, via/pad/slot/mounting; blind and buried vias by
  their span), layer stack-up from Board Setup › Physical Stackup (layer, type, material or
  colour, thickness with dielectric sub-layers summed, Dk, Df, copper weight, total), the
  controlled impedance table when the project file has impedance profiles (KiCad 10's
  `tuning_profiles`, Board Setup › Impedance Profiles: profile, type, target, layer, references,
  width, gap), and the fabrication notes.
- **Assembly drawings**, one per side with parts: the outline and each part's F.Fab/B.Fab drawing
  (else its courtyard, else the box of its pads) with the reference designator fitted inside, a
  dot on pin 1 of polarised parts (three or more pads, diodes, LEDs, polarised capacitors, ICs),
  parts not to place dashed with "DNP", and the parts table of that side (item, quantity,
  references compacted as R1–R3, value, footprint; parts excluded from the BOM and board-only
  items left out). The bottom side is drawn as seen from below (mirrored) and says so.
- **Sheets**: the project's drawing sheet when its `.kicad_pro` names one inside the project
  (`pcbnew.page_layout_descr_file`; lines, rectangles and texts with `${…}` and KiCad 5's `%`
  codes; logos and bitmaps left out), else our frame with zone markers and a title block. The
  paper is A3 unless the board's page is bigger (or the setting says). Tables that don't fit go
  on below the view and on further sheets ("continued"); the title block counts the sheets. The
  **revision** is the release's when the board's checked-in version (or the project file's) is
  released, else the title block's.
- **Settings** (the dialog's Settings, kept by the server: `GET/PUT …/ecad/drawing-settings`):
  paper, datum, IPC class, tolerances (outline, plated and non-plated holes, slots, thickness),
  what to write when the board's stack-up doesn't say (finish, solder mask and silkscreen
  colours, base material), edge views, and the notes template: one note per line with fields
  filled in from the board (`{ipcClass}`, `{material}`, `{layers}`, `{thickness}`,
  `{thicknessTol}`, `{outerCopper}`, `{innerCopper}`, `{finish}`, `{maskColor}`, `{silkColor}`,
  `{outlineTol}`, `{platedTol}`, `{nonPlatedTol}`, `{slotTol}`, `{impedanceNote}` (only with
  impedance profiles), `{edgeNote}` (castellated pads, plated edge, edge connector)); a line
  whose fields are all empty is left out. A project's managers save them for the project, an
  administrator as the company default.
- The dialog previews every sheet (the SVG as a picture) with the warnings (no closed outline,
  open Edge.Cuts pieces, no stack-up, parts without a fabrication outline) before **Export
  drawings**; the manufacturing package's dialog links to it.

## Impedance profiles (high-speed design)

Board Setup › **Impedance Profiles** (right after Physical Stackup; KiCad 10's Tuning Profiles
page, `patches/kicad/0014`). A profile has a type (single-ended or differential), a target
impedance and one row per signal layer: the reference layers above and below (`<None>` for an
open side), the track width, a pair's gap, a **Coplanar Gap** (to copper on the same layer, for
coplanar lines; empty: none) and the delay per length; the solver adds the line's impedance (Z0,
or Zdiff for a pair), effective Dk and loss (dB/m, or dB/in in inch units) at the frequency in
**Loss at** (GHz, default 1).

- **Calculate All** sizes every row for the target (in a new profile, with no rows, it first adds
  one per copper layer, referenced to the layers next to it; delete the rows of plane layers): the width (a pair keeps its gap, or starts
  from the height over the nearest plane), then the delay. The refresh button of a width, gap or
  delay cell calculates that cell alone (a gap for a given width). Changing a row's layers or
  sizes shows that row's impedance at once.
- The cross-section comes from the stack-up as edited on the Physical Stackup page (not yet
  saved): every dielectric layer between the track and its references with its own thickness,
  Dk and loss tangent; copper layers in between that are no reference count as resin; on an
  outer layer the solder mask covers the track conformally; the copper thickness of the layer.
- **Field solver**: `common/transline_calculations/field_solver_2d.{h,cpp}`, plain C++ in the
  engine (it runs in the user's browser, in the editor's WebAssembly; nothing on the server).
  Bilinear finite elements on a graded mesh over half the cross-section (the symmetry plane
  carries the even or odd mode of a pair), solved twice (with the dielectrics and in air) for
  C and C0: Z0 = 1/(c·√(C·C0)), εeff = C/C0; three mesh levels and Richardson extrapolation.
  Dielectric loss from the energy-weighted loss tangent, conductor loss by Wheeler's incremental
  inductance (smooth copper, σ = 5.8e7 S/m). Width and gap synthesis: a secant search on a fast
  mesh, then corrected with the accurate one. About 0.3 s per single-ended row and 1 s per pair
  natively; a few times that in the browser.
- **Net classes**: Board Setup › Net Classes, column Tuning Profile. The router takes the width
  and gap of the profile on each layer, and DRC builds a rule per layer (track width, pair gap).
  A track of the class whose width differs is a DRC error, "Tuning profile track geometries"
  (Violation Severity: KiCad has it ignored by default; we made it an error).
- **Copper roughness** (`patches/kicad/0018`): the conductor loss of smooth copper times a
  roughness factor K(f) ≥ 1. The model per profile (**Roughness:** next to Calculate All): Smooth
  copper (K = 1), **Hammerstad-Jensen** (K = 1 + (RF − 1)·(2/π)·atan(1.4·(Rq/δ)²), RF = 2; saturates at
  2) or **Huray (cannonball)** (Simonovich's cannonball stack of Huray's snowballs from the foil's
  Rz: r = Rz/(2√3)/(2(1+√2)), 14 spheres on a (6r)² tile, K = 1 + (7π/3)/(1 + δ/r + δ²/(2r²)); no
  saturation, the better model above a few GHz). The foil per row (**Copper Foil** column, after
  Delay): Smooth, Standard ED (Rq 2.6 µm, Rz 5.7 µm), RTF (reverse treated, 1.2/3.2 µm), VLP
  (0.68/2.5 µm), HVLP (0.4/1.5 µm); rows that Calculate All adds get Standard ED. The **Conductor
  Loss** column shows the rough conductor loss with its factor ("4.21 dB/m (×1.70)"); Loss is the
  total. Roughness changes the loss only, not the impedance or the width. Code:
  `common/transline_calculations/copper_roughness.{h,cpp}`; the profile's rows are solved by
  `pcbnew/is1_impedance.{h,cpp}` (shared by the page and the agent's tools).
- Saved in the project file (`.kicad_pro`, `tuning_profiles`), with `is1_coplanar_gap` and
  `is1_copper_foil` per row and `is1_loss_frequency` and `is1_roughness_model` per profile (KiCad 10
  reads the file and ignores them).

Why in the engine and not in the browser layer: the dialog, the DRC rules and the router that
use the widths are KiCad's C++, so the solver replaces KiCad's closed-form call where it is made,
without a bridge to JavaScript, and runs in the same WebAssembly on the client. The same source
builds natively for the reference test.

**Accuracy** (`scripts/is1-ecad/engine-tests/field_solver_2d_test.cpp`, run by
`node --test --import tsx scripts/is1-ecad/engine-tests/field-solver.test.ts`, which builds the
solver from the patch with the system's C++ compiler; 69 cases):

| Geometry | Reference | Cases | Largest deviation | Tolerance |
|---|---|---:|---:|---:|
| Stripline, thin strip | exact (Cohn, conformal mapping) | 4 | 0.09 % | 0.5 % |
| Stripline, thick strip | Wheeler 1978 | 6 | 0.33 % | 1 % |
| Asymmetric stripline | parallel halves (approx.) | 3 | 1.32 % (h1/b = 0.35); 3.5 % at h1/b = 0.25, informational | 2 % |
| Edge-coupled stripline (Zdiff, Zeven) | exact (Cohn) | 6 | 0.17 % | 0.5 % |
| Microstrip (Z0, εeff), εr 2.2 / 4.3 / 10.2 | Hammerstad-Jensen | 18 | 0.21 % | 1 % |
| Microstrip with copper thickness | Hammerstad-Jensen | 4 | 0.14 % | 1.5 % |
| Edge-coupled microstrip (Zdiff, Zeven) | Kirschning-Jansen | 8 | 0.34 % | 1.5 % |
| Coplanar without ground | Ghione | 3 | 0.42 % | 1.5 % |
| Coplanar with ground | Ghione | 2 | 0.55 % | 2 % |
| Embedded microstrip (homogeneous cover) | exact | 1 | 0.00 % | 0.5 % |
| IPC-2141A formulas | IPC-2141A (itself ±5–10 %) | 6 | +4.8 %, −6.5 % | informational |
| Conductor loss, microstrip / stripline | incremental inductance on H-J / Wheeler | 2 | 1.72 % | 3 % |
| Dielectric loss | exact (homogeneous) | 1 | 0.00 % | 0.1 % |
| Synthesis: 50 Ω width, 90 Ω pair, 100 Ω masked gap | H-J, Cohn, target | 4 | 0.10 % | 0.5 % |
| Solder mask lowers Z0 (none, 15 µm, 40 µm) | physics | 1 | 51.53 / 50.19 / 48.97 Ω | monotonic |

**Roughness** (`scripts/is1-ecad/engine-tests/copper_roughness_test.cpp`, run by
`node --test --import tsx scripts/is1-ecad/engine-tests/copper-roughness.test.ts`; 25 cases, all
within 0.03 % of the published values):

| Case | Reference | Expected | Ours |
|---|---|---:|---:|
| Skin depth of copper at 1 / 10 GHz | textbook | 2.09 / 0.661 µm | 2.090 / 0.661 µm |
| Hammerstad-Jensen at δ = Rq; limits | Hammerstad, Jensen, IEEE MTT-S 1980 | 1.6051; 1 and 2 | 1.6051; 1.0000 and 2.0000 |
| Hammerstad-Jensen, Rq 1 µm at 1 GHz | same | 1.1976 | 1.1975 |
| Modified H-J, TWS foil Rq 2.6 µm, RF 1.85 (limit; 1 GHz) | Shlepnev, Nwachukwu: Roughness Characterization for Interconnect Analysis (Isola/Simberian, 2011) | 1.85; 1.616 | 1.850; 1.616 |
| Cannonball radius, RT foil drum Rz 3.175 µm / matte 4.443 µm | Simonovich, Cannonball-Huray model (application note AP8203) | 0.1898 / 0.2657 µm | 0.1898 / 0.2656 µm |
| Cannonball K, drum side at 1, 5, 10, 20, 40 GHz | same, eq. 5 (10 GHz: 1 + 7.330/10.544) | 1.101 … 1.695 … 2.722 | equal (0.000 %) |
| Huray high-frequency limit 1 + 7π/3 | Bracken, A Causal Huray Model for Surface Roughness (DesignCon 2012) | 8.3304 | 8.3303 |
| Presets at 10 GHz (Huray): Standard ED, RTF, VLP, HVLP | ordered, > 1 | — | 2.52, 1.70, 1.48, 1.21 |

## Signal chains (xSignals)

A signal chain is one signal from its driver to its receiver through series parts: the nets
between them, driver first (`patches/kicad/0015`). Board Setup › Design Rules › **Signal Chains**
lists them: Name, Nets (driver first; type them separated by commas), Series Parts, Limit (Length
or Delay), Min, Max, Match Group, Tolerance, and Routed (the chain's length and delay on the board
now).

- **Create Signal Chain** (Route menu of the board editor; the command palette has it too): select
  a track, via or pad of the signal, run it, and Board Setup opens on Signal Chains with the new
  chain, the cursor on its Max. The wizard follows the net through 2-pin parts (a footprint whose
  pads with nets are on exactly two nets: resistors, capacitors, ferrite beads, jumpers) in both
  directions, never into supply or ground nets (nets with zones, power-like names such as GND,
  VCC, +3V3, VTT, or more than 8 pads), and stops with an error at a branch (a net with more than
  two series parts). The end whose net has an output pin (pin types from the schematic) comes
  first. A net of a differential pair gives both chains, in a Match Group named after the pair.
  **Add from Net...** on the page does the same for a net picked from a list. Cancel keeps nothing.
- **DRC**: a chain with Min or Max gets the rule "signal chain NAME" (a length constraint, or
  delay with Limit Delay), a Match Group with a Tolerance the rule "signal chain group NAME" (a
  skew constraint over its chains). KiCad's matched-length check measures the nets of a chain as
  one connection (track, via and pad-to-die lengths summed, named "signal chain NAME"), for these
  rules and for custom rules on any of its nets (`(constraint length ...)`, `skew`, `via_count`).
- **Connectors** (`patches/kicad/0016`): a chain that reaches a connector (a footprint with the
  field **Mate**, a reference J, P, X, CN, CON, XS, XP or XJ and a number, or a footprint of a
  library named "connector") goes on through the mating pin when the mate is known: the field
  Mate names it, `J4` (on this board: a cable or a loop-back) or `daughter.kicad_pcb:J1` (a board
  in the same project folder; `daughter:J1` too), or a board of the project names this connector
  in its own Mate field (`main.kicad_pcb:J3`). Pin n mates with pin n; the field **Mate Pins**
  `reverse` mates pin n with pin N+1−n (a cable that turns over). The other boards are read from
  the project folder (cached while unchanged). Their nets are written `daughter.kicad_pcb:RX` in the
  chain, the connector pair as a series part `J1↔daughter.kicad_pcb:J2`, and their routed length
  counts in Routed and in DRC (length only: delay needs the other board's stack-up). Without a known
  mate, or when the mating pin has no net, the chain stops there and Board Setup says where and why
  (orange text over the list, "The chain stops at J3 pin 1 (net TX2B): its mating connector is not
  known in the project: give it the field Mate (e.g. J4 on this board, or other_board.kicad_pcb:J1)").
  Supply and ground nets and branches stop it on the other board as here; at most 32 boards.
- **Length tuning**: Route › Tune Length of a Single Track / Differential Pair / Skew add the
  routed length (delay) of the chain's other nets to the tuned net, so the target is the whole
  chain's and the tuner's status shows the chain's length.
- Saved in the project file: `board.design_settings.is1_signal_chains` (name, nets, parts,
  time_domain, min, max in mm or ps, group, group_tolerance). KiCad 10 keeps and ignores it.

## MCAD co-design (proposals from iS1 MCAD)

The specification is `docs/ecad-mcad-codesign.md` in is1-mcad (branch `ecad-codesign`). The
mechanical engineer works on the same board in iS1 MCAD: moves a connector to the enclosure's
opening, changes the outline, adds or moves mounting holes, draws keep-out and height-limit
areas. iS1 MCAD sends these as a proposal, an IDX file (ProSTEP iViP ECAD/MCAD collaboration)
next to the board in the vault: `<board>.mcad-proposal.idx`. Proposals from other MCAD tools
that write IDX work the same way.

**In the browser, end to end (iS1 MCAD inside iS1 PDM, `web/src/pages/McadCodesign.tsx`).** The
mechanical engineer opens the enclosure with Edit in browser and clicks **Link board…** in the
editor's bar: the project's KiCad boards in reach (the design's folder, below it, or below the
folder above it: `SUT PCB › ECAD › ECAD Project` for a design in `SUT PCB › MCAD`) are listed, no
file dialog. The page hands the board to iS1 MCAD, links it (Insert PCB), starts co-design and
opens iS1 MCAD's Board Co-design window. While the enclosure is open the page looks at the vault
every 8 s: a newly saved board ("Board changed": take or turn down each change in Board
Co-design) and the ECAD side's answer go to iS1 MCAD at once, each with a notice under the bar.
Send proposal in Board Co-design stores `<board>.mcad-proposal.idx` next to the board in the
vault (a notice says which version). The board page in iS1 ECAD Editor notices a proposal newer
than the last answer within 15 s ("MCAD proposal … Review in MCAD co-design…").

**Help text (what the engineer reads).** Open the board, then ⋯ › MCAD co-design…. The dialog
lists the proposal's changes, each checked against the board as it is now:

- *Ready*: the change can be made.
- *Already on the board*: nothing to do; accepting it only tells iS1 MCAD.
- *Changed here since*: the item was moved in the editor after the proposal was made; accepting
  puts it where iS1 MCAD wants it.
- *Not on the board* / *Can't be applied*: the item is gone, or the change is of a kind this
  editor doesn't take yet; it is answered as rejected.

Tick the changes to accept, write a note for those you reject (iS1 MCAD shows it), and click
Apply and answer. The accepted changes are made in the open board as one edit: Ctrl+Z takes
them back, Save to PDM keeps them. The answer is stored next to the board as
`<board>.ecad-response.idx`, where iS1 MCAD reads it; when the saved board reaches iS1 MCAD, the
changes it proposed show there as made. Upload proposal… adds a proposal file from your
computer; Export IDX baseline downloads the board (outline, components, mounting holes, areas)
for MCAD tools that start from one, and keeps a copy next to the board.

What a change does in the `.kicad_pcb`: a moved or rotated footprint (pads and texts turn with
it); a new outline replaces the `Edge.Cuts` graphics outside footprints; a new mounting hole is
a `MountingHole:MountingHole_<d>mm` footprint (non-plated pad, next free `H<n>`, excluded from
BOM and position files); keep-outs are rule areas (component keep-out: no footprints; copper
keep-out: no tracks, vias or copper pour; a height limit is a rule area named `iS1 MCAD height
limit <h> mm`, since KiCad has no height rule).

**How it is built.** `web/src/pages/codesign/` reads and writes the board (`sexpr.ts`,
`model.ts`, `edit.ts`: the same s-expression applier as iS1 MCAD's `crates/io/src/codesign`, so
both give byte-identical files), reads and writes IDX (`idx.ts`) and checks a proposal against
the board (`review.ts`); `EcadCodesign.tsx` is the dialog. Applying asks the board editor to
switch to the board and save, reads the board file from the editor's backend, plans whole-item
upserts and removals and runs them through `ecad_board` › `edit_items` (`ecadOps.ts`
`ECAD_OPS.editItems`): no engine patch. `server/src/ecadCodesign.ts` only lists, reads and
stores the KiCad project's `.idx` files (GET/POST `/api/v1/projects/:id/ecad/codesign[/file]`,
upload as a new vault version); the enclosure's editor page stores iS1 MCAD's proposals through
the same POST. Tests: `web/src/pages/codesign/codesign.test.ts` (fixtures written by iS1 MCAD's
tests), `web/src/pages/mcadCodesign.test.ts` (paths between the vault and iS1 MCAD, what is
handed over, where a proposal goes, the ECAD notice), `server/test/ecadCodesign.test.ts`.

## The agent's engine operations

The tools that need KiCad's engine (its checkers, connectivity, exchange, plotters) are our
change to PCBJam's source: `scripts/is1-ecad/patches/pcbjam/0001-is1-agent-engine-operations.patch`
adds `wasm/bindings/is1_agent_common.h`, `is1_agent_pcb.h` and `is1_agent_sch.h`, included at
the end of PCBJam's `pcbnew_embind.cpp` and `eeschema_embind.cpp` (so they use those files'
helpers: the frame, collaborator holds, the pending-diff flush, `fetchNetlist`). The rebrand step
applies `patches/pcbjam/*.patch` on PCBJam's root, `patches/kicad/*.patch` on `kicad/` and
`patches/wxwidgets/*.patch` on `wxwidgets/` (the light chrome, `0001-is1-light-chrome.patch`;
Report Bug and the About dialog's own links, `0002`; with `patches/kicad/0001-is1-help-menu-about.patch`:
the Help menu without Get Involved/Donate, iS1's About dialog), in
name order, each checked with `git apply --check` first; one that does not apply stops the build
(update it for the new PCBJam). The applied patches are part of `is1-ecad.patch` and the
patches themselves of `is1-ecad/patches/` in the source archive. A patch change needs the wasm
step (a KiCad build), not only the web step.

Embind (on `Module`, the merged image registers each name once):

| Function | |
|---|---|
| `is1PcbAgentCall(json)` / `is1SchAgentCall(json)` | `{op, ...arguments}` → `{ok, operation}` or `{ok: false, code, error}` |
| `is1PcbAgentStatus(id)` / `is1SchAgentStatus(id)` | `{status: queued}`, `{status: done, kicad_version, kind, ...}` or `{status: error, code, error}` |
| `is1PcbAgentVersion()` / `is1SchAgentVersion()` | the operations' version (1) |

The call returns at once; KiCad runs the operation on its own thread: reads, checks and exports
on the main stack when no file is opening and no collaborator diff is being applied (as
`runUpdatePcb`), changes and library loads in PCBJam's apply coroutine (as
`pcbUpdateFromLibrary`). Changes are refused while a file opens (`BUSY`), a KiCad tool is active
(`TOOL_ACTIVE`), in read-only sessions (`READ_ONLY`) and on items a collaborator holds (`HELD`);
each is one KiCad commit: one undo step, collaborators updated. Files are written under
`/tmp/is1-agent/<operation>/` in the engine's memory file system (cleared by the next export)
and read back by the page. Results are kept for the last 32 operations.

Board (`is1PcbAgentCall`): `drc` {parity, all_track_errors, refill_zones} (KiCad's DRC_ENGINE as
`DRC_TOOL::RunTests` and `kicad-cli pcb drc` run it: markers on the board, exclusions kept,
schematic parity through the schematic editor's netlist, report = `DRC_REPORT::WriteJsonReport`,
the same JSON as `kicad-cli --format json`), `board_stats` (`ComputeBoardStatistics`,
`FormatBoardStatisticsJson`), `net_lengths` {nets} (`LENGTH_DELAY_CALCULATION` as the Net
Inspector; diff pairs by `DRC_ENGINE::IsNetADiffPair`), `zones`, `board_setup`,
`footprint_info` {footprint}, `flip` {refs, force}, `change_footprint` {refs, footprint?, reset
options} (`PCB_EDIT_FRAME::ExchangeFootprint`), `add_footprint` {footprint, x, y, ref, value,
rotation, side, fields}, `fill_zones` {unfill} (`ZONE_FILLER_TOOL::FillAllZones`),
`board_setup_set` {rules, track_widths, vias, diff_pairs, netclasses, netclass_patterns,
remove_netclasses, board_thickness} (no undo, as Board Setup; the page asks the user first),
`export` {kind: pdf|svg|positions|ipc2581|odbpp|step_board, layers, options} (`PCB_PLOTTER`,
`PLACE_FILE_EXPORTER`, the IPC-2581 and ODB++ plugins; `step_board` writes the board and the
STEP job for the page's OpenCASCADE worker).

High-speed design (`patches/pcbjam/0012-is1-agent-high-speed.patch`: `wasm/bindings/is1_agent_pcb3.h`,
engine version 6): `impedance_profiles` {name, results}, `impedance_profile_set` {name, new_name,
type, target, loss_frequency_ghz, roughness_model, rows, calculate, net_classes, time_domain_tuning},
`impedance_profile_delete` {name}, `signal_chains`, `signal_chain_create` {net},
`signal_chain_set` {name, new_name, limit, min, max, group, tolerance}, `signal_chain_delete`
{name}. They solve rows with the same code as the Impedance Profiles page
(`pcbnew/is1_impedance.{h,cpp}`, `patches/kicad/0017`) and make chains with the same walk as Create
Signal Chain; changes have no undo step (as Board Setup) and are saved with the project.

Schematic (`is1SchAgentCall`): `erc` (as `DIALOG_ERC`: annotation check, `ERC_TESTER::RunTests`,
markers, report = `ERC_REPORT::WriteJsonReport`, as `kicad-cli sch erc`), `sheets`,
`sheet_items` {sheet, types, ids, sexpr, cursor, limit} (any sheet, with nets), `symbols`
{pattern, pins}, `nets` {pattern} (the connection graph, as the XML netlist exporter walks it),
`netlist` {format: kicad|xml}, `bom` {fields, include_dnp}, `export` {kind: pdf|svg, all}
(`SCH_PLOTTER`), `sim_directives`, `symbol_info` {lib_id}, `annotate` {scope, order, algorithm,
start, reset} (`SCH_EDIT_FRAME::AnnotateSymbols`), `add_symbol` {lib_id, x, y, unit, rotation,
mirror, ref, value, footprint, fields} (as `SCH_DRAWING_TOOLS::PlaceSymbol`, auto-numbered),
`relink_symbols` {refs, lib_id} (patch 0011, engine version 5: the placed symbols of those references
switch to another library symbol as Change Symbol does with its default options; KiCad's
`eeschema/is1_relink_symbols.h`, which the symbol editor's Save Symbol As uses for its "Use the
saved symbol on the schematic").

The agent tools (`scripts/is1-ecad/web/agent-engine-tools.ts`, copied to
`web/standalone/src/lib/agent-engine-tools.ts`; `agent-tools.ts` appends its `ENGINE_TOOLS` to
its list). E = needs the engine patch (wasm step); W = web code only:

| Tool | Effect | | |
|---|---|---|---|
| `ecad_drc` | read | E | DRC with schematic parity; summary {errors, warnings, excluded, pass} + kicad-cli JSON (capped at 24,000 characters for the agent; the PDM page's Verify passes `full: true`, not in the schema, for the whole report: `check-report-fit.ts`, cut only past 8 M characters, then `trimmed: {kept, total}`) |
| `ecad_erc` | read | E | ERC of every sheet; summary + kicad-cli JSON (`full: true` as `ecad_drc`) |
| `ecad_board_stats` | read | E | Board Statistics |
| `ecad_net_lengths` | read | E | lengths per net and layer, diff pairs and skew |
| `ecad_schematic_sheets`, `ecad_sheet_items`, `ecad_schematic_symbols`, `ecad_schematic_nets` | read | E | the whole hierarchy and its connectivity |
| `ecad_search_library` | read | W | names in the published libraries (`manifest.json`, per-library `manifest`, `fp-index.json`) |
| `ecad_library_symbol`, `ecad_library_footprint` | read | E | a library item's pins/pads and fields |
| `ecad_zones`, `ecad_board_setup` | read | E | zones; rules, net classes, layers, stackup |
| `ecad_flip_footprint`, `ecad_change_footprint`, `ecad_add_footprint`, `ecad_fill_zones` | change | E | one undo step each |
| `ecad_board_setup_change` | change | E | no undo (as Board Setup); the user confirms |
| `ecad_impedance_profiles` | read | E | the impedance profiles with the field solver's result per row (impedance, effective Dk, total/conductor/dielectric loss, roughness factor) and their net classes (patch 0012, engine version 6) |
| `ecad_impedance_profile_set` | change | E | create or change a profile: type, target, loss frequency, roughness model, rows (layer, references, width, gap, coplanar gap, copper foil), `calculate` (Calculate All), `net_classes`, `time_domain_tuning` (off: the profile gives no delay; from is1.43), `new_name` (net classes follow); no undo, the user confirms |
| `ecad_impedance_profile_delete` | change | E | net classes lose it; no undo, the user confirms |
| `ecad_signal_chains` | read | E | the chains: nets (other boards' as `file.kicad_pcb:NET`), series parts, limits, routed length (with other boards': `other_boards_length_mm`) and delay |
| `ecad_signal_chain_create` | change | E | the chain(s) of a net as Route › Create Signal Chain (a chain sharing a net is replaced; `notes` where it stopped at a connector); no undo, the user confirms |
| `ecad_signal_chain_set`, `ecad_signal_chain_delete` | change | E | limit length/delay, min, max, group, tolerance (null clears), rename; delete; no undo, the user confirms |
| `ecad_annotate`, `ecad_add_symbol` | change | E | one undo step each |
| `ecad_relink_symbols` | change | E | `refs`, `lib_id`: the placed symbols switch to that library symbol (fields, values and positions stay); skipped units and references not found are listed; one undo step |
| `ecad_netlist`, `ecad_bom`, `ecad_export_plot`, `ecad_export_positions`, `ecad_export_fabrication` | read | E | files as attachments (16 MB at most) |
| `ecad_export_step` | read | E | STEP (GLB, STL with patch 0003: `format`) by the page's OpenCASCADE worker: downloaded for the user, or with `deliver: "page"` (patch 0003) returned as an attachment for the PDM page to keep (ECAD 3D) |
| `ecad_simulate` | read | W (+E for the drawn directives) | ngspice on KiCad's SPICE netlist (`kicadSimNetlist`, `ngspiceService`): several analyses per call (`analyses`: SPICE lines or {type, ...}, at most 8), none = every analysis directive drawn on the schematic (the Verify menu's call), refused with a sentence when there is none; one deck per analysis, run one after the other (`bg_run`, 10 min each); one result per analysis {analysis, line, ok, plots \| error}; vectors downsampled, cut per analysis to fit, every point as CSV; refused while KiCad's Simulator is running |
| `ecad_open_calculator` | view | W (+ `ECAD_APPS=kicad_editor,calculator`) | opens the PCB Calculator in a new tab |

Every check, statistic, output and simulation result carries `report`: {kind, generator (iS1
ECAD Editor version), kicad_version, project, files (the route's file), doc_state (a
fingerprint of the shared document's state: equal = same content), at, summary?}; the PDM page
adds the file's PDM revision when it stores it (Verify menu).

Checks on the server instead (not built): `kicad_tools` (`ECAD_APPS=kicad_editor,kicad_tools`,
a second, smaller headless build) run by a Node process on the PDM server, a separate GPL
program like PCBJam's `web/kicad-tools`: input the saved project files of one PDM revision
(`.kicad_pro`, `.kicad_sch` hierarchy, `.kicad_pcb`, project libraries) in a temporary folder;
it calls `kicad_tools --drc --json [--refill-zones] <board> <out.json>` or `kicad_tools --erc
--json <root sheet>` and stores the JSON (kicad-cli's format, as `ecad_drc`/`ecad_erc`) as the
revision's report: a check-in or release gate that needs no open editor. Its DRC has no
schematic parity and skips the library-parity tests (no eeschema over KIWAY headless,
`wasm/cli/pcb_convert_main.cpp`): parity would need a change there too. The in-editor operations check the live,
unsaved state and put markers on screen; the server checks what was saved.

Still impossible with the agent: autorouting inside the editor (KiCad has no autorouter:
`autoroute` is Freerouting on the user's PC, run by the PDM page through iS1 Agent, below), a
second instance of an existing sheet file, KiCad's symbol and footprint editor windows (the
agent writes library items as KiCad text instead), editing KiCad's bundled libraries, 3D views,
returning STEP bytes to the agent, and running the PCB Calculator's computations (a window for
the user).

### Fifth patch: Import non-KiCad project (Altium, EAGLE, CADSTAR, EasyEDA)

A project of another EDA tool in ECAD Project is opened in the editor by importing it ONCE into a
KiCad project beside it, with KiCad's own importers, in the browser, as desktop KiCad's "Import
Non-KiCad Project" does: Altium (`.PrjPcb` with its `.SchDoc`, `.PcbDoc`, `.SchLib`, `.PcbLib`),
EAGLE (`.sch` and `.brd` of one name), CADSTAR archives (`.csa` and `.cpa` of one name), EasyEDA
Std backups (`.zip`, `.json`) and EasyEDA Pro projects (`.epro`, `.zip`). The import is one-way:
the originals are only read; the user edits the KiCad copy.

- `patches/kicad/0007-is1-altium-import.patch`: KiCad's Altium importers built for
  WebAssembly. They were left out because of `std::basic_string<uint16_t>` in
  `thirdparty/compoundfilereader` (libc++ has no `char_traits<unsigned short>`); it is now
  `std::u16string`. `common/` builds the Altium sources, `pcb_io/altium` and `sch_io/altium` are
  built and registered (Altium Designer, CircuitStudio, CircuitMaker, Solidworks PCB). Allegro
  stays out: it needs `KIPLATFORM::IO::MAPPED_FILE`, which the WebAssembly platform layer lacks.
  The editor grows by ~0.8 MB (`kicad_editor.wasm` 61.5 → 62.3 MB, gzip 16.8 → 17.0 MB).
- `patches/kicad/0008-is1-import-project-schematics.patch`: the EAGLE, CADSTAR and EasyEDA (Std,
  Pro) SCHEMATIC importers built and registered for the editor (PCBJam left them out; their board
  importers and the shared parsers in `common/io` were already built). The symbol converter's
  tree (`KICAD_SYM_CONVERTER_WASM`) still leaves them out: its diet drops the graphics importers
  EasyEDA uses. LTspice, gEDA, PADS and the database library stay out.
- `patches/pcbjam/0005-is1-import-project.patch`: the board editor's engine op `import_project
  {kind?, source, name?, sch_id?, pcb_id?}` (`wasm/bindings/is1_import_project_pcb.h`; the first
  form `import_altium {project_file, name?}` is kind altium) and its schematic half
  (`is1_import_project_sch.h`, in the schematic kiface, registered through
  `is1_import_project.h` so that `occ_service`, which links the board bindings only, links).
  kind left out: from the source's extension (a `.zip` with `project.json` is EasyEDA Pro). As
  `IMPORT_PROJ_HELPER::ImportFiles`: Altium's `.PrjPcb` read as `AltiumProjectHandler` reads it
  (properties `project_file`, `sch0..schN`, its libraries added as `MAIL_ADD_LOCAL_LIB` adds
  them); EAGLE/CADSTAR the schematic and board of the source's name (either may be missing: noted
  in the report); EasyEDA both halves from the one file (a half the file lacks is `absent`, not an
  error; a schematic that is there and that KiCad can't read is told apart on the page, `schematic_unread` with
  `schematic_result.status` "error", and the report says so); EasyEDA Pro one board/schematic pair (`EasyEDAProProjectHandler`: the caller's
  `sch_id`/`pcb_id`, else the first, the others named in the report, where the desktop asks).
  Then the new project made the active one, the schematic plugin + `SCH_FOOTPRINT_FIELD_RECONCILER`
  and the save of every sheet, the board plugin with its default layer mapping +
  `FOOTPRINT_IMPORT_RECONCILER` (the project's footprint library) and the board's settings into
  the project, then `<name>-<kind>-import.txt`: sources, notes, counts (sheets, symbols,
  footprints, nets, tracks, vias, zones), every importer message by severity. Refused when the
  KiCad project exists (`EXISTS`) or the session is read-only. Engine version 4.
- The editor's tool `ecad_import_project {source, kind?, name?, deliver?, sch_id?, pcb_id?}`
  (`web/agent-engine-tools.ts`, not in the agent's groups; `ecad_import_altium` is its Altium
  form): fetches the source's files through the contract into the project's folder in memory (the
  Altium project's files; the other half of an EAGLE/CADSTAR pair; the archive), runs
  `import_project`, uploads every new file into the user's draft (CAS PUT, revision 0) and
  returns the report.
- Server (`server/src/ecad.ts`): a folder with a vault `.PrjPcb`, `.sch`/`.brd`, `.csa`/`.cpa`,
  `.epro`, `.zip` or `.json` is an editor project too; those files (and Altium's documents and
  libraries, EAGLE's `.lbr`) are listed and served read-only as `application/octet-stream` (no
  text masking), a PUT on them is refused (403). A `.zip`/`.json` counts only in a folder without
  a KiCad project in the vault (a KiCad folder's `.zip` is its fabrication outputs). With no KiCad
  design yet a writer has `write` access (nothing to check out); the status has `import {kind,
  label, project, vaultPath, files, imported, kicadProject, report}` (the source the page names,
  else the folder's `.PrjPcb`, `.epro`, EAGLE, CADSTAR, EasyEDA file; kind null for a `.zip`); the
  report `*-<kind>-import.txt` (and `.kicad_wks`) may be saved and is checked in with the project
  (the PDM may refuse it as a design type: then it stays in the working copy). `/api/v1/info`'s
  `altiumImport`, `eagleImport`, `cadstarImport` and `easyedaImport` (EasyEDA Std and Pro) are
  true when the installed editor is at the import's revision or later (`ALTIUM_IMPORT_REVISION`,
  25).
- The page (`web/src/pages/EcadEditor.tsx`): opened on a source (`ecadUrl(projectId, <file>)`, the
  Data page's "Open in iS1 ECAD Editor" (`EcadEntry.tsx` `AltiumOpenButton`) or the upload
  dialog's "Migrate to iS1 ECAD Editor", when the tool's flag is on), it explains the one-way
  import, boots the editor without a file in the board editor (`/is1-ecad/projects/<slug>/-/pcbnew`),
  calls `ecad_import_project`, shows the report with "Save to PDM" (comment "Imported from <tool>
  <file>") or "Review first", and opens the KiCad copy. Once imported the same address opens the
  copy.

- As a function, for a migration (nothing saved): `web/src/pages/ecadProjectImport.ts`
  `convertProject(callEditor, "<source>", {name?, kind?, sch_id?, pcb_id?})` (and
  `convertAltiumProject(callEditor, "<name>.PrjPcb", {name?})`) → `{kind, name, project,
  schematic, board, files: [{path, bytes}], report: {path, text}, summary: {errors, warnings},
  missing, notes, schematicResult, boardResult}`, with the editor at `projectImportFrameUrl(slug)`
  (the source folder's editor project, booted without a file). It calls `ecad_import_project
  {source, deliver: "return"}`: the files come back as attachments, relative to the KiCad
  project's folder, and the copies in the editor's memory are removed. For the upload dialog's
  `migrateProject` (`upload/migrate.ts`): each tool's `migrate: {kind: "importer", flag}` with the
  flags above, and the link `ecadUrl(projectId, <the project file>)` runs the page's import.

- From 0.4.5-is1.31: the import starts at once (the tool no longer waits 30 s for a shared document
  that an editor without a file never gets: `agent-read-doc.ts` `waitsForDocument`), and Altium
  boards with components import (`patches/kicad/0013-is1-kiid-from-a-string-that-is-no-uuid.patch`:
  `KIID::KIID( const std::string& )` made its random id inside the handler of the failed parse,
  which clang compiled to a trap for WebAssembly: "RuntimeError: unreachable" in
  `ALTIUM_PCB::ParseComponents6Data`; found with a link of the same objects with
  `--profiling-funcs`, which names the functions of the trap's stack). An Altium project file that
  names no document (KiCad's QA `issue24456/Fastino_Ground_Isolator.PrjPcb`) is refused at once
  with "The Altium project names no schematic (.SchDoc) or board (.PcbDoc) that is in its folder".

Tests: `server/test/ecad.test.ts` (the Altium scope; the EAGLE, CADSTAR and EasyEDA scopes),
`web/src/pages/ecadProjectImport.test.ts`, `e2e/ecad-altium.e2e.ts` (stand-in editor),
`e2e/ecad-altium-real.e2e.ts` (the real editor on KiCad's Altium QA projects; needs
`ECAD_REAL_DIR`, `KICAD_QA`).

### Third patch: outputs for SUT ECAD's subareas

`patches/pcbjam/0003-is1-outputs-3d-formats-dxf-drill-map.patch` (after 0002) lets the PDM page
keep the editor's outputs in ECAD Schematic, ECAD 3D and ECAD Manufacturing Data (iS1 PDM Web's
Export menu, Regenerate, the agent's `ecad_pdm_outputs`):

- `step_board` takes `options.format` step | glb | stl (`JOB_EXPORT_PCB_3D::SetStepFormat`; the
  OCC worker already writes all three) and names the file accordingly (`format` in the answer);
- `occService.request({kind: "export", …, deliver: "return"})` hands the bytes back instead of
  downloading them (`web/standalone/src/wasm/occ-service.ts`); `ecad_export_step` with
  `deliver: "page"` returns them as an attachment;
- board plots of kind `dxf` (`JOB_EXPORT_PCB_DXF`, one file of the given layers, mm);
- the drill map: `--map-format pdf|svg|dxf|gerber` for `kicadFabExport` (`fab_export.h`,
  `EXCELLON_WRITER::CreateDrillandMapFilesSet` with the map on), `options.drill.map` of
  `ecad_export`.

Not in the editor yet (the page's menu greys them out): VRML (`EXPORTER_VRML`) and a rendered
picture of the board (the 3D viewer's raytracer, off-screen). Verified only by the next build:
it applied cleanly after rebrand.py, 0001 and 0002 on PCBJam ad61129; nothing was compiled.

### Second engine patch: sheets, libraries, layers and stackup, Specctra

`patches/pcbjam/0002-is1-agent-engine-sheets-libraries-stackup-specctra.patch` (applied after
0001) adds `wasm/bindings/is1_agent_pcb2.h` and `is1_agent_sch2.h`; the dispatchers of 0001 ask
them for ops they don't know; `is1PcbAgentVersion()` / `is1SchAgentVersion()` answer 2.

| Op (Call) | Action | Effect | |
|---|---|---|---|
| sch `new_sheet` | `ecad_schematic.new_sheet` | change | a hierarchical sheet with a NEW `.kicad_sch` (`SCH_EDIT_FRAME::InitSheet`, as Draw Sheet with a new file), its pins and the matching hierarchical labels inside; one commit. PCBJam's sheet-created hook writes the child file and uploads it (`persistCreatedSheet`) |
| sch `add_sheet_pins` | `ecad_schematic.add_sheet_pins` | change | pins on a sheet of the sheet on screen, labels in its file |
| sch `sym_libraries` / pcb `fp_libraries` | `ecad_library.project_libraries` | read | the project library table's rows, writable = files in the project folder |
| sch `sym_lib_create` / pcb `fp_lib_create` | `ecad_library.library_create` | change | `<name>.kicad_sym` / `<name>.pretty` + a row in the project's `sym-lib-table` / `fp-lib-table` (`LIBRARY_TABLE::InsertRow`, `Save`, `CreateLibrary`, as `SYMBOL_LIBRARY_MANAGER::addLibrary`) |
| sch `symbol_get` / pcb `footprint_get` | `ecad_library.library_item` | read | an item of any library as KiCad text |
| sch `symbol_save` / pcb `footprint_save` | `ecad_library.library_save` | change | KiCad text (`ParseLibSymbols` / `PCB_IO_KICAD_SEXPR::Parse`), or for symbols a box drawn by the page from a pin list, into a PROJECT library (`SaveSymbol` / `SaveFootprint`) |
| pcb `stackup` | `ecad_inspect.board_stackup` | read | the physical stackup in detail |
| pcb `set_layer_count` | `ecad_board.set_layer_count` | change, NO undo | copper layer count (`PANEL_SETUP_LAYERS` without dialogs); items on removed layers refused, or with `delete_items` removed first in one undoable commit; the stackup follows (`SynchronizeWithBoard`); the user confirms |
| pcb `set_stackup` | `ecad_board.set_stackup` | change, NO undo | thickness, material, epsilon_r, loss tangent, color per item, finish, impedance control, edge plating/connector; board thickness follows (as `PANEL_SETUP_BOARD_STACKUP`); the user confirms |
| pcb `export_dsn` | `ecad_board.export_dsn` | read | `DSN::ExportBoardToSpecctraFile` to MEMFS (no file dialog), returned as text with `board_revision` (the document fingerprint) |
| pcb `import_ses` | `ecad_board.import_ses` | change | `DSN::ImportSpecctraSession` on a copy of the board (saved and reloaded in MEMFS), then ONE commit: unlocked tracks/vias replaced, moved parts moved; refused when `board_revision` differs from now unless `force`; reports tracks/vias added, unrouted |
| – | `ecad_board.autoroute` | change | run by the PDM page (export_dsn → Freerouting through iS1 Agent → import_ses); the editor's own handler answers "autoroute runs through the PDM page" |

KiCad's menu import (`PCB_EDIT_FRAME::ImportSpecctraSession`) clears the undo list; ours does
not. Layer count and stackup have no undo step, as in KiCad's Board Setup.

The Symbol and Footprint Editors' own saves (Save, Save As into a project library, New Library…,
Manage Libraries' project tables) are no document save: PCBJam's `kicadCollabOnSave` hook fires
only for sheets, the board and the .kicad_pro. `web/project-file-sync.ts` (started by the host
bridge) wraps the editor's file system: a `.kicad_sym`, `.kicad_mod`, `.kicad_dru` or lib table
in the project folder that KiCad renames into place (its temp-file-then-rename write) or closes
after opening it for writing is handed to the same save sink (`window.kicadCollab.onSave`), once
per path and turn of the event loop; the page's own staging (`FS.writeFile`, `createDataFile`),
temp files, autosaves and paths outside the project are not. E2e `ecad-project-libs`. A `.kicad_mod` or `.kicad_sym` that KiCad deletes or renames away is
deleted in the draft (`web/project-file-gone.ts`, `DELETE …/files/{path}`), a design block's files too.

Library files reach the PDM: the page uploads every file a library change wrote (the library,
the table) into the user's draft with the editor's own save path (`uploadFileBytes`, CAS PUT,
`x-pcbjam-file-revision` 0 for a new file); new sheet files go through PCBJam's sheet-created
hook. The adapter accepts them (its PUT takes `.kicad_sch`, `.kicad_sym`, `.kicad_mod`,
`sym-lib-table`, `fp-lib-table`), but Save to PDM checks in only `.kicad_pro`, `.kicad_sch`,
`.kicad_pcb`, `.kicad_sym` (`KICAD_VAULT_EXT`, server/src/ecad.ts): footprints (`.pretty/*.kicad_mod`)
and the library tables stay in the draft, and the vault's own ones are not even served to the
editor. The adapter change: add `kicad_mod` and `(fp|sym)-lib-table` to `KICAD_VAULT_EXT`
(listing and check-in), and accept those file types in the PDM system the files are added to.

Not verified until the next wasm build (written against the KiCad 10 source of the pinned
PCBJam, not compiled): every engine operation; in particular DRC and zone fill on the main
stack without a progress reporter (both wait for KiCad's thread pool), the IPC-2581 and ODB++
plugins in WebAssembly, ERC's cleanup changing the schematic (as the dialog does), the
simulator shared with KiCad's Simulator window, and everything of the second patch: the project
library tables when the project has none yet, labels written into a sheet other than the one on
screen, the board copy `import_ses` routes, and the Specctra export's footprint flips outside a commit.

## Describe a board (a sentence → plan → schematic → layout)

`web/src/boardFlow/`, at `/projects/<id>/new-board`, then beside the editor (`…/ecad?path=…&flow=1`).
The plan (`server/src/boardPlan.ts`) is made of circuit blocks (`circuit.ts`), by the user's agent
(purpose `board-plan`: library search, pins, the proposal, answered by the page) or, without one, from the
sentence's words. The schematic goes in with `ecad_schematic edit_items`, one undo step per block (big
blocks: per 48 items, below the editor's confirmation at 50); every part's symbol, footprint and pin names
are checked against the libraries first. The layout: `update_pcb`, placement in the page (`placement.ts`),
ground areas, routing by is1-autoroute (`router/`, wasm in `boardRouter.worker.ts`, which the server serves
with its own Content-Security-Policy), applied with `import_ses` as one undo step, then `fill_zones`. ERC
and DRC are the editor's. Track widths come from the net's name (`widthOf`), not from the current it
carries. Plan and step are kept in the browser (localStorage, per user and project), the design in the
working copy. A new block: its parts in `circuit.ts`, its id in `boardPlan.ts`, texts in
`i18n/locales/*/board.ts`, its symbols and footprints in `libraryFixture.json`.

## The source archive

`source.tar.gz` unpacks to `is1-ecad-editor-<version>/`:

- `pcbjam/`: PCBJam at the pinned commit with every submodule (KiCad, wxWidgets, pcbjam-shared,
  pcbjam-shared-ui and their own submodules) at the commits it pins, exactly as committed;
- `is1-ecad/`: `is1-ecad.patch` (what `rebrand.py` changed in that tree), `rebrand.py` and the
  files it copies, `build-is1-ecad.sh`, `CHANGES-IS1-ECAD.md`, this note, `BUILD-INFO.txt`;
- `dependency-sources/`: the third-party source archives the wasm build downloaded (Boost,
  OpenCASCADE, Cairo, FreeType, HarfBuzz, ...; pinned by SHA-256 in PCBJam's
  `scripts/common/versions.sh`) and the emscripten ports compiled in.

The JavaScript packages the web editor bundles are pinned by `pcbjam/web/pnpm-lock.yaml`; the
toolchain (emsdk, pinned in PCBJam's Docker image) is a general-purpose tool, not part of it.

## Updating PCBJam

Change `PCBJAM_COMMIT` and the four submodule commits in `scripts/build-is1-ecad.sh` (the
script checks them against the commit's gitlinks), bump `IS1_REVISION` when only our changes
move, and run `python3 scripts/is1-ecad/rebrand.py <tree> --dry-run`: every targeted edit checks
that what it replaces is still there, and the list of what would remain shows new strings.

TODO (layout, found by e2e/ecad-layout-sweep.e2e.ts; production 0.4.5-is1.24 has them too, the sweep
lists them as KNOWN; the PCB Editor's Colors page and a click's release ticking a control in a
dialog that opens under the pointer are fixed from 0.4.5-is1.30, CHANGES 44-45): in Board Setup and Schematic Setup the sweep counts rows scrolled out of view under
"Import Settings from Another …" (the check should clip to the scrolled area); the column heads of
Schematic Setup > Pin Conflicts Map overlap; Schematic Setup > Violation Severity asks to reload
severities changed outside the dialog. Also: when KiCad's open waits on a message box the agent's
tools should quote it.

### KiCad 10.0.9

PCBJam ad61129 pins KiCad 10.0.7 (+168 PCBJam commits, f8ddacd); no PCBJam release is on a
later KiCad yet. `patches/kicad/0000-kicad-10.0.9.patch` is KiCad's tag 10.0.9 (dbb37d9) merged
into f8ddacd: the diff of that merge against f8ddacd, without `qa/`, `demos/` and
`translation/` (not built), applied before our other kicad patches. To redo it (when PCBJam
moves, or for 10.0.10): fetch PCBJam's kicad mirror and KiCad's tag (GitHub
`KiCad/kicad-source-mirror`; gitlab.com's robots.txt disallows automated `.git` fetches), `git
merge` the tag into the pinned submodule commit, resolve, and write
`git diff --binary --full-index <pin> HEAD -- . ':!qa' ':!demos' ':!translation'`.

The six conflicts of 10.0.7+PCBJam → 10.0.9 and how they were resolved:

| File | Resolution |
|---|---|
| `common/kiway_player.cpp` | PCBJam's modal-frame block (centre, dialog notice) kept; the focus goes through 10.0.9's `KIPLATFORM::UI::SetFocusWhenActive` |
| `common/widgets/text_ctrl_eval.cpp` | 10.0.9's `GetFormula` / `RestoreFormula` (formulas remembered) kept; PCBJam's `DoSetValue` override now clears the remembered expression only for a value that is not the evaluator's own result, so a refilled control still forgets a stale expression and a formula still comes back for editing |
| `eeschema/CMakeLists.txt` | both: 10.0.9's `sch_io_wire_detour.cpp` and PCBJam's `pcbjam_lib` plugin |
| `eeschema/files-io.cpp` | 10.0.9's `saveSchematicFile( …, bool isSaveAs )` (Save Copy As leaves the project modified) with PCBJam's save hook unchanged: every successful save, Save As and Save Copy As included, still calls `kicadCollabOnSave` for the schematic and, for the root sheet, the project file |
| `eeschema/tools/sch_actions.h` | `PLACE_SYMBOL_PARAMS`: 10.0.9's `m_PlaceAllUnits` third, PCBJam's placement hooks after it (the one PCBJam caller is updated by pcbjam/0010) |
| `eeschema/widgets/panel_symbol_chooser.cpp` | PCBJam's early footprint-override reset kept; the footprint from 10.0.9's `GetFootprint()` (inherited by derived symbols) |

`patches/pcbjam/0010-is1-kicad-10.0.9-wasm-layer.patch`: the wasm `kiplatform` stubs of 10.0.9's
new `KIPLATFORM::UI` calls (`RunWhenActive` runs now, `SetFocusWhenActive` focuses now,
`ActivateWithoutPresenting` false so the caller raises, `SupportsKeyState` true: 10.0.7's
behaviour; `EnsureVisible`, gone from 10.0.9, removed), and the plugin placement call with the
new `m_PlaceAllUnits` field. File formats are unchanged (boards 20260206, symbol libraries
20251024): files saved by desktop 10.0.9 open here and the reverse.
