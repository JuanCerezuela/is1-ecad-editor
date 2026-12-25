// iS1 ECAD Editor: a user's own settings are there again after every load (CHANGES-IS1-ECAD.md 97). Copied to
// web/standalone/src/lib/is1-user-settings.ts by scripts/is1-ecad/rebrand.py; used by wasm/boot.ts and WasmTool.tsx.
//
// KiCad keeps them in files of its settings folder, and that folder is only in this page's memory. Here the settings named in KEEP go to iS1 PDM
// (server/src/ecadUserSettings.ts, per user) when KiCad has written them, which it does with OK in Preferences and when it is asked (pcbjam/0056), and are put into the files before
// KiCad starts. Nothing of it stays in the browser: whoever signs in next gets their own, and an editor that is still open then saves nothing for them (409).
//
// It never keeps the editor from starting:
// - no answer in time, or one that can't be read: KiCad's defaults, and nothing is saved in this window (it would write defaults over the user's);
// - a file that can't be put together is left out, with a line in the log;
// - two starts in a row that stopped before the editor's window was there: the next one goes without them, also saving nothing.
import { API_BASE_URL } from "@/lib/config";
import { KEY_SET, keySetOn, keySetPreRun } from "./is1-key-set";
import { newLookHere, newLookPreRun } from "./is1-new-look";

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
/**
 * The user's own keys (Preferences › Hotkeys). KiCad has them in a text file, a line for each command: name, key, second key. With OK it writes all
 * of them; only those that aren't KiCad's own are kept, so that a newer KiCad's keys aren't hidden by its old ones.
 */
export const KEYS = "user.hotkeys.json";
const KEYS_FILE = "user.hotkeys";
/**
 * Those changed while the second key set is on (key-set.ts), kept apart: giving a key to one command there takes it from another, and with KiCad's own
 * set that would be two commands on one key. The user's keys of KiCad's set go along into the second one, and these over them; never the other way.
 */
export const SECOND = "second-keys.user.hotkeys.json";
const isKey = (v: unknown) => typeof v === "string" && /^[^\t\n\r]{0,40}\t[^\t\n\r]{0,40}$/.test(v);
export function readKeys(text: string): Values {
  const out: Values = {};
  for (const line of text.split(/\r?\n/)) {
    const [name = "", first = "", second = ""] = line.split("\t"), v = `${first}\t${second}`;
    if (/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,120}$/.test(name) && !BAD.has(name) && isKey(v)) out[name] = v;
  }
  return out;
}
/** `mine` over the keys in a file's text. */
export const writeKeys = (text: string, mine: Values): string =>
  Object.entries({ ...readKeys(text), ...Object.fromEntries(Object.entries(mine).filter(([, v]) => isKey(v))) }).map(([k, v]) => `${k}\t${String(v)}\n`).join("");
/**
 * Those that aren't what the command has without the user: `under` is what the page itself put there (a key set), `own` what KiCad has. A command
 * whose line is missing, or that neither knows, stays as it was (`had`): KiCad writes a line for each, so that is no choice.
 */
export function ownKeys(now: Values, under: Values, own: Values, had: Values = {}): Values {
  const base: Values = { ...own, ...under }, known = (k: string) => k in now && Object.hasOwn(base, k);
  return { ...Object.fromEntries(Object.entries(had).filter(([k]) => !known(k))), ...Object.fromEntries(Object.entries(now).filter(([k, v]) => known(k) && v !== base[k])) };
}

/** "Reset to Defaults" in Preferences with the second set on: every key of the set is KiCad's own again. Not the user's choice of each: the set is back with the next load. */
export const isReset = (now: Values, own: Values): boolean => Object.keys(KEY_SET).every((k) => now[k] !== undefined && now[k] === own[k]);
const withoutSet = (keys: Values): Values => Object.fromEntries(Object.entries(keys).filter(([k]) => !Object.hasOwn(KEY_SET, k)));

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
  if (file === KEYS || file === SECOND) return isKey(value);
  if (THEME.test(file)) return ["string", "number", "boolean"].includes(typeof value);
  return Object.hasOwn(KEEP, file) && KEEP[file]!.some((k) => (k.endsWith(".*") ? name.startsWith(k.slice(0, -1)) : name === k));
}

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const BAD = new Set(["__proto__", "constructor", "prototype"]);

/**
 * Where the panels are, which are shown and how wide: the new interface (new-look.ts) has a layout of its own, and neither changes the other's. Its
 * are kept beside the classic ones, under this name.
 */
