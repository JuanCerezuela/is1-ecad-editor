// iS1 ECAD Editor: a user's own settings are there again after every load (CHANGES-IS1-ECAD.md 97). Copied to
// web/standalone/src/lib/is1-user-settings.ts by scripts/is1-ecad/rebrand.py; used by wasm/boot.ts and WasmTool.tsx.
//
// KiCad keeps them in files of its settings folder, and that folder is only in this page's memory. Here the settings named in KEEP go to iS1 PDM
// (server/src/ecadUserSettings.ts, per user) when KiCad has written them, which it does with OK in Preferences, and are put into the files before
// KiCad starts. Nothing of it stays in the browser: whoever signs in next gets their own, and an editor that is still open then saves nothing for them (409).
//
// It never keeps the editor from starting:
// - no answer in time, or one that can't be read: KiCad's defaults, and nothing is saved in this window (it would write defaults over the user's);
// - a file that can't be put together is left out, with a line in the log;
// - two starts in a row that stopped before the editor's window was there: the next one goes without them, also saving nothing.
import { API_BASE_URL } from "@/lib/config";

type Values = Record<string, unknown>;
export type Files = Record<string, Values>;
type Obj = { [k: string]: unknown };
export interface Fs {
  analyzePath(p: string): { exists: boolean };
  readFile(p: string, o: { encoding: "utf8" }): unknown;
  writeFile(p: string, t: string): void;
  mkdirTree(p: string): void;
  readdir?(p: string): string[];
}

/** What is kept of a drawing editor: not its window's place, the last folders and files, what was searched or printed. "x.*": everything in x. */
const EDITOR = ["appearance.*", "aui.*", "window.grid.*", "window.cursor.*", "cross_probing.*", "editing.*", "system.units", "system.last_metric_units", "system.last_imperial_units"];
const PCB = [...EDITOR, "pcb_display.*"];
const KEEP: Record<string, string[]> = {
  "pcbnew.json": PCB,
  "fpedit.json": PCB,
  "eeschema.json": [...EDITOR, "drawing.*", "input.*", "selection.*", "autoplace_fields.*"],
  "symbol_editor.json": [...EDITOR, "defaults.*"],
  "kicad_common.json": [
    ...["icon_theme", "toolbar_icon_size", "show_scrollbars", "hicontrast_dimming_factor", "grid_striping", "use_icons_in_menus", "text_editor_zoom", "use_custom_cursors"].map((x) => `appearance.${x}`),
    "input.*", "spacemouse.*", "graphics.antialiasing_mode",
  ],
};
/** The user's own colour themes (Preferences › Colors): every colour in them. */
const THEME = /^colors\/(?!pcbjam-)[A-Za-z0-9][A-Za-z0-9 _-]{0,60}\.json$/;
const THEMES = 8;
/** The version KiCad wrote the file in: with it, KiCad converts older ones. */
const VERSION = "meta.version";
/** Not the page's own dark theme: that one follows the page. */
const never = (name: string, value: unknown) => name === "appearance.custom_toolbars" || (name === "appearance.color_theme" && typeof value === "string" && value.startsWith("pcbjam-"));

export function kept(file: string, name: string, value: unknown): boolean {
  if (name === VERSION) return typeof value === "number";
  if (never(name, value)) return false;
  if (THEME.test(file)) return ["string", "number", "boolean"].includes(typeof value);
  return Object.hasOwn(KEEP, file) && KEEP[file]!.some((k) => (k.endsWith(".*") ? name.startsWith(k.slice(0, -1)) : name === k));
}

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const BAD = new Set(["__proto__", "constructor", "prototype"]);

/** The settings of a file's text that are kept, by their dotted names; lists are one value. */
export function pick(file: string, text: string): Values {
  const out: Values = {};
  const walk = (o: Obj, at: string) => {
    for (const [k, v] of Object.entries(o)) {
      if (k.includes(".") || BAD.has(k)) continue; // couldn't be put back
      const name = at + k;
      if (isObj(v)) walk(v, `${name}.`);
      else if (v !== null && kept(file, name, v)) out[name] = v;
    }
  };
  const all: unknown = JSON.parse(text);
  if (!isObj(all)) throw new Error("no settings file");
  walk(all, "");
  return out;
}

