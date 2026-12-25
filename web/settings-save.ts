// iS1 ECAD Editor: a project's settings (.kicad_pro) and rules (.kicad_dru) go to iS1 PDM with every save that changed them.
//
// Until is1.37 they didn't: PCBJam keeps them in a room that its server stores, and in iS1 PDM that room is only in the browser's windows.
// Net classes, Board Setup, ERC and DRC settings, impedance profiles and rules were gone when the last window closed, with "Saved" shown.
// The room stays for what it is good at: another window sees a change at once.
//
// - What is sent is this window's change since it last agreed with the server, put into what the server has. KiCad writes the whole file from
//   its memory, and two editors have it open (the board's and the schematic's): sent as it is, one would take the other's change back.
// - The server compares revisions as for any file. A 409 is no dead end here: the newer file is read, the change put into it, and sent again.
//   Where both changed the same setting, the one saved last stands, and the user is told. A setting the project didn't have before stays as the
//   first one saved it: KiCad writes all its defaults with a new project's first save, and they are no choice of anybody's. Rules are
//   put together one by one, by name (rules-merge.ts): where both changed the same one, nothing is written over, and the user is told which.
// - KiCad says "saved" of these files with every save of a board or a sheet: without a change nothing is sent. Opening sends nothing.
// - A change that came through the room is sent by this window, too, if the server doesn't have it: the window it was made in may have an
//   editor from before this, or be closed by now. Until that is known this window counts as unsaved: "Save to PDM" waits for it.
// - What KiCad writes here is saved, also where it brings back a value from before another window's change (a dialog was open meanwhile, or the
//   user wants it): which of the two isn't known, so it is said. No change is ever left out without a word.
//
// Copied to web/standalone/src/lib/is1-settings-save.ts by scripts/is1-ecad/rebrand.py; used by ToolPage (the save), kicad-runner (what was
// opened), save-flow and WasmTool.
import { parseJsonLossless, sidecarKind, stringifyKicadJson, type JVal } from "@pcbjam/shared";
import { roomFileSaved } from "@/wasm/collab/is1-room-files";
import { memfsFilePath } from "@/wasm/constants";
import type { SaveOutcome } from "@/wasm/save-flow";
import { baseFileRevision, fetchFileBytes, observedFileRevision, rememberFileBaseRevision, uploadFileBytes } from "./api";
import { hostSaveAborted, hostSaved, hostSaveFailed, hostSaveStarted, hostSettings, hostUpToDate, onHostSave } from "./host-bridge";
import { mergeRules, plain, rulesOf } from "./is1-rules";
import { statusIn } from "./is1-save-retry";

export const isSettingsFile = (path: string): boolean => sidecarKind(path) !== null;
/** `took`: the bytes iS1 PDM has now, for a file that isn't sent as KiCad wrote it; null: nothing was sent. */
export type SettingsOutcome = SaveOutcome & { took?: Uint8Array | null };

const decode = (b: Uint8Array) => new TextDecoder().decode(b);
const encode = (s: string) => new TextEncoder().encode(s);

// ------------------------------------------------------------------------- what is a change, and two of them in one file

type Obj = { [key: string]: JVal };
type Val = JVal | undefined;
/** (A number is an object of its text there: `{"#n": "0.2"}`.) */
const isObj = (v: Val): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v) && typeof (v as Obj)["#n"] !== "string";
/** An empty file is a project without settings. */
const read = (text: string): JVal => (text.trim() ? parseJsonLossless(text) : {});
const print = (v: Val): string => (v === undefined ? "" : stringifyKicadJson(v));
const same = (a: Val, b: Val): boolean => a === b || (a !== undefined && b !== undefined && print(a) === print(b));

export function sameSettings(path: string, a: string, b: string): boolean {
  if (a === b) return true;
  if (sidecarKind(path) !== "json") return false;
  try {
    return same(read(a), read(b));
  } catch {
    return false; // one of them is no JSON
  }
}

/**
 * `both`: the same setting was changed in both, and `text` has this window's. `kept`: both gave a setting that wasn't there before, and
 * `text` has theirs. null: a rule changed in both (`mergeRules` tells which), no text has both.
 */