const PANELS = "aui.", NEW = "new-interface.";
const twoLayouts = (file: string) => file === "pcbnew.json" || file === "eeschema.json";
/** A file's settings as they are kept: in the new interface the panels' apart. */
export function apart(file: string, values: Values, newLook: boolean): Files {
  if (!newLook || !twoLayouts(file)) return { [file]: values };
  const of = (panels: boolean) => Object.fromEntries(Object.entries(values).filter(([k]) => k.startsWith(PANELS) === panels));
  return { [file]: of(false), [NEW + file]: of(true) };
}
/** And back: what goes into a file of the interface that opens. */
export function together(files: Files, newLook: boolean): Files {
  const out: Files = {};
  for (const [file, values] of Object.entries(files)) {
    if (file.startsWith(NEW)) continue;
    out[file] = newLook && twoLayouts(file) && isObj(values) ? apart(file, values, true)[file]! : values;
  }
  if (newLook) for (const file of Object.keys(KEEP).filter(twoLayouts)) if (isObj(files[NEW + file])) out[file] = { ...out[file], ...files[NEW + file] };
  return out;
}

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
/** The engine's part in it; an older one hasn't got it. */
const engine = () => (globalThis as { Module?: { is1WriteUserSettings?: () => boolean; is1DefaultHotkeys?: () => string } }).Module;
/** Until KiCad has written them the first time it is looked this often: what the user changes before that can't be told from KiCad's own. */
const START_MS = 250;
/** Asked, it writes a moment later, or not at all when it has nothing new: so many looks are waited for it. Looks, not time: after a large board has opened the page can stand still for seconds. */
const LOOKS = 12;
/** KiCad's commands that change what is kept, and what they change; the last: it can be anything. (It runs updateUnits by itself, too.) */
const SWITCHES: [RegExp, RegExp][] = [
  [/grid/i, /^window\.grid\./],
  [/crosshair/i, /^window\.cursor\./],
  [/\.show(Properties|LayersManager)$/, /^aui\./],
  [/toggle|show|hide|units|preferences|display|contrast|linemode|flipboard/i, /./],
];
/** So often an engine that can (patches/pcbjam/0056) is asked to write what was switched outside Preferences. */
const ASK_MS = 15_000;
/** KiCad says so long that it can't write them now (a large file opens, a read-only window): what Preferences writes is kept all the same. */
const LONG_MS = 30_000;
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

const pathOf = (dir: string, file: string) => `${dir}/${file === KEYS ? KEYS_FILE : file}`;
const textOf = (fs: Fs, p: string) => (fs.analyzePath(p).exists ? String(fs.readFile(p, { encoding: "utf8" })) : "");
function namesIn(fs: Fs, dir: string): string[] {
  const colors = `${dir}/colors`;
  return [...Object.keys(KEEP), KEYS, ...(fs.analyzePath(colors).exists ? (fs.readdir?.(colors) ?? []).map((n) => `colors/${n}`).filter((f) => THEME.test(f)).slice(0, THEMES) : [])];
}

/** The editor's window is there. */
const frameUp = () => [...((window as unknown as { wxElementRegistry?: { elements: Map<string, { typeName: string; visible: boolean }> } }).wxElementRegistry?.elements.values() ?? [])].some((e) => e.visible && /Frame$/i.test(e.typeName));

/** preRun, after the page's own files: puts the settings in place, and watches from then on what KiCad writes. */
export function userSettingsPreRun(fs: Fs, dir: string, started: () => boolean = frameUp): void {
  // The new interface's layout first: what the user changed in it goes over it.
  const newLook = newLookHere();
  newLookPreRun(fs, dir);
  // The second key set, where the user chose it, without the keys the user gave to something else.
  const second = typeof location !== "undefined" && keySetOn(location.search), keysOf = (file: string): Values => Object.fromEntries(Object.entries(isObj(got?.files[file]) ? got!.files[file]! : {}).filter(([, v]) => isKey(v)));
  keySetPreRun(fs, dir, Object.fromEntries(Object.entries({ ...keysOf(KEYS), ...(second ? keysOf(SECOND) : {}) }).map(([k, v]) => [k, String(v).split("\t") as [string, string]])));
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
  const putKeys = (file: string) => {
    const mine = keysOf(file);
    base[file] = mine;
    if (!Object.keys(mine).length) return;
    fs.mkdirTree(dir);
    fs.writeFile(pathOf(dir, KEYS), writeKeys(textOf(fs, pathOf(dir, KEYS)), mine));
  };
  if (second) putKeys(KEYS); // KiCad's set isn't written to in this window: what the user changes here goes over it
  const under = readKeys(textOf(fs, pathOf(dir, KEYS)));
  putKeys(second ? SECOND : KEYS);
  for (const [file, values] of Object.entries(together(mine.files, newLook))) {
    if (!Object.hasOwn(KEEP, file) && !THEME.test(file)) continue;
    try {
      if (!isObj(values)) throw new Error("not a list of settings");
      const text = put(file, textOf(fs, `${dir}/${file}`), values);
      fs.mkdirTree(file.startsWith("colors/") ? `${dir}/colors` : dir);
      fs.writeFile(`${dir}/${file}`, text);
      Object.assign(base, apart(file, pick(file, text), newLook));
    } catch (e) {
      say(`${file} is dropped: ${String(e)}`);
    }
  }
  watch(fs, dir, mine.user, base, started, n, newLook, under, second);
}

