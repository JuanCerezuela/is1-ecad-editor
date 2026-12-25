# iS1 ECAD Editor: the KiCad editor of iS1 PDM Web

iS1 ECAD Editor is the schematic and PCB editor iS1 PDM Web shows at `/is1-ecad/`. It is
[PCBJam](https://github.com/PCBJam/pcbjam) (KiCad 10 compiled to WebAssembly, with a web editor
around it; GPL-3.0-or-later), built from source at a pinned commit, renamed and stripped of
PCBJam's hosted services. It is not PCBJam or KiCad and is not affiliated with their authors.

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
    badge links to an About/Legal page (`/is1-ecad/legal.html`) that says:
    *"iS1 ECAD Editor is based on KiCad (kicad.org) and PCBJam, free software under the GNU GPL
    v3 or later, with NO WARRANTY. Source code: /is1-ecad/source.tar.gz"* and, with the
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
  process when the browser runs out of memory). The PDM page that holds the iframe must allow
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

| What | Where | Size (10.0.5) | Loaded |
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

**URLs and caching.** `/is1-ecad/libs/kicad/<tag>/{manifest.json, fp-index.json, sizes.json,
<id>/manifest, <id>/bundle}`, `/is1-ecad/libs/kicad-models/<tag>/{manifest.json, <lib>/manifest}`,
`/is1-ecad/libs/kicad-models/blobs/sha256/<hash>`: public like the editor, same origin (the
editor's `connect-src 'self'` holds), `Cache-Control: public, max-age=31536000, immutable` (the
tag or the hash is in every address), ETag, `Content-Encoding: br` as stored (a client without
br gets it decompressed by the server). The publish scripts' `_uploads.json` and
`blobs/registry.json` are not served. `GET /api/v1/ecad/api/libraries` (signed in) says what
there is: each tag with its library and item counts, the tag the installed editor reads, the
licence and attribution, and the company libraries.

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
  = "0"` turns it off.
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

## Messages with the PDM page (postMessage)

`src/lib/host-bridge.ts` (`scripts/is1-ecad/web/host-bridge.ts`), only when the editor is in a
frame, only with the same origin (`targetOrigin = location.origin`; incoming messages are taken
only with `event.origin === location.origin` and `event.source === window.parent`).

Editor to page, all with `source: "is1-ecad"`:

| Message | When |
|---|---|
| `{type: "ready", app}` | the editor can be used (load trace `ui:ready`) |
| `{type: "dirty", dirty, app, file?}` | the modified state changes, and in answer to `query` |
| `{type: "saved", files: [paths], at, dirty}` | the PDM committed the PUT of these files (a save), sent as soon as the last upload of that save is confirmed; until then the document counts as unsaved (`dirty`) |
| `{type: "error", message}` | the wasm instance died (a terminal error); also if `save` cannot run |
| `{type: "stalled", seconds, on, dirty}` | KiCad has been stuck 20 s: a handler parked with no dialog open, no loop turning (the paste-move's sleeps) and no wait resolving; the page shows "The editor stopped responding" with Save and reload; a save that can't get through (KiCad's save runs on its own loop) is said, with Reload without saving |
| `{type: "stall-over"}` | it moves again (the page drops the notice unless a save and reload is under way) |

Keyboard focus: wx cancels every mousedown on KiCad's canvases, which would otherwise be what
moves the browser's focus back into the editor's frame; the host bridge takes the focus back on
any press in the editor (capture phase, `window.focus()` when the document hasn't it), and the
page gives it back to the frame when one of its own dialogs or menus closes.

Page to editor: `{target: "is1-ecad", type: "save"}` runs KiCad's `common.Control.save` (what
Ctrl+S does) through the merged editor's existing `kicadTestRunAction` export;
`{type: "query"}` (target optional) is answered with a `dirty` message.

Agent tools (the page relays them to the Agent: GitHub Copilot through iS1 Agent, or the PDM's
own models):

- `{target: "is1-ecad", type: "tools"}` → `{source: "is1-ecad", type: "tools", tools: [{name,
  description, input_schema, effect, actions}]}`: nine **group tools**, not one tool per
  operation. `input_schema` is `{type: "object", properties: {action: {enum: [...]}, args:
  {type: "object"}}, required: ["action"]}`; `actions` maps each action to its effect
  (`"read"|"view"|"change"`), and `effect` is that effect when all actions share it, else
  `"mixed"`. The page asks for approval per action (`actions[args.action]`), not per group.
  Each description lists its actions, one line each, and points to `ecad_help`.
- `{target: "is1-ecad", type: "call", id, tool, args}` → `{source: "is1-ecad", type: "result", id,
  ok, result?, error?, files?}`. For a group: `tool: "ecad_board", args: {action:
  "move_footprint", args: {ref: "U1", x: 20, y: 30}}`; the action runs the operation listed
  below under its flat name, unchanged. `ecad_help {action: "describe", args: {tool, action}}`
  returns that action's description, its effect, the editor it needs and its exact JSON schema
  (`args_schema`); without `args.action`, the group's actions. An unknown action is answered
  with the valid ones; an action for the other editor (`ecad_board` in the schematic) says how
  to switch. The flat names (`ecad_move_footprint`, ...) stay callable with their own `args`,
  but are not listed. Calls run one at a time. Errors are sentences the model can act on
  ("U7 is on another sheet (power.kicad_sch): show it with ecad_zoom_to ... first"). Results are
  compact JSON; above about 24 000 characters a list is cut with `{items, truncated: true, total,
  note: "truncated to N of M; narrow with ..."}`.

Report tools, published on their own beside the groups (all read; `scripts/is1-ecad/web/agent-reports.ts`
computes, `agent-tools.ts` gathers the inputs): each answers a typical question in one call, with
units in the keys (`x_mm`, `length_mm`, `area_mm2`), lists cut with a last entry `"truncated, N more"`,
a `source` (live editor, saved file, KiCad's DRC) and, for nets, `status` {verified, unverified, missing}.

| Tool | Arguments | Result |
|---|---|---|
| `ecad_net_report` | `net` or `nets` (≤ 8, wildcards), `drc` auto/run/skip, `schematic`, `max_pads`, `max_vias` | pads (ref, pad number, SMD/THT/NPTH, layers, position, pin name/type), components with the nets of their other pins, tracks per layer (segments, length, widths), vias, layer changes (vias, THT pads), zones (layers, filled area, island removal, fill islands), KiCad's Net Inspector numbers, connectivity from KiCad's DRC (unconnected items, copper groups, unrouted positions; the last DRC is reused while the board is unchanged), the net's DRC items. From the schematic editor: the board file as saved, no connectivity |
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
| `ecad_schematic` (schematic editor) | set_field, set_footprint, add_symbol, annotate, edit_items, new_sheet, add_sheet_pins: all change |
| `ecad_board` (board editor, except place/update_pcb) | move_footprint, flip_footprint, change_footprint, add_footprint, fill_zones, edit_items, place, update_pcb, board_setup_change, set_layer_count, set_stackup, import_ses, autoroute: change; export_dsn: read |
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

Schematic (`is1SchAgentCall`): `erc` (as `DIALOG_ERC`: annotation check, `ERC_TESTER::RunTests`,
markers, report = `ERC_REPORT::WriteJsonReport`, as `kicad-cli sch erc`), `sheets`,
`sheet_items` {sheet, types, ids, sexpr, cursor, limit} (any sheet, with nets), `symbols`
{pattern, pins}, `nets` {pattern} (the connection graph, as the XML netlist exporter walks it),
`netlist` {format: kicad|xml}, `bom` {fields, include_dnp}, `export` {kind: pdf|svg, all}
(`SCH_PLOTTER`), `sim_directives`, `symbol_info` {lib_id}, `annotate` {scope, order, algorithm,
start, reset} (`SCH_EDIT_FRAME::AnnotateSymbols`), `add_symbol` {lib_id, x, y, unit, rotation,
mirror, ref, value, footprint, fields} (as `SCH_DRAWING_TOOLS::PlaceSymbol`, auto-numbered).

The agent tools (`scripts/is1-ecad/web/agent-engine-tools.ts`, copied to
`web/standalone/src/lib/agent-engine-tools.ts`; `agent-tools.ts` appends its `ENGINE_TOOLS` to
its list). E = needs the engine patch (wasm step); W = web code only:

| Tool | Effect | | |
|---|---|---|---|
| `ecad_drc` | read | E | DRC with schematic parity; summary {errors, warnings, excluded, pass} + kicad-cli JSON |
| `ecad_erc` | read | E | ERC of every sheet; summary + kicad-cli JSON |
| `ecad_board_stats` | read | E | Board Statistics |
| `ecad_net_lengths` | read | E | lengths per net and layer, diff pairs and skew |
| `ecad_schematic_sheets`, `ecad_sheet_items`, `ecad_schematic_symbols`, `ecad_schematic_nets` | read | E | the whole hierarchy and its connectivity |
| `ecad_search_library` | read | W | names in the published libraries (`manifest.json`, per-library `manifest`, `fp-index.json`) |
| `ecad_library_symbol`, `ecad_library_footprint` | read | E | a library item's pins/pads and fields |
| `ecad_zones`, `ecad_board_setup` | read | E | zones; rules, net classes, layers, stackup |
| `ecad_flip_footprint`, `ecad_change_footprint`, `ecad_add_footprint`, `ecad_fill_zones` | change | E | one undo step each |
| `ecad_board_setup_change` | change | E | no undo (as Board Setup); the user confirms |
| `ecad_annotate`, `ecad_add_symbol` | change | E | one undo step each |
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
temp files, autosaves and paths outside the project are not. E2e `ecad-project-libs`.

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
