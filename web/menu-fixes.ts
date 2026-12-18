// iS1 ECAD Editor: KiCad menu entries that do nothing or fail in the browser, made to work in iS1
// PDM (CHANGES-IS1-ECAD.md 29-37). Copied to web/standalone/src/lib/is1-menu-fixes.ts by
// scripts/is1-ecad/rebrand.py; started from main.tsx after the host bridge.
//
// The wx port draws KiCad's menus as DOM popups (wxwidgets build/wasm/wx-dom.js: .wx-menu-popup,
// one row per item, a click sends the item to KiCad). A click listener in the capture phase sees
// the row first; entries are told by their text in the language KiCad shows (is1-languages.ts has
// KiCad's catalog of that language), never by position:
//   Preferences › Set Language › <language>  its catalog is fetched and put in place first
//   Help › Help, Help › Getting Started       KiCad's documentation of this version, in the UI's
//                                             language where docs.kicad.org has it, in a new tab
//                                             (KiCad would ask about missing local help files)
//   File › Open Recent                        the user's recent designs of this PDM project
//                                             (the page keeps them, pages/ecadRecent.ts), opened
//                                             through the page; Clear Recent Files clears them
//   File › Rescue (PCB)                       says why there is nothing to rescue
//   Tools › External Plugins › Open Plugin Directory / Refresh Plugins (PCB), Tools › Refresh
//   Plugins (schematic)                       say that plugins don't run in the browser
//   View › Symbol Library Browser             says so when no browser window opened (this wasm
//                                             has none: patches/kicad/0009 brings it back)
// and KiCad's in-memory project paths (/home/kicad/documents/kicad/10.0/projects/<slug>/…) in its
// windows read as the PDM's (the KiCad project's vault folder, from the page), e.g. File › Revert.
//
// Messages with the PDM page (same origin; see host-bridge.ts for the others):
//   to it    { source: "is1-ecad", type: "recent-designs-query" | "clear-recent" }
//            { source: "is1-ecad", type: "open-recent", path }
//   from it  { target: "is1-ecad", type: "recent-designs", designs: [{ path, label }], folder }

import { showNotice } from "./host-bridge";
import { beforeLanguageClick, currentLanguage, docsLanguage, LANGUAGES, translated, WANTED, type Lang } from "./is1-languages";

export const KICAD_DOCS_VERSION = "10.0";
const SOURCE = "is1-ecad";

// The entries, by KiCad's English msgid (and the English text shown where the iS1 brand catalog
// changed it, patches/kicad/0003).
export const MSG = {
  setLanguage: ["Set Language"],
  default: ["Default"],
  help: ["Help"],
  gettingStarted: ["Getting Started with KiCad", "Getting Started"],
  plugins: ["Open Plugin Directory", "Reveal Plugin Folder in Finder", "Refresh Plugins"],
  rescue: ["Rescue"],
  symbolBrowser: ["Symbol Library Browser"],
  openRecent: ["Open Recent"],
  clearRecent: ["Clear Recent Files"],
} as const;
for (const list of Object.values(MSG)) for (const m of list) WANTED.add(m);

export const PLUGINS_TEXT =
  "Plugins aren't available in the browser: iS1 ECAD Editor runs KiCad without Python and without KiCad's plugin API, so there is no plugin folder and nothing to refresh.";
export const RESCUE_TEXT =
  "Nothing to rescue: in iS1 PDM the editor keeps no rescue files. What you save (Ctrl+S) is kept in your draft on the server, and the editor opens it again after a crash. File › Revert goes back to the draft; Close › Discard goes back to the versions in the PDM.";
export const SYMBOL_BROWSER_TEXT =
  "This build of the editor has no Symbol Library Browser yet. To browse the libraries, use the symbol chooser (Place › Add Symbol in the schematic editor shows each symbol) or the Symbol Editor's library tree.";

/** A row's text as compared: no check mark, submenu arrow, mnemonic, accelerator, ellipsis or case. */
export function labelKey(text: string): string {
  return text
    .replace(/^[\s✓]+/, "")
    .replace(/\s*▸\s*$/, "")
    .replace(/\t.*$/s, "")
    .replace(/&(&?)/g, (_m, amp: string) => amp)
    .replace(/\s*\([A-Za-z]\)$/, "") // a CJK mnemonic: "ヘルプ(H)"
    .replace(/(\.\.\.|…)$/, "")
    .trim()
    .toLowerCase();
}