/** Sends what KiCad has written and the server doesn't have. */
function watch(fs: Fs, dir: string, user: string, base: Files, started: () => boolean, triesBefore: number, newLook: boolean, under: Values, second: boolean): void {
  let had = base, up = false, sending = false, rest = 0, died = false;
  const since = Date.now();
  const texts = new Map<string, string>();
  /** Under which name what KiCad has in user.hotkeys is kept. */
  const KEYS_HERE = second ? SECOND : KEYS;
  let reset = false;
  const same = (file: string, now: Files) => {
    for (const f of file === KEYS ? [KEYS_HERE] : [file, NEW + file]) if (had[f]) now[f] = had[f];
  };
  /** null: nothing was written since. */
  const look = (): Files | null => {
    let any = false;
    const now: Files = {};
    for (const file of namesIn(fs, dir)) {
      const text = textOf(fs, pathOf(dir, file));
      if (texts.get(file) === text) {
        same(file, now);
        continue;
      }
      const own = file === KEYS ? defaults() : null, begins = !!own && !keysBegun;
      if (own) keysBegun = true;
      if (!text) continue;
      if (file === KEYS && !own) {
        same(file, now);
        continue;
      }
      try {
        if (own) {
          const keys = readKeys(text), mine = ownKeys(keys, under, own, had[KEYS_HERE]), back = second && isReset(keys, own);
          now[KEYS_HERE] = back ? withoutSet(mine) : mine;
          if (back && !reset) {
            had = { ...had, [KEYS_HERE]: { ...base[KEYS_HERE], ...had[KEYS_HERE] } }; // also what was kept and said the same as the set
            window.parent?.postMessage({ source: "is1-ecad", type: "notice", why: "keys-reset" }, window.location.origin);
          }
          reset = back;
        } else Object.assign(now, apart(file, pick(file, text), newLook));
        if (begins) had = { ...had, [KEYS_HERE]: now[KEYS_HERE]! }; // how it stands when KiCad's own are known first
        texts.set(file, text);
        any = true;
      } catch {
        same(file, now); // KiCad is writing it: the next look
      }
    }
    return any ? now : null;
  };
  let known: Values | null = null, keysBegun = false;
  /** KiCad's own keys, from an engine that can say them (patches/pcbjam/0056). Null: the user's can't be told from them, and none are kept. */
  const defaults = (): Values | null => {
    if (known || !up) return known;
    try {
      const v: unknown = JSON.parse(engine()?.is1DefaultHotkeys?.() ?? "null");
      if (isObj(v)) known = v;
    } catch {
      /* an engine that has stopped */
    }
    return known;
  };
  look(); // what was put there, and the page's own files, are nobody's change
  let wrote = since;
  /** → whether KiCad writes them now; null: this engine can't (then only OK in Preferences does). */
  const ask = (): boolean | null => {
    try {
      return engine()?.is1WriteUserSettings?.() ?? null;
    } catch {
      return null; // an engine that has stopped
    }
  };
  /** What KiCad writes the first time: how it stands after opening (a width rounded to the window, a panel it shows by itself) is nobody's choice. */
  let upAt = 0;
  let first: "to ask" | "asked" | "done" = "to ask";
  /** The user has switched something already, before that. */
  const acted: RegExp[] = [];
  /** KiCad's first values, but what the user switched as it was before. */
  const withoutActed = (l: Files): Files => Object.fromEntries(Object.entries(l).map(([file, values]) => {
    const was = had[file] ?? {}, mine = (k: string) => acted.some((x) => x.test(k));
    return [file, { ...Object.fromEntries(Object.entries(values).filter(([k]) => !mine(k))), ...Object.fromEntries(Object.entries(was).filter(([k]) => mine(k))) }];
  }));
  addEventListener("pcbjam:editor-event", (e) => {
    const d = (e as CustomEvent<{ type?: string; name?: string } | null>).detail;
    if (up && first !== "done" && d?.type === "action" && d.name !== "common.Control.updateUnits") {
      const x = SWITCHES.find(([name]) => name.test(d.name ?? ""));
      if (x) acted.push(x[1]);
    }
  });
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
  let n = 0, looks = 0;
  setInterval(() => {
    const now = n++ % (EVERY_MS / START_MS) === 0;
    if (first === "done" && !now) return;
    if (up && first !== "done") {
      if (typeof document !== "undefined" && document.hidden) return; // a tab nobody sees stands still: KiCad would write only later
      if (first === "asked") {
        const l = look();
        if (l || ++looks >= LOOKS) first = "done";
        if (l) had = { ...had, ...withoutActed(l) };
        if (l && acted.length) texts.clear(); // what the user switched goes to the server with the next look
      } else {
        const can = ask();
        if (can !== false) (first = can ? "asked" : "done"), (wrote = Date.now());
        else if (now && Date.now() - upAt >= LONG_MS) void send(); // a read-only window never writes them; OK in Preferences does
      }
      if (first !== "done") return;
    }
    if (up) {
      if (Date.now() - wrote >= ASK_MS) (wrote = Date.now()), ask();
      return void send();
    }
    if (!(up = started())) return;
    upAt = Date.now();
    tries.set(0);
    had = { ...had, ...look() }; // what KiCad wrote by itself while it started is nobody's choice
  }, START_MS);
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
