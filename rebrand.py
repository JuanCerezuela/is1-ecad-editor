#!/usr/bin/env python3
"""Turn a PCBJam source tree (github.com/PCBJam/pcbjam at the pinned commit, submodules checked
out) into the source of iS1 ECAD Editor.

  rebrand.py <pcbjam tree> [--dry-run] [--allow-missing]

  --dry-run        change nothing: list what would change and what would remain
  --allow-missing  files of absent submodules are reported instead of failing (for a dry run
                   on a clone without submodules; a real build never passes it)

PCBJam is KiCad compiled to WebAssembly plus a web editor around it, GPL-3.0-or-later (the
pcbjam-shared contract and pcbjam-shared-ui are MIT). iS1 ECAD Editor is a modified version of
it, served by iS1 PDM Web in an iframe. What this script does (CHANGES-IS1-ECAD.md, GPLv3 §5(a)):

  1. the name: "PCBJam" -> "iS1 ECAD Editor" where a person reads it (titles, dialogs, the
     plugin manager, the memory dialog, toasts), never in identifiers, protocol headers,
     storage keys, file names, comments or copyright/licence lines;
  2. no third-party calls: the error reporter (Sentry SDK / Better Stack) and the analytics
     (Plausible) are replaced by our modules that send to the iS1 PDM server serving the
     editor (/api/client-errors, /api/usage), so neither SDK is bundled; a postMessage bridge
     tells the PDM page ready/dirty/saved/error and takes save/query, and offers the agent
     tools (lib/agent-tools.ts) on the open design; links to
     pcbjam.com, app.pcbjam.com docs, Discord, GitHub issues and the PCBJam e-mail go away;
     libraries come from the PDM's own /is1-ecad/libs (build script), not cdn.pcbjam.com, with
     the company ECAD library of the PDM's vault next to them (wasm/libs/is1-company-source.ts);
  3. served under /is1-ecad/ (Vite base, the airlock page, favicons; "is1-ecad" is the router's scope);
  4. the brand: iS1 ECAD Editor's own icons (scripts/is1-ecad/brand, original artwork) in
     public/ and public/brand (VITE_BRAND_BASE), PCBJam's social cards removed;
  5. an About/Legal page (public/legal.html) linking the source archive served next to the
     editor (GPLv3 §6(d)); the version badge rewritten to link them but not shown over the editor
     (Help > About iS1 ECAD Editor, patches/kicad/0001, has the version and both links).

KiCad's own About dialog, copyright and licence notices are not touched.
Every targeted edit checks that what it replaces is there exactly as expected, so a new PCBJam
commit that moved things fails here instead of building something half renamed.
"""
import os, re, shutil, sys

HERE = os.path.dirname(os.path.abspath(__file__))
NEW = 'iS1 ECAD Editor'
args = [a for a in sys.argv[1:] if not a.startswith('--')]
DRY = '--dry-run' in sys.argv
ALLOW_MISSING = '--allow-missing' in sys.argv
if len(args) != 1:
    sys.exit(__doc__)
TREE = os.path.abspath(args[0])
P = lambda *a: os.path.join(TREE, *a)

files = {}          # rel path -> new text (in memory; written at the end unless --dry-run)
copies = []         # (src abs, dst rel)
changes = []        # (rel, what)
missing = []
errors = []

def exists(rel): return rel in files or os.path.exists(P(rel))
def read(rel):
    if rel in files: return files[rel]
    return open(P(rel), encoding='utf-8').read()
def write(rel, text, what):
    files[rel] = text
    changes.append((rel, what))
def need(rel):
    if exists(rel): return True
    (missing if ALLOW_MISSING else errors).append(rel)
    return False
def sub(rel, old, new, what, count=1):
    if not need(rel): return
    s = read(rel)
    n = s.count(old)
    if n != count:
        errors.append(f'{rel}: expected {count} of {old[:70]!r}, found {n}'); return
    write(rel, s.replace(old, new), what)
def resub(rel, pattern, new, what, min_count=1, flags=0):
    if not need(rel): return
    s, n = re.subn(pattern, new, read(rel), flags=flags)
    if n < min_count:
        errors.append(f'{rel}: expected {pattern!r} at least {min_count}x, found {n}'); return
    write(rel, s, f'{what} ({n}x)')
def replace_file(rel, text, what):
    if not need(rel): return
    write(rel, text, what)
def copy(src, dst, what):
    copies.append((src, dst)); changes.append((dst, what))

SA = 'web/standalone'

# ------------------------------------------------------------------ 2. no third-party calls
# Error reports and usage go to the iS1 PDM server that serves the editor (its Administration
# console shows them), never to a third party: our own modules (scripts/is1-ecad/web/), same
# exports as PCBJam's, no Sentry SDK, no Plausible script.
WEB = os.path.join(HERE, 'web')
def ours(name): return open(os.path.join(WEB, name), encoding='utf-8').read()
replace_file(f'{SA}/src/lib/error-reporting.ts', ours('error-reporting.ts'),
             'error reports to the PDM (POST /api/client-errors) instead of Better Stack through the Sentry SDK')
replace_file(f'{SA}/src/lib/analytics.ts', ours('analytics.ts'),
             'usage (open/close) to the PDM (POST /api/usage) instead of Plausible')
# The PDM page that holds the editor: ready, dirty, saved, error; save and query from it.
if need(f'{SA}/src/main.tsx'):
    write(f'{SA}/src/lib/host-bridge.ts', ours('host-bridge.ts'), 'postMessage bridge to the PDM page (new)')
    # The agent tools the PDM page calls through the bridge (loaded when first asked for).
    write(f'{SA}/src/lib/agent-tools.ts', ours('agent-tools.ts'), 'agent tools over the bridge (new)')
    # The tools on KiCad's engine (DRC, ERC, nets, outputs, ...: patches/pcbjam/), merged by agent-tools.ts.
    write(f'{SA}/src/lib/agent-engine-tools.ts', ours('agent-engine-tools.ts'), 'agent tools on the engine (new)')
    write(f'{SA}/src/lib/agent-high-speed-tools.ts', ours('agent-high-speed-tools.ts'), 'agent tools of high-speed design: impedance profiles, signal chains (new)')
    write(f'{SA}/src/lib/check-report-fit.ts', ours('check-report-fit.ts'), "the page's whole ERC/DRC report, cut only past millions of characters (new)")
    # The report tools' computations (net, component, DRC/ERC summaries, the schematic from its files): plain functions.
    write(f'{SA}/src/lib/agent-reports.ts', ours('agent-reports.ts'), 'agent report computations (new)')
    write(f'{SA}/src/lib/agent-read-doc.ts', ours('agent-read-doc.ts'), 'which document the agent reads: the file in a read-only view (new)')
    write(f'{SA}/src/lib/agent-args.ts', ours('agent-args.ts'), "a tool call's arguments checked against its schema (new)")
    write(f'{SA}/src/lib/agent-doc-state.ts', ours('agent-doc-state.ts'), 'a fingerprint of the open design, with its deletions (new)')
    write(f'{SA}/src/lib/agent-drc.ts', ours('agent-drc.ts'), 'when the agent uses, waits for or is refused beside a DRC (new)')
    write(f'{SA}/src/lib/agent-safety.ts', ours('agent-safety.ts'), "no file contents to the model, the agent's words quoted in dialogs (new)")
    write(f'{SA}/src/lib/base-path.ts', ours('base-path.ts'), 'base path for hard navigations (new)')
    # Two windows on different versions of a file never share its document (patches/pcbjam/0015 uses these two).
    write(f'{SA}/src/wasm/collab/is1-room-files.ts', ours('room-files.ts'), 'which contents of a file this window works on (new)')
    write(f'{SA}/src/wasm/collab/is1-room-windows.ts', ours('room-windows.ts'), 'only windows on the same contents share a document (new)')
    # A board opens and is edited before its shared document is made (patches/pcbjam/0016 has the calls).
    write(f'{SA}/src/wasm/collab/is1-late-document.ts', ours('late-document.ts'), 'when a board gets its shared document, and which window makes it (new)')
    write(f'{SA}/src/wasm/collab/is1-late-board.ts', ours('late-board.ts'), "the document from KiCad's own state, in slices (new)")
    write(f'{SA}/src/wasm/collab/is1-layout-of.ts', ours('layout-of.ts'), "a large board's header, found by a worker (new)")
    write(f'{SA}/src/wasm/collab/is1-layout-of.worker.ts', ours('layout-of.worker.ts'), 'its worker (new)')
    write(f'{SA}/src/wasm/collab/is1-late-start.ts', ours('late-start.ts'), 'a board opened without its document, or with that of another window (new)')
    # The document of a large board goes when no other window is there and KiCad has all of it (patches/pcbjam/0058 has the calls).
    write(f'{SA}/src/wasm/collab/is1-window-stand.ts', ours('window-stand.ts'), 'which windows of the browser are at a board, by a lock of each (new)')
    write(f'{SA}/src/wasm/collab/is1-late-page.ts', ours('late-page.ts'), "what the page lets go of with a board's document (new)")
    write(f'{SA}/src/wasm/collab/is1-late-release.ts', ours('late-release.ts'), "a large board's shared document goes again, never with something KiCad doesn't have (new)")
    # One edit costs what it changes, not what the board has (patches/pcbjam/0023 has the calls).
    write(f'{SA}/src/wasm/collab/is1-kept-children.ts', ours('kept-children.ts'), 'who is inside whom in a shared document, kept from edit to edit (new)')
    # The library editors' files (.kicad_sym, .kicad_mod, lib tables, .kicad_dru) go through the save hook too.
    write(f'{SA}/src/lib/is1-project-file-gone.ts', ours('project-file-gone.ts'), 'what KiCad deletes in a library is deleted in the draft (new)')
    write(f'{SA}/src/lib/is1-project-file-sync.ts', ours('project-file-sync.ts'), 'library and table files saved like documents (new)')