/** `values` put into a file's text ("" for a new file); what isn't kept here (an older or newer list) is left out. */
export function put(file: string, text: string, values: Values): string {
  const all: unknown = text.trim() ? JSON.parse(text) : {};
  if (!isObj(all)) throw new Error("no settings file");
  for (const [name, value] of Object.entries(values)) {
    const way = name.split(".");
    if (!kept(file, name, value) || way.some((k) => !k || BAD.has(k))) continue;
    let o = all;
    for (const k of way.slice(0, -1)) o = isObj(o[k]) ? o[k] : ((o[k] = {}) as Obj);
    o[way.at(-1)!] = value;
  }
  return JSON.stringify(all, null, 2);
}

/** What is another value now; one that is gone is null. */
export function changes(before: Files, now: Files): Files {
  const out: Files = {};
  for (const [file, values] of Object.entries(now)) {
    const was = before[file] ?? {}, diff: Values = {};
    for (const [k, v] of Object.entries(values)) if (JSON.stringify(v) !== JSON.stringify(was[k])) diff[k] = v;
    for (const k of Object.keys(was)) if (!(k in values)) diff[k] = null;
    if (Object.keys(diff).some((k) => k !== VERSION)) out[file] = diff;
  }
  return out;
}

// ---- in the page

const URL_ = `${API_BASE_URL}/api/user-settings`;
const TRIES = "is1-ecad-settings-tries";
const EVERY_MS = 1500;
/** So often an engine that can (patches/next-engine/is1-write-user-settings.patch) is asked to write what was switched outside Preferences. */
const ASK_MS = 15_000;
/** After a save that failed. */
const REST_MS = 30_000;
/** A start that is left after this time didn't get anywhere; before, the user only went elsewhere. */
const STUCK_MS = 45_000;
const say = (m: string) => console.warn(`[user settings] ${m}`);

let asked: Promise<{ user: string; files: Files } | null> | null = null;
let got: { user: string; files: Files } | null = null;

const tries = {
  get: () => {
    try {
      return Number(sessionStorage.getItem(TRIES)) || 0;
    } catch {
      return 0;
    }
  },
  set: (n: number) => {
    try {
      if (n) sessionStorage.setItem(TRIES, String(n));
      else sessionStorage.removeItem(TRIES);
    } catch {
      /* not counted */
    }
  },
};

/** Asks for them, beside the engine's download. */
export function userSettingsFetch(): void {
  asked ??= (async () => {
    const r = await fetch(URL_, { credentials: "same-origin", cache: "no-store" });
    if (!r.ok) throw new Error(`the server answered ${r.status}`);
    const v = (await r.json()) as { user?: unknown; files?: unknown };
    if (v.user === null) return null; // a visitor of the demo
    if (typeof v.user !== "string" || !isObj(v.files)) throw new Error("the answer can't be read");
    return { user: v.user, files: v.files as Files };
  })().catch((e) => (say(`KiCad's defaults are used: ${String(e)}`), null));
}

/** Waits for them, a few seconds at most. */
export async function userSettingsReady(ms = 4000): Promise<void> {
  userSettingsFetch();
  let timer: ReturnType<typeof setTimeout> | undefined;
  got = await Promise.race([asked!, new Promise<null>((r) => (timer = setTimeout(() => (say("no answer in time: KiCad's defaults are used"), r(null)), ms)))]);
  clearTimeout(timer);
}

const textOf = (fs: Fs, p: string) => (fs.analyzePath(p).exists ? String(fs.readFile(p, { encoding: "utf8" })) : "");
function namesIn(fs: Fs, dir: string): string[] {
  const colors = `${dir}/colors`;
  return [...Object.keys(KEEP), ...(fs.analyzePath(colors).exists ? (fs.readdir?.(colors) ?? []).map((n) => `colors/${n}`).filter((f) => THEME.test(f)).slice(0, THEMES) : [])];
}

/** The editor's window is there. */
const frameUp = () => [...((window as unknown as { wxElementRegistry?: { elements: Map<string, { typeName: string; visible: boolean }> } }).wxElementRegistry?.elements.values() ?? [])].some((e) => e.visible && /Frame$/i.test(e.typeName));