export type Tr = (msgid: string) => string | null;
export function isEntry(text: string, msgids: readonly string[], tr: Tr): boolean {
  const k = labelKey(text);
  if (!k) return false;
  return msgids.some((m) => labelKey(m) === k || (tr(m) !== null && labelKey(tr(m)!) === k));
}

export type RowAction =
  | { k: "language"; lang: Lang }
  | { k: "english" }
  | { k: "default" }
  | { k: "help" }
  | { k: "start" }
  | { k: "plugins" }
  | { k: "rescue" }
  | { k: "symbol-browser" }
  | { k: "clear-recent" };

/** What a click on a menu row is for us (null: KiCad's, untouched). `title`: the submenu's own
 *  row in its parent ("" for a menubar or context menu); `tool`: the page's editor. */
export function rowAction(text: string, title: string, tool: string, tr: Tr): RowAction | null {
  if (title && isEntry(title, MSG.setLanguage, tr)) {
    const k = labelKey(text);
    const lang = LANGUAGES.find((l) => labelKey(l.label) === k);
    if (lang) return { k: "language", lang };
    if (k === "english") return { k: "english" };
    if (isEntry(text, MSG.default, tr)) return { k: "default" };
    return null;
  }
  if (title && isEntry(title, MSG.openRecent, tr)) return isEntry(text, MSG.clearRecent, tr) ? { k: "clear-recent" } : null;
  if (isEntry(text, MSG.help, tr)) return { k: "help" };
  if (isEntry(text, MSG.gettingStarted, tr)) return { k: "start" };
  if (isEntry(text, MSG.plugins, tr)) return { k: "plugins" };
  if (!title && tool === "pcbnew" && isEntry(text, MSG.rescue, tr)) return { k: "rescue" };
  if (isEntry(text, MSG.symbolBrowser, tr)) return { k: "symbol-browser" };
  return null;
}

/** The editor of the page: /…/-/<tool>, or the file's (the PDM opens files). */
export function toolOfPage(pathname: string): string {
  const m = /\/-\/([a-z_]+)\/?$/.exec(pathname);
  if (m) return m[1]!;
  let p = pathname;
  try {
    p = decodeURIComponent(pathname);
  } catch {
    /* as it is */
  }
  if (/\.kicad_pcb$/i.test(p)) return "pcbnew";
  if (/\.(kicad_sch|sch)$/i.test(p)) return "eeschema";
  return "";
}

/** KiCad's documentation for this version (as KiCad's Help builds it, on docs.kicad.org). */
export function docsUrl(tool: string, which: "help" | "start", lang: string | null): string {
  const name =
    which === "start" ? "getting_started_in_kicad"
    : tool === "calculator" ? "pcb_calculator"
    : tool === "eeschema" || tool === "symbol_editor" ? "eeschema"
    : tool === "pl_editor" ? "pl_editor"
    : tool === "gerbview" ? "gerbview"
    : "pcbnew";
  return `https://docs.kicad.org/${KICAD_DOCS_VERSION}/${docsLanguage(lang ?? "en")}/${name}/${name}.html`;
}

/** KiCad's in-memory project folder in a text, as the PDM names it (the KiCad project's vault folder;
 *  without it, the path in the project). */