# The company ECAD library (iS1 PDM's vault, /api/v1/ecad/api/company-libs) in the global library
# tables next to KiCad's official libraries, which stay what they are (static files, /is1-ecad/libs).
write(f'{SA}/src/wasm/libs/is1-company-source.ts', ours('company-libs.ts'), 'the company ECAD library next to KiCad\'s (new)')
# KiCad's official libraries load lazily (wasm/libs/is1-lazy-libs.ts): the list and one combined
# index of their items (built with the editor, build-libs-index.ts) when the editor opens, a
# library's bundle when one of its items is first opened; PCBJam fetched every bundle at boot.
write(f'{SA}/src/wasm/libs/is1-lazy-libs.ts', ours('lazy-libs.ts'), 'KiCad\'s libraries loaded lazily, listed from one combined index (new)')
write(f'{SA}/scripts/is1-libs-index.ts', ours('build-libs-index.ts'), 'the combined index of KiCad\'s libraries, built with the editor (new)')
sub(f'{SA}/src/lib/config.ts', 'import { cdnLibsSource } from "@/wasm/libs/cdn-source";\n',
    'import { cdnLibsSource } from "@/wasm/libs/cdn-source";\nimport { withCompanyLibs } from "@/wasm/libs/is1-company-source";\nimport { lazyOfficialLibs } from "@/wasm/libs/is1-lazy-libs";\n', 'company library and lazy library source imports')
sub(f'{SA}/src/lib/config.ts', '            ? cdnLibsSource(CDN_LIBS_MANIFEST_URL)\n',
    '            ? withCompanyLibs(lazyOfficialLibs(cdnLibsSource(CDN_LIBS_MANIFEST_URL), CDN_LIBS_MANIFEST_URL), API_BASE_URL)\n', 'the company ECAD library next to KiCad\'s official ones, which load lazily')
# 3D models: fetched when the 3D view (or a STEP export) needs them, in every session, not prefetched
# for the whole board when a project opens (PCBJam defers only for read-only viewers): with the
# library index that keeps the requests of an editor's first seconds well under a per-address rate
# limit. KiCad's 3D viewer fetches each model it shows (the C++ ensure path); the session menu's
# 3D entry still runs the parked prefetch first.
sub(f'{SA}/src/components/WasmTool.tsx', '          deferModelPrescan: readOnly,\n',
    '          // iS1: every session (3D models when the 3D view needs them, not at project open).\n          deferModelPrescan: true,\n',
    '3D models fetched on first use in every session, not prefetched at project open')
# The agent's reads (lib/agent-tools.ts, agent-read-doc.ts) know a read-only session: its shared
# document stays empty, so they read KiCad's file of what is on screen, and changes say why not.
sub(f'{SA}/src/components/WasmTool.tsx',
    '    (window as { __pcbjamCollabDoc?: unknown }).__pcbjamCollabDoc = panelDoc;\n  }, [panelDoc]);\n',
    '    (window as { __pcbjamCollabDoc?: unknown }).__pcbjamCollabDoc = panelDoc;\n  }, [panelDoc]);\n'
    '  // iS1: the session is read-only (Open read-only, a reader): the agent tools read the file on screen.\n'
    '  React.useEffect(() => {\n    (window as { __is1EcadReadOnly?: boolean }).__is1EcadReadOnly = readOnly === true;\n  }, [readOnly]);\n',
    'the session\'s read-only state for the agent tools (window.__is1EcadReadOnly)')
# The log's "console (N)" button lies over the coordinates in KiCad's status line: once the editor is open it is there only
# after a failure (which opens the log by itself). While loading it stays: the log says what a load that hangs is doing.
sub(f'{SA}/src/components/WasmTool.tsx', '      {(!effectiveChromeHidden || fatal) && (\n        <ConsolePanel',
    '      {((!effectiveChromeHidden && !ready) || fatal || showLog) && (\n        <ConsolePanel',
    'the log button only while loading and after a failure')
# A read-only view's open that stops on a KiCad message box: the box is answerable above the boot
# overlay, and the read-only lock waits for it (readonly_open_dialog.py).
sys.path.insert(0, HERE)
from readonly_open_dialog import EDITS as READONLY_OPEN_DIALOG
for _rel, _old, _new in READONLY_OPEN_DIALOG:
    sub(f'{SA}/{_rel}', _old, _new, 'a read-only view answers KiCad\'s dialogs during the open, the lock waits for them')
# PCBJam's hard navigations are root paths: under /is1-ecad/ they get the base (lib/base-path.ts).
IMPORT_BASE = 'import { withBase } from "@/lib/base-path";\n'
def base_nav(rel, pairs):
    if not need(rel): return
    s = read(rel)
    for old, new, count in pairs:
        if s.count(old) != count:
            errors.append(f'{rel}: expected {count} of {old[:70]!r}, found {s.count(old)}'); return
        s = s.replace(old, new)
    write(rel, IMPORT_BASE + s, 'navigations under the base path')
base_nav(f'{SA}/src/components/wasm-tool/tool-navigation.ts', [
    ('win.location.assign(url);', 'win.location.assign(withBase(url));', 2),
    ('crossProbe?.openOrFocus(nextTool, url)', 'crossProbe?.openOrFocus(nextTool, withBase(url))', 2)])