export type Merged = { text: string; both: boolean; kept: boolean } | null;

/** `mine`, a change of `base`, put into `theirs`, another change of it. `yields`: where they disagree, theirs stays. */
export function mergeSettings(path: string, base: string, mine: string, theirs: string, yields = false): Merged {
  const only = (text: string): Merged => ({ text, both: false, kept: false });
  if (sameSettings(path, theirs, base) || sameSettings(path, theirs, mine)) return only(mine);
  if (sameSettings(path, mine, base)) return only(theirs);
  if (sidecarKind(path) !== "json") {
    const both = mergeRules(base, mine, theirs);
    return both.clash.length ? null : only(both.text);
  }
  const said: Said = { both: false, kept: false, yields };
  const text = stringifyKicadJson(mergeValue(read(base), read(mine), read(theirs), said) ?? {});
  return { text, both: said.both, kept: said.kept };
}

/** A list of things each with a name (net classes) by that name; null: it is none. */
function byName(list: Val): Map<string, Obj> | null {
  if (list === undefined) return new Map();
  if (!Array.isArray(list)) return null;
  const out = new Map<string, Obj>();
  for (const x of list) {
    if (!isObj(x) || typeof x.name !== "string" || out.has(x.name)) return null;
    out.set(x.name, x);
  }
  return out;
}
/** A list whose entries are things or words, each once (net class patterns, exclusions), by their text. Not numbers or rows: their place counts. */
function bySelf(list: Val): Map<string, JVal> | null {
  if (list === undefined) return new Map();
  if (!Array.isArray(list)) return null;
  const out = new Map<string, JVal>();
  for (const x of list) {
    if ((!isObj(x) && typeof x !== "string") || out.has(print(x))) return null;
    out.set(print(x), x);
  }
  return out;
}
const NO_SHEET = "00000000-0000-0000-0000-000000000000";
/**
 * `gap` is what KiCad's board editor writes where it doesn't know better, and `full` the same filled in by the schematic's: the revision in the title
 * block (only KiCad itself writes it there), and the ids of a project's top sheets where the project file has no list of them yet. `gap` is nobody's
 * choice: it gives way, and nothing is said. Anything else that differs in the list of sheets is a change.
 */