export const MEMFS_PROJECT_RE = /\/home\/kicad\/documents\/kicad\/\d+\.\d+\/projects\/[^/\s'"`]+\//g;
export function pdmPaths(text: string, folder: string | null): string {
  if (!text.includes("/home/kicad/documents/")) return text;
  return text.replace(MEMFS_PROJECT_RE, folder ? `${folder.replace(/\/+$/, "")}/` : "");
}

export interface RecentEntry {
  path: string;
  label: string;
}
/** The rows Open Recent shows for the PDM's list. */
export function recentRows(list: RecentEntry[]): { text: string; path: string | null }[] {
  if (!list.length) return [{ text: "   (no recent designs)", path: null }];
  return list.slice(0, 9).map((e, i) => ({ text: `   ${i + 1} ${e.label}`, path: e.path }));
}

// ---------------------------------------------------------------- in the page

let started = false;
let bypass = false;
let recent: RecentEntry[] = [];
let folder: string | null = null;

const embedded = () => typeof window !== "undefined" && window.parent && window.parent !== window;
function post(message: Record<string, unknown>): void {
  if (!embedded()) return;
  try {
    window.parent.postMessage({ source: SOURCE, ...message }, location.origin);
  } catch {
    /* the page went */
  }
}
const tr: Tr = (m) => translated(m);

function stop(ev: Event): void {
  ev.preventDefault();
  ev.stopImmediatePropagation();
}
/** Closes KiCad's open menus (wx-dom closes them on Escape, which KiCad doesn't get then). */
function closeMenus(): void {
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
}

/** The text of a submenu's row in its parent popup ("" for a menubar or context menu). */
function popupTitle(pop: HTMLElement): string {
  const m = /^(.*):sub:(\d+)$/.exec(pop.dataset.wxRegistryParent ?? "");
  if (!m) return "";
  const parent = Array.from(document.querySelectorAll<HTMLElement>(".wx-menu-popup")).find((p) => p.dataset.wxRegistryParent === m[1]);
  return (parent?.children[Number(m[2])] as HTMLElement | undefined)?.textContent ?? "";
}

/** A KiCad window (wx-dom's div.window.toplevel) whose title names one of these is up. */
function anyWindowTitled(msgids: readonly string[]): boolean {
  const names = msgids.flatMap((m) => [m, tr(m) ?? ""]).filter(Boolean).map((x) => x.toLowerCase());
  return Array.from(document.querySelectorAll<HTMLElement>("div.window.toplevel")).some((w) => {
    if (w.style.display === "none" || w.getBoundingClientRect().width <= 0) return false;
    const t = (w.querySelector(".window-titlebar-text")?.textContent ?? "").toLowerCase();
    return names.some((n) => t.includes(n));
  });
}

function onClick(ev: MouseEvent): void {
  if (bypass) return;
  const target = ev.target as Element | null;
  const row = target?.closest?.(".wx-menu-popup > div") as HTMLElement | null;
  if (!row) return;
  const pop = row.parentElement as HTMLElement;
  if (row.dataset.is1Recent !== undefined) {
    stop(ev);
    closeMenus();
    if (row.dataset.is1Recent) post({ type: "open-recent", path: row.dataset.is1Recent });
    return;
  }
  const title = popupTitle(pop);
  const tool = toolOfPage(location.pathname);
  const action = rowAction(row.textContent ?? "", title, tool, tr);
  if (!action) return;
  switch (action.k) {
    case "language":
    case "english":
    case "default": {
      const choice = action.k === "language" ? action.lang : action.k === "english" ? "en" : "default";
      const again = () => {
        if (!row.isConnected) {
          showNotice("The language is ready: choose it again in Preferences › Set Language.");
          return;
        }
        bypass = true;
        try {
          row.click();
        } finally {
          bypass = false;
        }
      };
      if (!beforeLanguageClick(choice, again, (m) => showNotice(m, "error"))) {
        stop(ev);
        row.style.opacity = "0.6";
      }
      return;
    }
    case "help":
    case "start":
      stop(ev);
      closeMenus();
      window.open(docsUrl(tool, action.k, currentLanguage()), "_blank", "noopener");
      return;
    case "plugins":
      stop(ev);
      closeMenus();
      showNotice(PLUGINS_TEXT);
      return;
    case "rescue":
      stop(ev);
      closeMenus();
      showNotice(RESCUE_TEXT);
      return;
    case "clear-recent":
      // Only the PDM's list: KiCad keeps its own (it holds the open file, and an empty one would grey
      // out Open Recent, where the PDM's designs are shown).
      if (!embedded()) return;
      stop(ev);
      closeMenus();
      recent = [];
      post({ type: "clear-recent" });
      return;
    case "symbol-browser":
      // KiCad's own: when a browser window opens, nothing else happens.
      window.setTimeout(() => {
        if (!anyWindowTitled(MSG.symbolBrowser)) showNotice(SYMBOL_BROWSER_TEXT);
      }, 3000);
      return;
  }
}

/** Open Recent in the PDM: KiCad's rows (its in-memory files) hidden, the PDM's designs instead. */
function fillOpenRecent(pop: HTMLElement): void {
  pop.querySelectorAll("[data-is1-recent]").forEach((n) => n.remove());
  const kids = Array.from(pop.children) as HTMLElement[];
  const clear = kids.find((r) => isEntry(r.textContent ?? "", MSG.clearRecent, tr));
  for (const r of kids) if (r !== clear && (r.textContent ?? "").trim()) r.style.display = "none";
  const style = clear?.style.cssText.replace(/color:[^;]*;?/, "") ?? "padding:2px 14px 2px 6px;cursor:default;";
  const first = pop.firstChild;
  for (const e of recentRows(recent)) {
    const row = document.createElement("div");
    row.style.cssText = style + (e.path ? "" : "color:#6e767c;");
    if (clear?.classList.contains("wx-menu-row")) {
      // the Desktop menus (wxwidgets/0006): rows sized by class, an icon column, then the label
      row.className = "wx-menu-row";
      row.setAttribute("role", "menuitem");
      const ico = document.createElement("span");
      ico.className = "wx-menu-ico";
      ico.setAttribute("aria-hidden", "true");
      const label = document.createElement("span");
      label.className = "wx-menu-label";
      label.textContent = e.text.trim();
      row.append(ico, label);
    } else row.textContent = e.text;
    row.dataset.is1Recent = e.path ?? "";
    if (e.path) {
      row.title = e.path;
      row.addEventListener("mouseenter", () => {
        row.style.background = "#2860c6";
        row.style.color = "#ffffff";
      });
      row.addEventListener("mouseleave", () => {
        row.style.background = "";
        row.style.color = "";
      });
    }
    pop.insertBefore(row, first);
  }
}
const openRecentPopups = () =>
  (Array.from(document.querySelectorAll<HTMLElement>(".wx-menu-popup")) as HTMLElement[]).filter((p) => {
    const t = popupTitle(p);
    return !!t && isEntry(t, MSG.openRecent, tr);
  });

/** KiCad's in-memory paths in a node's text as the PDM's (exported for the unit test). */
export function rewriteText(root: Node): void {
  if (root.nodeType === Node.TEXT_NODE) {
    // only a change is written: writing the same text is a mutation again (a loop that froze the
    // page on file choosers, whose folder paths the pattern doesn't rewrite)
    const v = root.nodeValue ?? "";
    const w = pdmPaths(v, folder);
    if (w !== v) root.nodeValue = w;
    return;
  }
  if (!(root instanceof Element) || root.closest("input, textarea, [contenteditable]")) return;
  if (!(root.textContent ?? "").includes("/home/kicad/documents/")) return;
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const v = n.nodeValue ?? "";
    const w = pdmPaths(v, folder);
    if (w !== v) n.nodeValue = w;
  }
}