# KiCad's Tools › Calculator Tools (and any tool but the other editor) went to its address IN THIS
# PAGE: in the PDM page's frame the schematic or PCB editor was replaced by the calculator, unsaved
# work and all (no question). It opens in a new tab instead, as the agent's ecad_open_calculator
# does (the server serves …/-/calculator as a window of its own; e2e/ecad-menu-crawl.e2e.ts).
sub(f'{SA}/src/components/wasm-tool/tool-navigation.ts',
    '''    if (isProbeTool(nextTool) && crossProbe?.openOrFocus(nextTool, withBase(url))) return true;
    markDeliberateNavigation();
    win.location.assign(withBase(url));
    return true;
  };''',
    '''    if (isProbeTool(nextTool) && crossProbe?.openOrFocus(nextTool, withBase(url))) return true;
    // iS1: every other tool in a new tab; this page (the editor, perhaps with unsaved work) stays.
    if (!isProbeTool(nextTool)) {
      win.open(withBase(url), "_blank", "noopener");
      return true;
    }
    markDeliberateNavigation();
    win.location.assign(withBase(url));
    return true;
  };''', 'KiCad\'s other tools (the calculator) open in a new tab, the editor stays')
base_nav(f'{SA}/src/components/WasmTool.tsx', [
    ('window.location.assign(projectPath(currentScope(), slug, path) + window.location.search);',
     'window.location.assign(withBase(projectPath(currentScope(), slug, path)) + window.location.search);', 1),
    ('exitUrl: redirectTargetFor(APP_URL, exitPath) ?? exitPath,', 'exitUrl: redirectTargetFor(APP_URL, exitPath) ?? withBase(exitPath),', 1)])
base_nav(f'{SA}/src/components/NewFileDialog.tsx', [
    ('window.location.assign(projectPath(scope, slug, finalName));', 'window.location.assign(withBase(projectPath(scope, slug, finalName)));', 1)])
base_nav(f'{SA}/src/pages/ProjectView.tsx', [
    ('window.location.assign(projectToolPath(scope, slug, tool));', 'window.location.assign(withBase(projectToolPath(scope, slug, tool)));', 1)])
sub(f'{SA}/src/main.tsx', 'import { initAnalytics } from "./lib/analytics";\n',
    'import { initAnalytics } from "./lib/analytics";\nimport { initHostBridge } from "./lib/host-bridge";\n', 'host bridge import')
sub(f'{SA}/src/main.tsx', '\ninitAnalytics();\n', '\ninitAnalytics();\ninitHostBridge();\n', 'host bridge started')

# Loading survives a busy server (429 from the web server's per-address limit, 502/503/504 while the
# PDM restarts): web/src/fetchRetry.ts (shared with iS1 PDM Web) retries every same-origin GET/HEAD
# with backoff, jitter and Retry-After for ~30 s, never a write, never an HTML page as a payload; the
# glue scripts likewise; "The server is busy, retrying…", then "Couldn't load" with Try again.
PDM_WEB = os.path.join(HERE, '..', '..', 'web')
def pdm_web(name): return open(os.path.join(PDM_WEB, name), encoding='utf-8').read()
write(f'{SA}/src/lib/is1-update-lines.ts', pdm_web('src/agentPlain/updateLines.ts'), "what Update PCB changes, sorted for the question about it, as in the PDM's panel (new)")
write(f'{SA}/src/lib/is1-fetch-retry.ts', pdm_web('src/fetchRetry.ts'), 'requests retried while the server is busy (new)')
write(f'{SA}/src/lib/is1-fetch-retry-install.ts',
      '// iS1: fetch retried while the server is busy (is1-fetch-retry.ts), before any other module runs.\n'
      'import { installFetchRetry } from "./is1-fetch-retry";\n\ninstallFetchRetry();\n',
      'the retrying fetch installed first (new)')
sub(f'{SA}/src/main.tsx', 'import ReactDOM from "react-dom/client";\n',
    '// iS1: first, so every request of the boot is retried while the server is busy.\nimport "./lib/is1-fetch-retry-install";\nimport ReactDOM from "react-dom/client";\n',
    'the retrying fetch, first import')
sub(f'{SA}/src/wasm/boot.ts', """function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    // currentScript.src (absolute) is what Emscripten captures as `_scriptName`
    // and uses to derive the script dir + the pthread worker URL.
    s.onload = () => resolve();
    s.onerror = () => reject(new Error(`failed to load script: ${src}`));
    document.body.appendChild(s);
  });
}""", """function loadScript(src: string): Promise<void> {
  // currentScript.src (absolute) is what Emscripten captures as `_scriptName`
  // and uses to derive the script dir + the pthread worker URL.
  // iS1: the same address tried again while the server is busy (is1-fetch-retry.ts).
  return loadEditorScript(src);
}""", 'the glue scripts tried again while the server is busy')
if need(f'{SA}/src/wasm/boot.ts'):
    write(f'{SA}/src/wasm/boot.ts', 'import { loadEditorScript } from "@/lib/is1-fetch-retry";\n' + read(f'{SA}/src/wasm/boot.ts'), 'glue loader import')
# KiCad's translations (web/languages.ts, CHANGES-IS1-ECAD.md 29): the catalog of the chosen language
# (or of the PDM page's) fetched beside the wasm and put where KiCad looks before it starts; Default
# is the page's language (LANG). The menu entries that did nothing or failed in the browser
# (web/menu-fixes.ts, 29-36), started after the host bridge.
write(f'{SA}/src/lib/is1-languages.ts', ours('languages.ts'), "KiCad's translations, fetched when chosen (new)")
write(f'{SA}/src/lib/is1-menu-fixes.ts', ours('menu-fixes.ts'), 'KiCad menu entries made to work in the browser (new)')
# The user's own settings, there again after every load (web/user-settings.ts, CHANGES-IS1-ECAD.md 97); used through patches/pcbjam/0039.
write(f'{SA}/src/lib/is1-user-settings.ts', ours('user-settings.ts'), "the user's own editor settings, kept by iS1 PDM (new)")
# A window's drawing area moves with the window (web/gl-follow.ts, CHANGES-IS1-ECAD.md 73).
write(f'{SA}/src/lib/is1-drc-boards.ts', ours('drc-boards.ts'), 'signal chains to another board are checked on the page, or said (new)')
write(f'{SA}/src/lib/is1-easyeda-source.ts', ours('easyeda-source.ts'), 'an EasyEDA schematic that KiCad cannot read is not taken for none (new)')
write(f'{SA}/src/lib/is1-gl-follow.ts', ours('gl-follow.ts'), "a moved window's drawing area moves with it (new)")
# Every drawing area is painted, not only the first one (web/gl-share.ts, 74); before KiCad makes its first.
write(f'{SA}/src/lib/is1-gl-share.ts', ours('gl-share.ts'), "what KiCad's drawing areas share by mistake, copied for each (new)")
# While a file's opening waits on KiCad's message, only the message is used (web/load-message.ts, 98).
write(f'{SA}/src/lib/is1-load-message.ts', ours('load-message.ts'), "KiCad's message on opening holds the editor (new)")
sub(f'{SA}/src/wasm/boot.ts', 'import { loadEditorScript } from "@/lib/is1-fetch-retry";\n',
    'import { loadEditorScript } from "@/lib/is1-fetch-retry";\nimport { is1LanguageEnv, is1LanguageFetch, is1LanguagePreRun, is1LanguageReady } from "@/lib/is1-languages";\n',
    'translations import')
sub(f'{SA}/src/wasm/boot.ts', '  const icons = iconArchiveGate(\n',
    '  // iS1: the catalog of the UI language, fetched beside the wasm (is1-languages.ts).\n  is1LanguageFetch();\n  const icons = iconArchiveGate(\n',
    'the UI language\'s catalog fetched beside the wasm')