function filledIn(at: string, gap: Val, full: Val): boolean {
  if (at === "board.ipc2581.sch_revision") return gap === "" && typeof full === "string" && full !== "";
  if (at !== "schematic.top_level_sheets" || !Array.isArray(gap) || !Array.isArray(full) || gap.length !== full.length || same(gap, full)) return false;
  return gap.every((g, i) => {
    const f = full[i]!;
    return same(g, f) || (isObj(g) && isObj(f) && g.uuid === NO_SHEET && f.uuid !== undefined && same({ ...g, uuid: f.uuid }, f));
  });
}
const under = (at: string, k: string) => (at ? `${at}.${k}` : k);
type Said = { both: boolean; kept: boolean; yields: boolean };
const words = (l: Val): l is JVal[] => Array.isArray(l) && l.every((x) => isObj(x) || typeof x === "string");
/** Each entry whole: half of one and half of the other (an impedance profile's width and gap) is what nobody chose. */
const inPlace = (base: JVal[], mine: JVal[], theirs: JVal[], said: Said): JVal[] => {
  const out = base.map((b, i) => {
    if (same(mine[i], b)) return theirs[i]!;
    if (same(theirs[i], b) || same(theirs[i], mine[i])) return mine[i]!;
    said.both = true;
    return (said.yields ? theirs : mine)[i]!;
  });
  // The same new entry at two places: once, unless one of them had something twice itself.
  return bySelf(base) && bySelf(mine) && bySelf(theirs) ? out.filter((x, i) => out.findIndex((y) => same(x, y)) === i) : out;
};
function mergeValue(base: Val, mine: Val, theirs: Val, said: Said, at = ""): Val {
  if (same(mine, base) || same(mine, theirs)) return theirs;
  if (same(theirs, base)) return mine;
  if (base === undefined && filledIn(at, mine, theirs)) return theirs;
  if (base === undefined && filledIn(at, theirs, mine)) return mine;
  if (isObj(mine) && isObj(theirs) && (base === undefined || base === null || isObj(base))) {
    const b = isObj(base) ? base : {}, out: Obj = {};
    for (const k of new Set([...Object.keys(theirs), ...Object.keys(mine)])) {
      const v = mergeValue(b[k], mine[k], theirs[k], said, under(at, k));
      if (v !== undefined) out[k] = v;
    }
    return out;
  }
  if (Array.isArray(mine) && Array.isArray(theirs)) {
    const list = base === null ? undefined : base;
    for (const by of [byName, bySelf] as ((l: Val) => Map<string, JVal> | null)[]) {
      // As many as before in both: each entry in its place (KiCad reads some of these lists by it).
      if (by === bySelf && words(list) && words(mine) && words(theirs) && list.length === mine.length && list.length === theirs.length) return inPlace(list, mine, theirs, said);
      const b = by(list), m = by(mine), t = by(theirs);
      if (!b || !m || !t) continue;
      // The same entry changed in both: one of the two, and what either added after them.
      if (by === bySelf && [...b.keys()].some((x) => !m.has(x) && !t.has(x))) {
        if (!words(list) || mine.length < list.length || theirs.length < list.length) continue;
        const out = inPlace(list, mine, theirs, said);
        for (const x of [...theirs.slice(list.length), ...mine.slice(list.length)]) if (!out.some((o) => same(o, x))) out.push(x);
        return out;
      }
      const out: JVal[] = [];
      for (const k of new Set([...t.keys(), ...m.keys()])) {
        const v = mergeValue(b.get(k), m.get(k), t.get(k), said, under(at, "[]"));
        if (v !== undefined) out.push(v);
      }
      return out;
    }
  }
  // Nobody had it before: the first one saved stays.
  if (base === undefined) return (said.kept = true), theirs;
  said.both = true;
  return said.yields ? theirs : mine;
}
/**
 * What `now` does to a setting that `to` had changed: "old": it has the value of `from` again. "other": `from` had none, and `now` has not that of
 * `to`: KiCad's default, or a value set here; which of the two can't be told (a project file that KiCad never wrote in full).
 */