/** preRun, after the page's own files: puts the settings in place, and watches from then on what KiCad writes. */
export function userSettingsPreRun(fs: Fs, dir: string, started: () => boolean = frameUp): void {
  const mine = got;
  if (!mine) return;
  const n = tries.get();
  if (n >= 2) {
    tries.set(0);
    say("left out this time: the editor didn't start twice with them");
    return;
  }
  tries.set(n + 1);
  const base: Files = {};
  for (const [file, values] of Object.entries(mine.files)) {
    if (!Object.hasOwn(KEEP, file) && !THEME.test(file)) continue;
    try {
      if (!isObj(values)) throw new Error("not a list of settings");
      const text = put(file, textOf(fs, `${dir}/${file}`), values);
      fs.mkdirTree(file.startsWith("colors/") ? `${dir}/colors` : dir);
      fs.writeFile(`${dir}/${file}`, text);
      base[file] = pick(file, text);
    } catch (e) {
      say(`${file} is dropped: ${String(e)}`);
    }
  }
  watch(fs, dir, mine.user, base, started, n);
}

/** Sends what KiCad has written and the server doesn't have. */
function watch(fs: Fs, dir: string, user: string, base: Files, started: () => boolean, triesBefore: number): void {
  let had = base, up = false, sending = false, rest = 0, died = false;
  const since = Date.now();
  const texts = new Map<string, string>();
  /** null: nothing was written since. */
  const look = (): Files | null => {
    let any = false;
    const now: Files = {};
    for (const file of namesIn(fs, dir)) {
      const text = textOf(fs, `${dir}/${file}`);
      if (texts.get(file) === text) {
        if (had[file]) now[file] = had[file];
        continue;
      }
      if (!text) continue;
      try {
        now[file] = pick(file, text);
        texts.set(file, text);
        any = true;
      } catch {
        if (had[file]) now[file] = had[file]; // KiCad is writing it: the next look
      }
    }
    return any ? now : null;
  };
  look(); // what was put there, and the page's own files, are nobody's change
  let wrote = since;
  const ask = () => {
    try {
      (globalThis as { Module?: { is1WriteUserSettings?: () => boolean } }).Module?.is1WriteUserSettings?.();
    } catch {
      /* an engine that has stopped */
    }
  };
  const again = () => (texts.clear(), (rest = Date.now() + REST_MS));
  const send = async (last = false) => {
    if (!last && (sending || Date.now() < rest)) return;
    const now = look();
    const diff = now ? changes(had, now) : {};
    if (!now || !Object.keys(diff).length) return;
    sending = true;
    try {
      const r = await fetch(URL_, { method: "PUT", credentials: "same-origin", keepalive: last, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ user, files: diff }) });
      if (r.ok) had = { ...had, ...now };
      else if (r.status >= 500) again();
      else say(`not kept this time: the server answered ${r.status}`); // sent again with the next change
    } catch {
      again();
    } finally {
      sending = false;
    }
  };
  setInterval(() => {
    if (up) {
      if (Date.now() - wrote >= ASK_MS) (wrote = Date.now()), ask();
      return void send();
    }
    if (!(up = started())) return;
    tries.set(0);
    had = { ...had, ...look() }; // what KiCad wrote by itself while it started is nobody's choice
  }, EVERY_MS);
  const trap = (e: unknown) => {
    if (e instanceof WebAssembly.RuntimeError) died = true;
  };
  addEventListener("error", (e) => trap(e.error));
  addEventListener("unhandledrejection", (e) => trap(e.reason));
  addEventListener("pagehide", () => {
    if (up) void send(true);
    else if (!died && Date.now() - since < STUCK_MS) tries.set(triesBefore);
  });
}

/** A colour theme of the user's own choice: the page doesn't put KiCad's over it when it opens (WasmTool.tsx). */
export function ownColours(fs: Fs | undefined, dir: string, file: string): boolean {
  try {
    const theme = fs && pick(file, textOf(fs, `${dir}/${file}`) || "{}")["appearance.color_theme"];
    return typeof theme === "string" && theme !== "" && theme !== "_builtin_default";
  } catch {
    return false;
  }
}