sub(f'{SA}/src/wasm/boot.ts', '  if (TOOL_NEEDS_CONFIG_SEED[tool]) preRun.push(seedKicadConfig);\n',
    '  if (TOOL_NEEDS_CONFIG_SEED[tool]) preRun.push(seedKicadConfig);\n  // iS1: KiCad starts in the chosen language (its catalog in place, the choice in kicad_common.json).\n  preRun.push(() => is1LanguagePreRun(moduleFS(), KICAD_CONFIG_DIR));\n',
    'the chosen language in place before KiCad starts')
sub(f'{SA}/src/wasm/boot.ts', '    ENV: {\n      ...(traceMask ? { KICAD_TRACE: traceMask } : {}),\n',
    '    ENV: {\n      // iS1: KiCad\'s Default language is the PDM page\'s (is1-languages.ts).\n      ...is1LanguageEnv(),\n      ...(traceMask ? { KICAD_TRACE: traceMask } : {}),\n',
    'Default language: the page\'s')
sub(f'{SA}/src/wasm/boot.ts', '          await icons.beforeStart(() => onStatus("Loading toolbar icons…"));\n',
    '          await icons.beforeStart(() => onStatus("Loading toolbar icons…"));\n          await is1LanguageReady();\n',
    'the start waits (a few seconds at most) for the UI language\'s catalog')
# The "new" interface beside KiCad's own (web/new-look.ts, 116): its settings (written by user-settings.ts) before KiCad starts, its bars after.
write(f'{SA}/src/lib/is1-new-look.ts', ours('new-look.ts'), 'the new interface, on with ?look=new (new)')
write(f'{SA}/src/lib/is1-new-look-tools.ts', ours('new-look-tools.ts'), "the new interface's tools (new)")
write(f'{SA}/src/lib/is1-key-set.ts', ours('key-set.ts'), 'the second key set, on with ?keys=second (new)')
write(f'{SA}/src/lib/is1-new-look-more.ts', ours('new-look-more.ts'), "the new interface's menu of KiCad's side buttons (new)")
sub(f'{SA}/src/lib/fork-offer.ts', '  engineLocked = locked;\n}\n', '  engineLocked = locked;\n}\n/** iS1: for the tool bar of the new interface (is1-new-look.ts). */\nexport const isEngineLocked = (): boolean => engineLocked;\n', 'the new interface: whether this window is locked')
# The PCB Calculator's File › Close / Quit (CHANGES-IS1-ECAD.md 37): its tab closes itself. Going
# to the address that closes it (the server's is1-close.js) made a second history entry first, and a
# browser closes a tab opened with noopener only while it has one: the tab was left on the PDM's
# Data page instead.
sub(f'{SA}/src/components/wasm-tool/quit-hook.ts', '''    setTimeout(() => {
      opts.log(`[quit] editor closed - going to ${opts.exitUrl}`);
      win.location.assign(opts.exitUrl);
    }, 0);
''', '''    setTimeout(() => {
      // iS1: a tool in a tab of its own (the calculator, opened by the editor) closes that tab; the
      // exit address only when the browser keeps it open.
      if (/\\/-\\/calculator\\/?$/.test(win.location.pathname)) {
        opts.log("[quit] calculator closed - closing its tab");
        win.close();
        setTimeout(() => {
          if (!win.closed) win.location.assign(opts.exitUrl);
        }, 300);
        return;
      }
      opts.log(`[quit] editor closed - going to ${opts.exitUrl}`);
      win.location.assign(opts.exitUrl);
    }, 0);
''', "the calculator's Close closes its tab")
sub(f'{SA}/src/main.tsx', '\ninitHostBridge();\n', '\ninitHostBridge();\ninitLoadMessage();\ninitMenuFixes();\ninitGlShare();\ninitGlFollow();\ninitNewLook({ locked: isEngineLocked, modal: anyModalDialogOpen, calling: callRunning, usable: editorUsable, onSelection: subscribeLocalSelection, news: lookNews });\n', 'menu fixes and the drawing areas that move with their windows started')
sub(f'{SA}/src/main.tsx', 'import { initHostBridge } from "./lib/host-bridge";\n',
    'import { initHostBridge } from "./lib/host-bridge";\nimport { initLoadMessage } from "./lib/is1-load-message";\nimport { initMenuFixes } from "./lib/is1-menu-fixes";\nimport { initGlFollow } from "./lib/is1-gl-follow";\nimport { initGlShare } from "./lib/is1-gl-share";\nimport { initNewLook } from "./lib/is1-new-look";\nimport { isEngineLocked } from "./lib/fork-offer";\nimport { callRunning, editorUsable, lookNews } from "./lib/host-bridge";\nimport { anyModalDialogOpen } from "./overlay/editor-events";\nimport { subscribeLocalSelection } from "./wasm/collab/local-selection";\n', 'menu fixes and drawing areas import')
sub(f'{SA}/src/pages/ToolPage.tsx', """      <div className="container py-10 text-destructive">
        {(error as Error)?.message ?? "project not found"}
      </div>""", """      <div
        className="fixed inset-0 flex flex-col items-center justify-center gap-3 bg-[#1a1a2e] px-6 text-center text-white"
        data-testid="is1-load-failed"
        role="alert"
      >
        {/* iS1: the project didn't load (after the retries): say so, with Try again (a fresh load) */}
        <p className="text-base font-semibold">Couldn't load the project</p>
        <p className="max-w-lg font-mono text-sm text-white/70">
          {(error as Error)?.message === "project not found"
            ? "This project isn't there, or you can't open it."
            : `The server is busy or can't be reached (${(error as Error)?.message ?? "no answer"}). Your work on the server is safe.`}
        </p>
        <button
          type="button"
          className="rounded bg-white/15 px-4 py-1.5 text-sm hover:bg-white/25"
          onClick={() => window.location.reload()}
        >
          Try again
        </button>
      </div>""", '"Couldn\'t load the project" with Try again instead of a bare error line')
# Lazily loaded chunks (web/chunk-retry.ts, a Vite plugin: once more, then Reload); the page's own
# scripts and styles: web/public/boot-guard.js, inline in index.html (allowed by its hash in the
# server's CSP), below.
write(f'{SA}/is1-chunk-retry.ts', pdm_web('chunk-retry.ts'), 'lazily loaded chunks tried once more, then Reload (new)')
VCR = f'{SA}/vite.config.ts'
sub(VCR, 'plugins: [recoverAirlock(), remoteProviderCallback(), pluginRuntimeAssets(), serveWasm(), react(), brand()],',
    'plugins: [recoverAirlock(), remoteProviderCallback(), pluginRuntimeAssets(), serveWasm(), react(), brand(), chunkRetry()],', 'chunk retry plugin')
if need(VCR):
    vc = read(VCR)
    i = vc.find('\nimport ')
    if i < 0: errors.append(f'{VCR}: no import to put the chunk retry next to')
    else: write(VCR, vc[:i] + '\nimport { chunkRetry } from "./is1-chunk-retry";' + vc[i:], 'chunk retry import')