function against(path: string, from: string, to: string, now: string): "old" | "other" | null {
  type What = "old" | "other" | null;
  const worst = (all: What[]): What => (all.includes("old") ? "old" : all.includes("other") ? "other" : null);
  const look = (f: Val, t: Val, n: Val, at = ""): What => {
    if (same(f, t) || same(n, t) || (f === undefined && filledIn(at, t, n))) return null;
    if ((f === undefined || isObj(f)) && isObj(t) && isObj(n)) return worst([...new Set([...Object.keys(f ?? {}), ...Object.keys(t)])].map((k) => look((f as Obj | undefined)?.[k], t[k], n[k], under(at, k))));
    const [a, b, c] = [byName(f), byName(t), byName(n)];
    if (a && b && c) return worst([...new Set([...a.keys(), ...b.keys()])].map((k) => look(a.get(k), b.get(k), c.get(k), under(at, "[]"))));
    return same(n, f) || (n === undefined && f === undefined) ? "old" : f === undefined ? "other" : null;
  };
  if (sidecarKind(path) !== "json") {
    const [f, t, n] = [rulesOf(from), rulesOf(to), rulesOf(now)];
    if (!f || !t || !n) return null;
    return worst([...new Set([...f.keys(), ...t.keys()])].map((k) => {
      const [a, b, c] = [plain(f.get(k)), plain(t.get(k)), plain(n.get(k))];
      return a !== b && c !== b && c === a ? "old" : null;
    }));
  }
  try {
    return look(read(from), read(to), read(now));
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------------- the save

/** Another window's change, which came through the room since KiCad wrote the file here. */
interface Heard {
  /** The file with it, as it went into the editor's memory. */
  text: string;
  /** What it is a change of: the file as this window had it, with what the server has already. */
  from: string;
  /** What was heard between `from` and `text`: another window can have sent one of these, which is no other change. */
  via: string[];
  /** The server has it. */
  there: boolean;
  /** The server had another value of the same setting when this window looked. Asked once more: the room is a little later than the server. */
  asked?: boolean;
}
interface Known {
  /** KiCad's file when this window last agreed with the server: what it opened, or what it wrote before the last save. */
  mine: string;
  /** The server's file then, and its revision. */
  server: string;
  revision: number;
  heard: Heard | null;
  /** Rules: the file as Board Setup read it, for another window's change came while it was open. It writes its whole text with OK. */
  dialog?: string;
}
/** What KiCad has the file as, and compares its next change with. */
const had = (k: Known): string => k.heard?.text ?? k.mine;
/** By project and path. */
const known = new Map<string, Known>();
/** Saves of a file one after the other. */
const turns = new Map<string, Promise<unknown>>();
/** Not taken by the server, and to be sent with the next save of any file. */
const owed = new Set<string>();
const keyOf = (slug: string, path: string) => `${slug}\0${path}`;
const partsOf = (key: string) => key.split("\0") as [slug: string, path: string];

/** The file as it came from iS1 PDM, and goes into the editor's memory. */
export function settingsOpened(slug: string, path: string, bytes: Uint8Array): void {
  if (!isSettingsFile(path)) return;
  const text = decode(bytes);
  known.set(keyOf(slug, path), { mine: text, server: text, revision: baseFileRevision(slug, path) ?? -1, heard: null });
  owed.delete(path);
}

/** Board Setup is open (the engine's own word). An object: a test has several windows. */
export const engine = { setupOpen: (): boolean => (globalThis as { Module?: { kicadCollabHeaderBlocked?(): boolean } }).Module?.kicadCollabHeaderBlocked?.() === true };
/** Forgotten a while after Board Setup is closed without OK: what is written later is no text of its. */
function dialogOver(key: string, closed = 0): void {
  setTimeout(() => {
    const k = known.get(key);
    if (k?.dialog === undefined) return;
    if (engine.setupOpen() || owed.has(partsOf(key)[1])) return dialogOver(key);
    if (closed < 3) return dialogOver(key, closed + 1);
    known.set(key, { ...k, dialog: undefined });
  }, 500);
}
/** What KiCad's text `now` of the rules is a change of, when it isn't what it had last: Board Setup's text from before. */
function staleBase(path: string, k: Known, now: string): string | null {
  if (k.dialog === undefined || sidecarKind(path) === "json") return null;
  const from = rulesOf(k.dialog), to = rulesOf(had(k)), is = rulesOf(now);
  if (!from || !to || !is) return null;
  // Its rules page was opened after the change came: the change is in its text.
  const there = [...new Set([...from.keys(), ...to.keys()])].some((r) => r && plain(from.get(r)) !== plain(to.get(r)) && to.has(r) && plain(is.get(r)) === plain(to.get(r)));
  return there ? null : k.dialog;
}

/** KiCad's last writes of a file, each with what it had before: a save can wait behind another one, and a change heard meanwhile isn't in it. */
const writes = new Map<string, { text: string; had: string; mine: string }[]>();
/** KiCad has just written the file (save-flow's `onSavedText`, before anything is sent). */
export function settingsWritten(slug: string, path: string, text: string): void {
  const key = keyOf(slug, path), k = known.get(key);
  if (k && isSettingsFile(path)) writes.set(key, [...(writes.get(key) ?? []), { text, had: had(k), mine: k.mine }].slice(-3));
}

type Memory = { kicadCollab?: { onSave?(file: string): void }; FS?: { readFile(file: string, how: { encoding: "utf8" }): unknown } };
const inMemory = (slug: string, path: string): string | null => {
  try {
    const text = (globalThis as Memory).FS?.readFile(memfsFilePath(slug, path), { encoding: "utf8" });
    return typeof text === "string" ? text : null;
  } catch {
    return null;
  }
};
/** The file in the editor's memory goes the way of a file KiCad has just saved. */
const again = (slug: string, path: string) => (globalThis as Memory).kicadCollab?.onSave?.(memfsFilePath(slug, path));

/** The window it was made in has sent it by then. */
const HEARD_MS = 2000;
/** Files this window has heard a change of, and hasn't looked yet whether the server has it: the page was told "saving". */
const looks = new Map<string, ReturnType<typeof setTimeout>>();
/**
 * The room brought another window's change into the editor. `there`: the server has all of it (rules, which go into the room after that). Not sent
 * again then: the rule heard of may have been taken out since, and would be back.
 */
export function settingsHeard(slug: string, path: string, text: string, there = false): void {
  const key = keyOf(slug, path), k = known.get(key);
  if (k) {
    if (!k.heard && sameSettings(path, text, k.mine)) return;
    if (sidecarKind(path) !== "json" && k.dialog === undefined && engine.setupOpen()) {
      k.dialog = had(k);
      dialogOver(key);
    }
    if (there && (!k.heard || k.heard.there)) return void known.set(key, { ...k, revision: -1, heard: { text, from: had(k), via: [], there } }); // (-1: asked for with the next save)
    const h = k.heard;
    k.heard = !h ? { text, from: k.mine, via: [], there: false } : h.there ? { text, from: h.text, via: [], there: false } : { text, from: h.from, via: [...h.via, h.text].slice(-20), there: false };
  }
  lookLater(key);
}
/** Until then this window counts as unsaved. */
function lookLater(key: string): void {
  if (looks.has(key)) clearTimeout(looks.get(key));
  else hostSaveStarted(partsOf(key)[1]);
  looks.set(key, setTimeout(() => look(key), HEARD_MS));
}
function look(key: string): void {
  const [slug, path] = partsOf(key), text = known.get(key)?.heard?.text ?? inMemory(slug, path);
  if (text !== null) void run(slug, path, text, encode(text), undefined, true).catch(() => undefined);
  else if (looks.delete(key)) hostSaveAborted(path);
}
// The page wants everything saved: not in two seconds.
onHostSave(() => {
  for (const [key, timer] of [...looks]) clearTimeout(timer), look(key);
});

/**
 * Another file is saved: the settings the server doesn't have yet come along. Those it didn't take, and those KiCad wrote without a word
 * (it reports the project file with the board and the root sheet, not with a sub-sheet).
 */
export function saveOwedSettings(slug: string): void {
  const paths = new Set(owed);
  for (const [key, k] of known) {
    const [of, path] = partsOf(key);
    if (of !== slug || paths.has(path)) continue;
    const text = inMemory(slug, path);
    if (text !== null && !sameSettings(path, text, k.heard?.text ?? k.mine)) paths.add(path);
  }
  for (const path of paths) again(slug, path);
}

/**
 * KiCad keeps the settings of an opened file in a project file of the same name. A sheet below the root opened on its own, or a board named
 * otherwise than the project, has none: what is set there never reaches the project's file, and a second one beside it would be another
 * project. → the project's own file.
 */
function projectOf(slug: string, path: string): string | null {
  if (sidecarKind(path) !== "json" || known.has(keyOf(slug, path))) return null;
  for (const key of known.keys()) {
    const [of, other] = partsOf(key);
    if (of === slug && sidecarKind(other) === "json") return other;
  }
  return null;
}
/** Said once for each such change. */
const lonely = new Map<string, string>();

const merge = mergeSettings;
/** How often a file that changes on the server all the time is tried in one save. */
const TRIES = 5;
const noAnswer = (path: string): SaveOutcome => ({ kind: "not-committed", message: `Save failed (no answer): ${path}` });

/** KiCad has written the file: this window's change goes to iS1 PDM. Tells the page around the editor, too. */
export function saveSettings(slug: string, path: string, bytes: Uint8Array, signal?: AbortSignal): Promise<SettingsOutcome> {
  const text = decode(bytes), project = projectOf(slug, path);
  if (project) {
    if (lonely.get(path) !== text) hostSettings("own-project", path, project);
    lonely.set(path, text);
    return Promise.resolve({ kind: "not-committed", message: `Settings not saved: ${path.split("/").pop()} isn't the project's file (${project.split("/").pop()})` });
  }
  return run(slug, path, text, bytes, signal, false);
}

/** `looking`: it isn't KiCad's file but the one from the room, for the server to have it. */
function run(slug: string, path: string, text: string, bytes: Uint8Array, signal: AbortSignal | undefined, looking: boolean): Promise<SettingsOutcome> {
  const key = keyOf(slug, path);
  let told = false;
  const start = () => {
    if (!told) hostSaveStarted(path);
    told = true;
  };
  // Said at once, as for a board: "saved" of the save it belongs to, and "Save to PDM", wait for it.
  const before = known.get(key), waits = looks.get(key);
  if (!before || waits !== undefined || !sameSettings(path, text, had(before))) start();
  if (waits !== undefined) {
    // What this window had heard is seen to now. (After `start`: the file is on its way all the time.)
    clearTimeout(waits);
    looks.delete(key);
    hostSaveAborted(path);
  }
  const seen = looking ? undefined : ([...(writes.get(key) ?? [])].reverse().find((w) => w.text === text) ?? (before && { had: had(before), mine: before.mine }));
  const turn = (turns.get(key) ?? Promise.resolve()).then(() => save(slug, path, text, bytes, signal, looking, start, seen));
  turns.set(key, turn.catch(() => undefined));
  return turn.then(
    (outcome) => {
      if (outcome.kind === "committed") owed.delete(path);
      else if (outcome.kind === "not-committed" && !signal?.aborted) owed.add(path);
      if (looking && outcome.kind === "committed" && outcome.took) roomFileSaved(path, outcome.took);
      if (outcome.kind === "committed" && !signal?.aborted) {
        // KiCad may have written it again meanwhile: with something else in it, that goes too; else the server has it.
        const now = inMemory(slug, path);
        if (now === null || sameSettings(path, now, known.get(key)?.heard?.text ?? text)) hostUpToDate(path);
        else again(slug, path);
      }
      if (outcome.kind !== "committed" && !signal?.aborted) hostSaveFailed(path, outcome);
      else if (told) (outcome.kind === "committed" ? hostSaved : hostSaveAborted)(path);
      return outcome;
    },
    (error: unknown) => {
      hostSaveFailed(path, error);
      throw error;
    },
  );
}

async function save(slug: string, path: string, text: string, bytes: Uint8Array, signal: AbortSignal | undefined, looking: boolean, start: () => void, seen?: { had: string; mine: string }): Promise<SettingsOutcome> {
  const key = keyOf(slug, path);
  /** The server's file now; `text` null: it has none. Throws when it doesn't answer. */
  const ask = async (): Promise<{ text: string | null; revision: number }> => {
    try {
      const now = await fetchFileBytes(slug, path, undefined, { adoptAsBase: false });
      const revision = observedFileRevision(slug, path);
      if (revision === undefined) throw new Error(`no revision: ${path}`);
      return { text: decode(now), revision };
    } catch (e) {
      if (statusIn((e as Error)?.message) === 404) return { text: null, revision: 0 };
      throw e;
    }
  };
  const k = known.get(key), heard = k?.heard ?? null;
  // Nothing new in it: what KiCad had, or has taken over from the room.
  // As KiCad had it when it wrote: a change heard since, while the save before this one was on its way, isn't in its text, and not taken back by it.
  const old = !k ? null : looking || !seen ? had(k) : seen.mine === k.mine ? seen.had : k.mine, stale = k && !looking ? staleBase(path, k, text) : null;
  if (k && !looking && (!heard || heard.there) && sameSettings(path, text, old!)) {
    known.set(key, { ...k, mine: text, heard: heard && heard.text !== old ? heard : null });
    return { kind: "committed", took: null };
  }
  let server: { text: string | null; revision: number };
  try {
    server = k && k.revision >= 0 && (!heard || heard.there) ? { text: k.server, revision: k.revision } : await ask();
  } catch {
    return noAnswer(path);
  }
  // A project file this window has never had: only one that isn't there can be written. (Rules are put together.)
  const strange = () => !k && server.text !== null && sidecarKind(path) === "json" && !sameSettings(path, server.text, text);
  if (strange()) return { kind: "conflict", message: `Save conflict: ${path} - it wasn't there when this window opened the project` };

  /** The server has all of it. */
  const agreed = (now: string, revision: number, took: Uint8Array | null): SettingsOutcome => {
    const later = known.get(key)?.heard ?? null; // came while this was on its way
    const next: Heard | null = later !== heard ? later : heard && open ? { text, from: heard.from, via: [...heard.via, heard.text], there: false } : looking && heard ? { ...heard, there: true } : null;
    known.set(key, { mine: looking && k ? k.mine : text, server: now, revision, heard: next, ...(looking && k?.dialog !== undefined ? { dialog: k.dialog } : {}) });
    if (open && next && !next.there) lookLater(key);
    return { kind: "committed", took };
  };
  /** The change from the room and the server's file disagree, and a save here doesn't decide it: that is looked at again (`lookLater`). */
  let open = false;
  /** The rules changed in both. */
  let clash: string[] = [];
  /** Both changes in the server's file: the one from the room, then KiCad's. */
  const together = (): Merged => {
    clash = [];
    const mergeSettings = (...x: [path: string, base: string, mine: string, theirs: string, yields?: boolean]): Merged => {
      const both = merge(...x);
      if (!both) clash = mergeRules(x[1], x[2], x[3]).clash;
      return both;
    };
    if (server.text === null) return { text, both: false, kept: false };
    if (!k) return mergeSettings(path, "", text, server.text);
    let there = server.text;
    let brought: Merged = { text: there, both: false, kept: false };
    if (heard && !heard.there) {
      // One after the other: the server can have any of them. What it has from elsewhere stays, and shows in the end.
      const steps = [heard.from, ...heard.via, heard.text];
      for (let i = 1; i < steps.length; i++) there = mergeSettings(path, steps[i - 1]!, steps[i]!, there, true)?.text ?? there;
      brought = mergeSettings(path, heard.from, heard.text, there);
    }
    open = !brought || brought.both || brought.kept;
    if (looking) return brought;
    return mergeSettings(path, stale ?? old!, text, open ? there : brought!.text);
  };

  /** What was sent last, answered or not. */
  let sent: { text: string; bytes: Uint8Array } | null = null;
  for (let n = 0; n < TRIES; n++) {
    if (signal?.aborted) return { kind: "not-committed", message: `Save cancelled: ${path}` };
    let merged: Merged;
    try {
      merged = together();
    } catch (e) {
      return { kind: "not-committed", message: `Save failed: ${path} can't be read as settings (${e instanceof Error ? e.message : String(e)})` };
    }
    if (looking && open && heard && !heard.asked) {
      // Another window's next change can be on the server already, and in the room in a moment.
      heard.asked = true;
      lookLater(key);
      return { kind: "committed", took: null };
    }
    if (looking) open = false;
    if (!merged) hostSettings("same-rule", path, "", clash.filter(Boolean).join(", "));
    if (!merged) return { kind: "conflict", message: `Save conflict: ${path} - the same rules were changed in another window or on another computer` };
    const say = () => {
      if (merged.both) hostSettings("same-setting", path);
      if (merged.kept) hostSettings("first-kept", path);
      const was = heard && heard.text === old && !looking && !stale ? against(path, k!.mine, heard.text, text) : null;
      if (was === "old") hostSettings("put-back", path);
      else if (was === "other" && !merged.both) hostSettings("same-setting", path);
    };
    if (server.text !== null && sameSettings(path, merged.text, server.text)) {
      say();
      return agreed(server.text, server.revision, sent?.text === server.text ? sent.bytes : sidecarKind(path) === "json" ? null : encode(server.text));
    }
    const send = merged.text === text ? bytes : encode(merged.text);
    sent = { text: merged.text, bytes: send };
    start();
    rememberFileBaseRevision(slug, path, server.revision);
    const outcome = await uploadFileBytes(slug, path, send, signal, { editorSave: true });
    if (outcome.kind === "committed") {
      say();
      return agreed(merged.text, baseFileRevision(slug, path) ?? -1, send); // (-1: not known, the next save asks; never counted here)
    }
    if (outcome.kind === "not-committed" || signal?.aborted) return outcome;
    // A newer one is there, or it isn't known whether this one came: the server's file tells.
    const sentOver = server.revision;
    try {
      server = await ask();
    } catch {
      return noAnswer(path);
    }
    if (outcome.kind === "unknown" && server.revision === sentOver) {
      const status = statusIn(outcome.message);
      return status ? { kind: "not-committed", message: `Save failed (${status}): ${path}` } : noAnswer(path);
    }
    if (strange()) return { kind: "conflict", message: `Save conflict: ${path} - it was made in another window or on another computer, too` };
  }
  return noAnswer(path);
}