function watch(): void {
  new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === "characterData") {
        rewriteText(r.target);
        continue;
      }
      for (const n of Array.from(r.addedNodes)) {
        if (n instanceof HTMLElement && n.classList.contains("wx-menu-popup")) {
          const title = popupTitle(n);
          if (!title) post({ type: "recent-designs-query" });
          else if (embedded() && isEntry(title, MSG.openRecent, tr)) fillOpenRecent(n);
          continue;
        }
        rewriteText(n);
      }
    }
  }).observe(document.body, { childList: true, subtree: true, characterData: true });
}

export function initMenuFixes(): void {
  if (started || typeof window === "undefined") return;
  started = true;
  window.addEventListener("click", onClick, true);
  window.addEventListener("message", (event: MessageEvent) => {
    if (event.origin !== location.origin || event.source !== window.parent) return;
    const d = event.data as { target?: unknown; type?: unknown; designs?: unknown; folder?: unknown } | null;
    if (!d || d.target !== SOURCE || d.type !== "recent-designs") return;
    recent = (Array.isArray(d.designs) ? d.designs : [])
      .filter((e): e is RecentEntry => !!e && typeof (e as RecentEntry).path === "string" && typeof (e as RecentEntry).label === "string")
      .map((e) => ({ path: e.path, label: e.label }));
    folder = typeof d.folder === "string" && d.folder ? d.folder : null;
    for (const p of openRecentPopups()) fillOpenRecent(p);
  });
  const go = () => {
    watch();
    post({ type: "recent-designs-query" });
  };
  if (document.body) go();
  else document.addEventListener("DOMContentLoaded", go, { once: true });
}