sub(f'{SA}/src/pages/ToolPage.tsx',
    '                uploadFileBytes(slug, relPath, bytes, signal, { editorSave: true })\n',
    '                settleAmbiguousSave(\n'
    '                  {\n'
    '                    // iS1: a save without a clear answer settled by what the server has (is1-save-retry.ts)\n'
    '                    base: baseFileRevision(slug, relPath),\n'
    '                    server: () =>\n'
    '                      fetchFileBytes(slug, relPath, undefined, { adoptAsBase: false }).then((b) => ({ bytes: b, revision: observedFileRevision(slug, relPath) })),\n'
    '                    adoptBase: (r) => rememberFileBaseRevision(slug, relPath, r),\n'
    '                    log: (m) => console.info(m),\n'
    '                    again: () => uploadFileBytes(slug, relPath, bytes, signal, { editorSave: true }),\n'
    '                  },\n'
    '                  relPath,\n'
    '                  bytes,\n'
    '                  (hostSaveStarted(relPath), uploadFileBytes(slug, relPath, bytes, signal, { editorSave: true })),\n'
    '                ).then(\n'
    '                  (outcome) => {\n'
    '                    // tells the PDM page: saved (at once), or "Not saved: …" with the document kept unsaved\n'
    '                    if (outcome.kind === "committed") hostSaved(relPath);\n'
    '                    else if (!signal?.aborted) hostSaveFailed(relPath, outcome);\n'
    '                    else hostSaveAborted(relPath);\n'
    '                    return outcome;\n'
    '                  },\n'
    '                  (error: unknown) => {\n'
    '                    hostSaveFailed(relPath, error);\n'
    '                    throw error;\n'
    '                  },\n'
    '                )\n', 'an editor save is reported to the PDM page: committed (at once, the document unsaved until then), or not saved (the document stays unsaved)')
sub(f'{SA}/src/pages/ToolPage.tsx', 'import { WasmTool } from "@/components/WasmTool";\n',
    'import { WasmTool } from "@/components/WasmTool";\nimport { hostSaveAborted, hostSaved, hostSaveFailed, hostSaveStarted, setHostFileLocator } from "@/lib/host-bridge";\nimport { memfsProjectDir } from "@/wasm/constants";\n', 'host bridge import')
# "Download my version" reads the file from KiCad's memory file system: where this project's files are.
sub(f'{SA}/src/pages/ToolPage.tsx', '  const targetPath = params.tool ? undefined : splat;\n',
    '  const targetPath = params.tool ? undefined : splat;\n  // iS1: where the host bridge finds a file for "Download my version"\n  setHostFileLocator((rel) => `${memfsProjectDir(slug)}/${rel}`);\n',
    'the host bridge finds the project\'s files in memory')
# "Report a problem" within the proxy's body limit (GET /api/v1/info limits.reportBytes): the
# screenshot re-encoded smaller, else left out (the user is told), lib/is1-report-fit.ts.
sub(f'{SA}/src/lib/api.ts',
    '    res = await problemReportClient.createProblemReport({ body });\n',
    '    fitted = await fitReport(body as unknown as Record<string, unknown>, await reportLimit());\n'
    '    res = await problemReportClient.createProblemReport({ body: fitted.body as unknown as ProblemReportBody });\n'
    '    // a proxy in front refused it: once more without logs and screenshot\n'
    '    if (proxyRefused(res.status, (res.body as { message?: unknown } | undefined)?.message)) {\n'
    '      fitted = withoutLogs(fitted);\n'
    '      res = await problemReportClient.createProblemReport({ body: fitted.body as unknown as ProblemReportBody });\n'
    '    }\n',
    'Report a problem: within the body limit (screenshot smaller, else left out; refused by a proxy: again without logs)')
sub(f'{SA}/src/lib/api.ts',
    '  let res: Awaited<ReturnType<typeof problemReportClient.createProblemReport>>;\n',
    '  let res: Awaited<ReturnType<typeof problemReportClient.createProblemReport>>;\n'
    '  let fitted: Fitted | null = null;\n',
    'Report a problem: the fitted body')
sub(f'{SA}/src/lib/api.ts',
    '  if (res.status === 201) return res.body;\n',
    '  if (res.status === 201) {\n'
    '    const said = fitted ? fitNotice(fitted) : null;\n'
    '    if (said) showNotice(said, "info", 20_000);\n'
    '    return res.body;\n'
    '  }\n',
    'Report a problem: the user is told when the screenshot was left out')
sub(f'{SA}/src/lib/api.ts',
    '// --- problem reports (problem-reports 0001; backend-only) ---\n',
    '// --- problem reports (problem-reports 0001; backend-only) ---\n\n'
    '/** iS1: the largest report body the proxy in front of the PDM lets through (GET /api/v1/info). */\n'
    'let reportLimitP: Promise<number> | null = null;\n'
    'function reportLimit(): Promise<number> {\n'
    '  return (reportLimitP ??= fetch("/api/v1/info", { credentials: "same-origin" })\n'
    '    .then((r) => (r.ok ? r.json() : {}))\n'
    '    .then((i: { limits?: { reportBytes?: unknown } }) => (typeof i.limits?.reportBytes === "number" && i.limits.reportBytes > 0 ? i.limits.reportBytes : 131_072))\n'
    '    .catch(() => {\n'
    '      reportLimitP = null;\n'
    '      return 131_072;\n'
    '    }));\n'
    '}\n',
    'Report a problem: the proxy\'s limit from the PDM')
sub(f'{SA}/src/lib/api.ts', 'import { client, problemReportClient } from "./contract-client";\n',
    'import { client, problemReportClient } from "./contract-client";\nimport { fitNotice, fitReport, proxyRefused, withoutLogs, type Fitted } from "./is1-report-fit";\nimport { showNotice } from "./host-bridge";\n',
    'report fitting and notice imports')
write(f'{SA}/src/lib/is1-report-fit.ts', ours('report-fit.ts'), '"Report a problem" within the proxy\'s body limit (new)')
write(f'{SA}/src/lib/is1-save-failure.ts', ours('save-failure.ts'), 'what a save the PDM did not take means for the user (new)')
# iS1 PDM's demo jail inside the editor (CHANGES-IS1-ECAD.md 48): with window.is1Policy.exports false
# the host bridge refuses "download" and the agent tools that return a file's content.
write(f'{SA}/src/lib/is1-demo-lock.ts', ours('demo-lock.ts'), 'the demo jail: no download, no file-content agent tools (new)')
# "settled" to the PDM page: the engine at rest after boot and after an agent's tool call
# (CHANGES-IS1-ECAD.md 52; the host bridge posts it).
write(f'{SA}/src/lib/is1-engine-settled.ts', ours('engine-settled.ts'), '"settled": the engine at rest after boot and after a tool call (new)')

# A save without a clear answer (429, 5xx, no answer: PCBJam's "unknown", which blocks the file for
# the session) is settled by asking the server what it has (is1-save-retry.ts): published, or not
# (then the next Ctrl+S / "Save again" works, against the same base), or blocked as before when
# someone else's version is there.
write(f'{SA}/src/lib/is1-save-retry.ts', ours('save-retry.ts'), 'a save without a clear answer settled by what the server has (new)')
write(f'{SA}/src/wasm/collab/is1-stored-comments.ts', ours('stored-comments.ts'), 'comments kept in iS1 PDM, each action until the server has it (new)')
write(f'{SA}/src/wasm/collab/is1-stored-comments-bind.ts', ours('stored-comments-bind.ts'), "those comments in the editor's page (new)")
write(f'{SA}/src/lib/is1-rules.ts', ours('rules-merge.ts'), 'two changes of the design rules put together, rule by rule (new)')
# The project's settings and rules reach the server too, not only the other windows (patches/pcbjam/0017 has the calls).
write(f'{SA}/src/lib/is1-settings-save.ts', ours('settings-save.ts'), "the project's settings and rules saved to the server, two changes put together (new)")
PS = f'{SA}/src/lib/project-source.ts'
sub(PS, '''  observedRevision?(slug: string, relPath: string): number | undefined;
  /** Record an observed revision''', '''  observedRevision?(slug: string, relPath: string): number | undefined;
  /** iS1: the revision the model is based on (the next PUT's precondition), undefined if none. */
  baseRevision?(slug: string, relPath: string): number | undefined;
  /** Record an observed revision''', 'the base revision readable (is1-save-retry.ts)')
sub(PS, '''    observedRevision(slug, relPath) {
      return observedRevisions.get(revisionKey(slug, relPath));
    },''', '''    observedRevision(slug, relPath) {
      return observedRevisions.get(revisionKey(slug, relPath));
    },
    baseRevision(slug, relPath) {
      return baseRevisions.get(revisionKey(slug, relPath));
    },''', 'base revision of the remote source')
sub(PS, '''    observedRevision: (slug, p) => primary.observedRevision?.(slug, p),
''', '''    observedRevision: (slug, p) => primary.observedRevision?.(slug, p),
    baseRevision: (slug, p) => primary.baseRevision?.(slug, p),
''', 'the composite source forwards the base revision')
sub(f'{SA}/src/lib/api.ts', '''/** Latest server revision seen for a path (project-sync 0002 echo check). */
''', '''/** iS1: the revision the model of a path is based on (is1-save-retry.ts). */
export function baseFileRevision(slug: string, relPath: string): number | undefined {
  return projectSource().baseRevision?.(slug, relPath);
}

/** Latest server revision seen for a path (project-sync 0002 echo check). */
''', 'baseFileRevision')
sub(f'{SA}/src/pages/ToolPage.tsx', '  observedFileRevision,\n', '  observedFileRevision,\n  baseFileRevision,\n', 'baseFileRevision import')
sub(f'{SA}/src/pages/ToolPage.tsx', 'import { WasmTool } from "@/components/WasmTool";\n',
    'import { WasmTool } from "@/components/WasmTool";\nimport { settleAmbiguousSave } from "@/lib/is1-save-retry";\n', 'save settling import')
# Workers loaded on first use (STEP/GLB/STL export, the simulator): their glue and wasm fetched
# first with the retrying fetch (into the HTTP cache the worker's importScripts and fetch read).
for svc, var in (('occ', 'occ'), ('ngspice', 'ngspice')):
    rel = f'{SA}/src/wasm/{svc}-service.ts'
    sub(rel, f'        log(`[{var}] booting {svc}_service from ${{base}}`);\n',
        f'        log(`[{var}] booting {svc}_service from ${{base}}`);\n'
        f'        // iS1: glue and wasm through the retrying fetch first (a busy server: 429/5xx), so the\n'
        f'        // worker finds them in the HTTP cache.\n'
        f'        await warmEditorFiles([glue, glue.replace(/\\.js$/, ".wasm")]);\n',
        f'{svc}_service files fetched with retries before its worker starts')
    if need(rel):
        write(rel, 'import { warmEditorFiles } from "@/lib/is1-fetch-retry";\n' + read(rel), 'warm import')

sub(f'{SA}/src/lib/config.ts', 'import.meta.env.VITE_DOCS_URL ?? "https://app.pcbjam.com/docs"',
    'import.meta.env.VITE_DOCS_URL ?? ""', 'no default link to app.pcbjam.com/docs')
sub(f'{SA}/src/lib/config.ts', 'import.meta.env.VITE_REPO_URL || "https://github.com/PCBJam/pcbjam"',
    'import.meta.env.VITE_REPO_URL || ""', 'no default link to the PCBJam GitHub repository')
sub(f'{SA}/src/lib/config.ts', 'import.meta.env.VITE_LANDING_URL || "https://pcbjam.com"',
    'import.meta.env.VITE_LANDING_URL || ""', 'no default link to pcbjam.com')

RC = f'{SA}/src/lib/diagnostics/report-copy.ts'
if need(RC):
    s = read(RC)
    a = s.find('export const SAVED_NEXT =')
    b = s.find('export const DESCRIPTION_LABEL', a)
    if a < 0 or b < 0 or 'discord.gg' not in s[a:b]:
        errors.append(f'{RC}: SAVED_NEXT / REPORT_CHANNELS not where expected')
    else:
        s = s[:a] + '''export const SAVED_NEXT =
  "Pass it on to your iS1 PDM administrator. The file names your project's files and can hold " +
  "a screenshot, so check it first.";
export const REPORT_CHANNELS: readonly { label: string; url: string }[] = [];

''' + s[b:]
        s = s.replace('"OK for the pcbjam team to open', '"OK for the support team to open').replace('`The pcbjam team can open', '`The support team can open')
        write(RC, s, 'problem reports: no GitHub issue, Discord or pcbjam.com e-mail; "the support team"')

sub(f'{SA}/src/recovery/MemoryExhaustedDialog.tsx',
    '"Close other pcbjam.com tabs, including the demos. If that isn\'t enough, open about:processes in a new tab, find the row \\"https://pcbjam.com (…, cross-origin isolated)\\" and end it with its × button. Then restart the editor."',
    '"Close other ECAD editor tabs of this site. If that isn\'t enough, open about:processes in a new tab, find the row of this site (…, cross-origin isolated) and end it with its × button. Then restart the editor."',
    'memory dialog: no pcbjam.com in the Firefox advice')

# ------------------------------------------------------------------ 3. served under /is1-ecad/
VC = f'{SA}/vite.config.ts'
sub(VC, "    'import.meta.env.VITE_PLUGIN_RUNTIME_BASE': JSON.stringify(runtime.base),",
    "    'import.meta.env.VITE_PLUGIN_RUNTIME_BASE': JSON.stringify(runtime.base.startsWith('/') ? (process.env.IS1_ECAD_BASE || '/').replace(/\\/+$/, '') + runtime.base : runtime.base),",
    'plugin runtime under the base path')
sub(VC, 'return {\n  define: {', "return {\n  // iS1 ECAD Editor: served by iS1 PDM Web under IS1_ECAD_BASE (/is1-ecad/).\n  base: process.env.IS1_ECAD_BASE || '/',\n  define: {",
    'Vite base = IS1_ECAD_BASE')
# No router basename: the router sees the whole path, so "is1-ecad" (the base's segment) is the scope
# of every address (/is1-ecad/projects/<slug>/<file>, App.tsx's /:scope/projects/:name/*), as it is
# for currentScope() (the path's first segment) and the PDM's adapter (server/src/ecad.ts).
sub(f'{SA}/src/recovery/airlock.ts', 'export const AIRLOCK_PATH = "/recover";',
    'export const AIRLOCK_PATH = `${import.meta.env.BASE_URL}recover`;', 'airlock page under the base path')
# Within the PDM's page an engine that stopped isn't answered by leaving for the airlock (every abort was taken for "out of memory", and
# the edits went without a word): the page loads the editor again and says what is lost (host-bridge.ts hostStopped, EcadEditor.tsx).
sub(f'{SA}/src/recovery/oom-watch.ts', '  showExhaustedDialog: () => void;\n',
    '  showExhaustedDialog: () => void;\n  /** iS1: the page around the editor answers instead. True: it does. */\n  tellHost?: (reason: string, what?: string) => boolean;\n',
    'an engine that stopped is the PDM page\'s to answer (option)')
sub(f'{SA}/src/recovery/oom-watch.ts', '    if (recovering) return;\n    recovering = true;\n',
    '    if (recovering) return;\n    if (opts.tellHost?.(reason, what)) {\n      clearOwnSentinel(); // told, not a tab that was killed\n      return;\n    }\n    recovering = true;\n',
    'an engine that stopped is the PDM page\'s to answer')
sub(f'{SA}/src/components/WasmTool.tsx', '      showExhaustedDialog: () => setOomExhausted(true),\n',
    '      showExhaustedDialog: () => setOomExhausted(true),\n      tellHost: hostStopped,\n', 'the watch tells the PDM page')
sub(f'{SA}/src/components/WasmTool.tsx', 'import { MemoryExhaustedDialog } from "@/recovery/MemoryExhaustedDialog";\n',
    'import { MemoryExhaustedDialog } from "@/recovery/MemoryExhaustedDialog";\nimport { hostStopped } from "@/lib/host-bridge";\n', 'the watch tells the PDM page (import)')
sub(f'{SA}/src/wasm/boot.ts', '      log(`[err] ${m}`);\n', '      log(`[err] ${m}`);\n      hostEngineSaid(m);\n', 'the engine\'s "no more memory" is kept for its abort')
if need(f'{SA}/src/wasm/boot.ts'):
    write(f'{SA}/src/wasm/boot.ts', 'import { hostEngineSaid } from "@/lib/host-bridge";\n' + read(f'{SA}/src/wasm/boot.ts'), 'the engine\'s lines (import)')
sub(f'{SA}/src/components/SiteStatusGate.tsx', '"/favicon.svg"', '`${import.meta.env.BASE_URL}favicon.svg`',
    'favicon under the base path', count=2)
# The brand base may be a path on this site (VITE_BRAND_BASE=/is1-ecad/brand): no preconnect then.
BH = f'{SA}/src/lib/brand-html.ts'
sub(BH, '  const origin = new URL(base).origin;\n',
    '  const origin = /^https?:\\/\\//.test(base) ? new URL(base).origin : null;\n', 'brand base may be a same-site path')
sub(BH, '      .replace("<head>", `<head>\\n    <link rel="preconnect" href="${origin}" crossorigin />`)',
    '      .replace("<head>", origin ? `<head>\\n    <link rel="preconnect" href="${origin}" crossorigin />` : "<head>")',
    'no preconnect for a same-site brand')
sub(BH, '.replace(/content="https:\\/\\/demo\\.pcbjam\\.com\\/og\\/og-demo\\.png"/g', '.replace(/content="[^"]*\\/og\\/og-demo\\.png"/g',
    'no demo.pcbjam.com address in the brand step')
sub(BH, '.replace(/href="\\/(favicon\\.ico|favicon\\.svg|apple-touch-icon\\.png)"/g',
    '.replace(/href="(?:\\/[\\w.-]+)*\\/(favicon\\.ico|favicon\\.svg|apple-touch-icon\\.png)"/g',
    'brand icons replace the based favicon links too')

# ------------------------------------------------------------------ 4, 5. page, brand, legal, badge
IH = f'{SA}/index.html'
if need(IH):
    h = read(IH)
    h2 = re.sub(r'\n\s*<meta\s+(?:property="og:|name="twitter:)[^>]*>', '', h)
    h2 = re.sub(r'\n\s*<!-- Neutral values:.*?-->', '', h2, flags=re.S)
    h2 = h2.replace('<title>PCBJam</title>', f'<title>{NEW}</title>')
    guard = pdm_web('public/boot-guard.js').strip()
    # Inline in the HTML, which a proxy in front may check for phrases that look like leaked errors (and
    # refuse the page): inline without its block comments, and refuse the build if such a phrase is left.
    guard = re.sub(r'/\*.*?\*/', '', guard, flags=re.S)
    guard = '\n'.join(l for l in guard.split('\n') if l.strip())
    if '</script' in guard: errors.append('boot-guard.js must not contain </script')
    leak = re.search(r'(?i)[a-z]*error:|fatal error|warning: |traceback|java\.lang\.|ORA-[0-9]|sql syntax|stack trace', guard)
    if leak: errors.append(f'boot-guard.js inline text has {leak.group(0)!r}, which a proxy may refuse')
    if h2.count('<meta charset="UTF-8" />\n') != 1: errors.append(f'{IH}: no <meta charset> to put the boot guard after')
    h2 = h2.replace('<meta charset="UTF-8" />\n', '<meta charset="UTF-8" />\n    <script data-app="iS1 ECAD Editor">\n' + guard + '\n    </script>\n', 1)
    h2 = re.sub(r'(<meta\s+name="description"\s+content=")[^"]*(")', r'\1' + NEW + r': KiCad in the browser, part of iS1 PDM.\2', h2)
    if 'pcbjam.com' in h2 or 'PCBJam' in h2:
        errors.append(f'{IH}: still names PCBJam after the rewrite')
    write(IH, h2, 'title, description; social cards (og:, twitter:, demo.pcbjam.com image) removed; the boot guard (web/public/boot-guard.js) first')

for f in ('favicon.svg', 'favicon.ico', 'apple-touch-icon.png'):
    copy(os.path.join(HERE, 'brand', f), f'{SA}/public/{f}', 'iS1 ECAD Editor icon (replaces PCBJam\'s)')
copy(os.path.join(HERE, 'brand', 'og-demo.png'), f'{SA}/public/og/og-demo.png', 'iS1 ECAD Editor card (replaces PCBJam\'s)')
for f in ('favicon.svg', 'favicon.ico', 'apple-touch-icon.png', 'og-demo.png', 'app.css'):
    copy(os.path.join(HERE, 'brand', f), f'{SA}/public/brand/{f}', 'brand for VITE_BRAND_BASE')
copy(os.path.join(HERE, 'legal.html'), f'{SA}/public/legal.html', 'About/Legal page')

VB = f'{SA}/src/components/VersionBadge.tsx'
if need(VB):
    s = read(VB)
    a = s.find('export function VersionBadge()')
    if a < 0 or 'import { ExternalLink, Github } from "lucide-react";' not in s:
        errors.append(f'{VB}: not as expected')
    else:
        s = s[:a].replace('import { ExternalLink, Github } from "lucide-react";', 'import { FileText, Package } from "lucide-react";') \
                 .replace('import { APP_GIT_SHA, APP_TAG, LANDING_URL, REPO_URL } from "@/lib/config";', 'import { APP_TAG } from "@/lib/config";') + '''export function VersionBadge() {
  // iS1 ECAD Editor: the version, About/Legal and the source archive served next to the editor
  // (GPLv3 §6(d)); no links to PCBJam's site or repository.
  const dialogOpen = useKiCadDialogOpen();
  if (dialogOpen) return null;
  const base = import.meta.env.BASE_URL;
  const tag = shortBuildTag(APP_TAG ?? "dev");
  return (
    <div
      data-testid="version-badge"
      className="fixed bottom-3 right-3 z-20 flex items-center gap-2 rounded bg-black/70 px-2.5 py-1 font-mono text-[11px] text-white/80 shadow"
    >
      <Tip content="About iS1 ECAD Editor, licences and notices">
        <a href={`${base}legal.html`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:text-white">
          <FileText size={11} /> iS1 ECAD Editor {tag}
        </a>
      </Tip>
      <span className="text-white/30">·</span>
      <Tip content="Complete corresponding source (GPLv3)">
        <a href={`${base}source.tar.gz`} className="inline-flex items-center gap-1 hover:text-white">
          <Package size={11} /> source
        </a>
      </Tip>
    </div>
  );
}
'''
        if 'LANDING_URL' in s or 'REPO_URL' in s:
            errors.append(f'{VB}: still uses LANDING_URL/REPO_URL')
        write(VB, s, 'version badge: iS1 ECAD Editor, About/Legal, source.tar.gz')
# The badge is not shown over the editor (2026-12-17): the version, About/Legal and the source are
# in Help > About iS1 ECAD Editor (patches/kicad/0001: IS1_ECAD_LEGAL_URL, IS1_ECAD_SOURCE_URL).
APP = f'{SA}/src/App.tsx'
sub(APP, 'import { VersionBadge } from "@/components/VersionBadge";\n', '', 'no version badge (import)')
sub(APP, 'import { useChromeHidden } from "@/lib/chrome-visibility";\n', '', 'no version badge (chrome toggle import)')
sub(APP, '  const chromeHidden = useChromeHidden();\n', '', 'no version badge (chrome toggle)')
sub(APP, """      {/* Version + source link, bottom-right on every route (home + editor).
          Keys off the Figma-like hide-UI toggle (hidden is the mobile default). */}
      {!chromeHidden && <VersionBadge />}
""", """      {/* iS1: no version badge over the editor; the version, About/Legal and the source are in
          Help > About iS1 ECAD Editor. */}
""", 'no version badge over the editor (Help > About has the version, legal page and source)')

# ------------------------------------------------------------------ 1. the name
# "PCBJam" as a word, not part of an identifier, header, package, path or storage key.
NAME = re.compile(r'(?<![-/@.\w])PCBJam(?![-\w/])')
KEEP_LINE = re.compile(r'copyright|spdx|licen[cs]e|\(c\)|©', re.I)
COMMENT = re.compile(r'^\s*(//|\*|/\*|<!--|#)')
SKIP_DIR = {'node_modules', 'dist', '__tests__', 'e2e', 'tests', 'test', '.git', 'generated', 'fixtures'}
TEST_FILE = re.compile(r'\.(test|spec|stories)\.[cm]?[jt]sx?$')
EXTS = ('.ts', '.tsx', '.js', '.mjs', '.jsx', '.html')
def ui_files():
    """The files whose strings reach the browser: the standalone editor, the shared UI kit, the
    shared contract and plugin platform (their user-facing messages)."""
    roots = [f'{SA}/src', 'web/pcbjam-shared-ui', 'web/pcbjam-shared']
    out = [f'{SA}/{f}' for f in ('index.html', 'recover.html', 'remote-provider-callback.html')]
    for r in roots:
        if not os.path.isdir(P(r)):
            if r != f'{SA}/src': missing.append(r + '/ (submodule absent)') if ALLOW_MISSING else errors.append(r + '/ is missing')
            continue
        for root, dirs, fs in os.walk(P(r)):
            dirs[:] = sorted(d for d in dirs if d not in SKIP_DIR)
            for f in sorted(fs):
                if f.endswith(EXTS) and not TEST_FILE.search(f):
                    out.append(os.path.relpath(os.path.join(root, f), TREE))
    out.append(f'{SA}/src/wasm/themes/pcbjam-dark.json')   # the theme's name in the theme picker
    return out
name_count = 0
for rel in ui_files():
    if not exists(rel): continue
    s = read(rel)
    if 'PCBJam' not in s: continue
    lines, n = s.split('\n'), 0
    in_block = False
    for i, line in enumerate(lines):
        stripped = line.strip()
        # block comments (/* ... */ and {/* ... */} in JSX) are left as they are
        if in_block:
            if '*/' in line: in_block = False
            continue
        if stripped.startswith(('/*', '{/*')) and '*/' not in stripped:
            in_block = True; continue
        if COMMENT.match(line) or KEEP_LINE.search(line): continue
        new_line, k = NAME.subn(NEW, line)
        if k:
            lines[i] = new_line; n += k
    if n:
        name_count += n
        write(rel, '\n'.join(lines), f'name: {n}x PCBJam -> {NEW}')

# ------------------------------------------------------------------ 1b. "KiCad" as the program's name
# The web editor's own texts that name the program say "the editor" (KiCad's texts: the brand
# catalog, brand-strings/ and patches/kicad/0003). KiCad as the format, the base and its libraries stays.
for rel, old, new, count in [
    (f'{SA}/src/wasm/boot.ts', 'onStatus("Starting KiCad…");', 'onStatus("Starting the editor…");', 1),
    (f'{SA}/src/components/wasm-tool/SessionMenu.tsx', "KiCad's font lists", "the editor's font lists", 6),
    (f'{SA}/src/components/LibFontsPanel.tsx', "KiCad's Font lists", "the editor's Font lists", 2),
    (f'{SA}/src/plugins/browser-exports.ts', 'KiCad is writing them in your browser.', 'They are being written in your browser.', 1),
    (f'{SA}/src/preflight/capabilities.ts', "required for KiCad's threaded runtime.", "required for the editor's threaded runtime.", 1),
    (f'{SA}/src/components/wasm-tool/DownloadConsent.tsx', '"the KiCad build, downloaded now",', '"the editor (a KiCad build), downloaded now",', 1),
    (f'{SA}/src/libs/part-copy.ts', 'is read-only for you (it belongs to KiCad).', "is read-only for you (it is one of KiCad's libraries).", 1),
    (f'{SA}/src/wasm/sim-parts.ts', "KiCad's own model", "the editor's built-in model", 4),
    (f'{SA}/src/wasm/sim-parts.ts', "for this symbol. the editor's", "for this symbol. The editor's", 1),
    (f'{SA}/src/wasm/sim-parts.ts', 'label: "KiCad\'s model"', 'label: "built-in model"', 1),
    (f'{SA}/src/wasm/sim-parts.ts', 'label: `KiCad\'s model, as ${read.shown}`', 'label: `built-in model, as ${read.shown}`', 1),
    (f'{SA}/src/wasm/sim-parts.ts', 'Neither the library nor KiCad has a model', 'Neither the library nor the editor has a model', 1),
    (f'{SA}/src/wasm/sim-parts.ts', 'note: "Excluded from simulation in KiCad."', 'note: "Excluded from simulation (the symbol\'s setting)."', 1),
]:
    sub(rel, old, new, f'"{old[:40]}" names the program: "{new[:40]}"', count)

# ------------------------------------------------------------------ what would remain
ENDPOINTS = re.compile(r'pcbjam\.com|sentry\.io|@sentry/|plausible\.io|betterstack|discord\.gg|github\.com/PCBJam|googletagmanager|google-analytics', re.I)
remain = []
for rel in ui_files() + [f'{SA}/vite.config.ts', f'{SA}/src/lib/config.ts']:
    if not exists(rel): continue
    in_block = False
    for i, line in enumerate(read(rel).split('\n'), 1):
        st = line.strip()
        if in_block:
            if '*/' in line: in_block = False
            continue
        if st.startswith(('/*', '{/*')) and '*/' not in st: in_block = True; continue
        if COMMENT.match(line): continue
        if NAME.search(line) or ENDPOINTS.search(line) or re.search(r'PCBJam|\bpcbjam\b(?![-_./:])', line):
            remain.append(f'{rel}:{i}: {st[:160]}')

# ------------------------------------------------------------------ report, write
by_file = {}
for rel, what in changes: by_file.setdefault(rel, []).append(what)
print(f'iS1 ECAD rebrand of {TREE}{" (dry run: nothing written)" if DRY else ""}')
print(f'\n== changes ({len(by_file)} files, {name_count} renamed names)')
for rel in sorted(by_file):
    print(f'  {rel}: ' + '; '.join(by_file[rel]))
if missing:
    print(f'\n== not there (submodules absent, --allow-missing): {len(missing)}')
    for m in missing: print('  ' + m)
print(f'\n== would remain in code lines (identifiers, protocol names; review): {len(remain)}')
for r in remain: print('  ' + r)
if errors:
    print('\n== ERRORS'); [print('  ' + e) for e in errors]
    sys.exit(1)
if not DRY:
    for rel, text in files.items():
        os.makedirs(os.path.dirname(P(rel)), exist_ok=True)
        open(P(rel), 'w', encoding='utf-8').write(text)
    for src, dst in copies:
        os.makedirs(os.path.dirname(P(dst)), exist_ok=True)
        shutil.copyfile(src, P(dst))
