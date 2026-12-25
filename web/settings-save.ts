// iS1 ECAD Editor: a project's settings (.kicad_pro) and rules (.kicad_dru) go to iS1 PDM with every save that changed them.
//
// Until is1.37 they didn't: PCBJam keeps them in a room that its server stores, and in iS1 PDM that room is only in the browser's windows.
// Net classes, Board Setup, ERC and DRC settings, impedance profiles and rules were gone when the last window closed, with "Saved" shown.
// The room stays for what it is good at: another window sees a change at once.
//
// - What is sent is this window's change since it last agreed with the server, put into what the server has. KiCad writes the whole file from
//   its memory, and two editors have it open (the board's and the schematic's): sent as it is, one would take the other's change back.
// - The server compares revisions as for any file. A 409 is no dead end here: the newer file is read, the change put into it, and sent again.
//   Where both changed the same setting, the one saved last stands, and the user is told. Rules are text: where both changed the same lines,
//   nothing is written over, and the user is told what to do.
// - KiCad says "saved" of these files with every save of a board or a sheet: without a change nothing is sent. Opening sends nothing.
// - A change that came through the room is sent by this window, too, if the server doesn't have it: the window it was made in may have an
//   editor from before this, or be closed by now.
//
// Copied to web/standalone/src/lib/is1-settings-save.ts by scripts/is1-ecad/rebrand.py; used by ToolPage (the save), kicad-runner (what was
// opened), save-flow and WasmTool.
import { sidecarCodecFor, sidecarKind } from "@pcbjam/shared";
import * as Y from "yjs";
import { memfsFilePath } from "@/wasm/constants";
import type { SaveOutcome } from "@/wasm/save-flow";
import { baseFileRevision, fetchFileBytes, observedFileRevision, rememberFileBaseRevision, uploadFileBytes } from "./api";
import { hostSaveAborted, hostSaved, hostSaveFailed, hostSaveStarted, hostUpToDate, showNotice } from "./host-bridge";
import { statusIn } from "./is1-save-retry";

export const isSettingsFile = (path: string): boolean => sidecarKind(path) !== null;
/** `took`: the bytes iS1 PDM has now, for a file that isn't sent as KiCad wrote it; null: nothing was sent. */
export type SettingsOutcome = SaveOutcome & { took?: Uint8Array | null };

const decode = (b: Uint8Array) => new TextDecoder().decode(b);
const encode = (s: string) => new TextEncoder().encode(s);
const name = (path: string) => path.split("/").pop() ?? path;

// ------------------------------------------------------------------------- what is a change, and two of them in one file

/** The JSON of a settings file in KiCad's own form, whatever its spacing and order was. */
const settled = (path: string, text: string): string => {
  const doc = new Y.Doc(), codec = sidecarCodecFor(path)!;
  codec.seed(doc, text);
  return codec.render(doc) ?? "";
};
export function sameSettings(path: string, a: string, b: string): boolean {
  if (a === b) return true;
  if (sidecarKind(path) !== "json") return false;
  try {
    return settled(path, a) === settled(path, b);
  } catch {
    return false; // one of them is no JSON
  }
}

/** `both`: the same setting was changed in both, and `text` has this window's. null: lines changed in both, no text has both. */
export type Merged = { text: string; both: boolean } | null;

/** `mine`, a change of `base`, put into `theirs`, another change of it. */
export function mergeSettings(path: string, base: string, mine: string, theirs: string): Merged {
  if (sameSettings(path, theirs, base) || sameSettings(path, theirs, mine)) return { text: mine, both: false };
  if (sameSettings(path, mine, base)) return { text: theirs, both: false };
  return sidecarKind(path) === "json" ? mergeJson(path, base, mine, theirs) : mergeLines(base, mine, theirs);
}
function mergeJson(path: string, base: string, mine: string, theirs: string): Merged {
  const codec = sidecarCodecFor(path)!;
  const put = (change: string, into: string) => {
    const doc = new Y.Doc();
    codec.seed(doc, into);
    codec.patch(doc, change, base);
    return codec.render(doc) ?? "";
  };
  const text = put(mine, theirs);
  return { text, both: anyOrder(text) !== anyOrder(put(theirs, mine)) };
}
/** Net classes by name: that two windows each added one is no disagreement. */
const anyOrder = (json: string) =>
  JSON.stringify(JSON.parse(json), (_, v: unknown) =>
    Array.isArray(v) && v.every((x) => typeof (x as { name?: unknown } | null)?.name === "string") ? [...(v as { name: string }[])].sort((a, b) => (a.name < b.name ? -1 : 1)) : v,
  );
/** Two files made on their own: what they begin with alike is where both began (KiCad's "(version 1)"). */
function beginning(a: string, b: string): string {
  const A = a.split("\n"), B = b.split("\n");
  let n = 0;
  while (n < A.length && n < B.length && A[n] === B[n]) n++;
  return [...A.slice(0, n), ""].join("\n");
}
/** Each side has changed one run of lines (from the first to the last line that differs). */
function mergeLines(base: string, mine: string, theirs: string): Merged {
  const B = base.split("\n");
  const change = (text: string) => {
    const T = text.split("\n");
    let from = 0, end = 0;
    while (from < B.length && from < T.length && B[from] === T[from]) from++;
    while (end < B.length - from && end < T.length - from && B[B.length - 1 - end] === T[T.length - 1 - end]) end++;
    return { from, to: B.length - end, lines: T.slice(from, T.length - end) };
  };
  const m = change(mine), t = change(theirs);
  const put = (...changes: { from: number; to: number; lines: string[] }[]): Merged => {
    const out = [...B];
    for (const c of changes) out.splice(c.from, c.to - c.from, ...c.lines); // the later place first
    return { text: out.join("\n"), both: false };
  };
  if (m.from === t.from && m.to === t.to && m.from === m.to) {
    // Both put rules in at one place: both stay, once.
    const has = (all: string[], some: string[]) => `\n${all.join("\n")}\n`.includes(`\n${some.join("\n")}\n`);
    return put({ ...m, lines: has(m.lines, t.lines) ? m.lines : has(t.lines, m.lines) ? t.lines : [...t.lines, ...m.lines] });
  }
  if (m.to <= t.from) return put(t, m);
  if (t.to <= m.from) return put(m, t);
  return null;
}

// ------------------------------------------------------------------------- the save

interface Known {
  /** KiCad's file when this window last agreed with the server: what it opened, or what it wrote before the last save. */
  mine: string;
  /** The server's file then, and its revision. */
  server: string;
  revision: number;
  /** Another window's change has come through the room since. */
  heard: boolean;
}
/** By project and path. */
const known = new Map<string, Known>();
/** Saves of a file one after the other. */
const turns = new Map<string, Promise<unknown>>();
/** Not taken by the server, and to be sent with the next save of any file. */
const owed = new Set<string>();
const keyOf = (slug: string, path: string) => `${slug}\0${path}`;

/** The file as it came from iS1 PDM, and goes into the editor's memory. */
export function settingsOpened(slug: string, path: string, bytes: Uint8Array): void {
  if (!isSettingsFile(path)) return;
  const text = decode(bytes);
  known.set(keyOf(slug, path), { mine: text, server: text, revision: baseFileRevision(slug, path) ?? -1, heard: false });
  owed.delete(path);
}
type Memory = { FS?: { readFile(file: string, how: { encoding: "utf8" }): unknown } };
const inMemory = (slug: string, path: string): string | null => {
  try {
    const text = (globalThis as Memory).FS?.readFile(memfsFilePath(slug, path), { encoding: "utf8" });
    return typeof text === "string" ? text : null;
  } catch {
    return null;
  }
};
/** The file in the editor's memory goes the way of a file KiCad has just saved. */
function again(slug: string, path: string): void {
  (globalThis as { kicadCollab?: { onSave?(file: string): void } }).kicadCollab?.onSave?.(memfsFilePath(slug, path));
}
const HEARD_MS = 5000;
const looks = new Map<string, ReturnType<typeof setTimeout>>();
/**
 * The room brought another window's change into the editor. That window sends it; this one looks after a while whether the server has it.
 */
export function settingsHeard(slug: string, path: string): void {
  const key = keyOf(slug, path), k = known.get(key);
  if (k) k.heard = true;
  clearTimeout(looks.get(key));
  looks.set(key, setTimeout(() => again(slug, path), HEARD_MS));
}
/**
 * Another file is saved: the settings the server doesn't have yet come along. Those it didn't take, and those KiCad wrote without a word
 * (it reports the project file with the board and the root sheet, not with a sub-sheet).
 */
export function saveOwedSettings(slug: string): void {
  const paths = new Set(owed);
  for (const [key, k] of known) {
    const [of, path] = key.split("\0") as [string, string];
    if (of !== slug || paths.has(path)) continue;
    const text = inMemory(slug, path);
    if (text !== null && !sameSettings(path, text, k.mine)) paths.add(path);
  }
  for (const path of paths) again(slug, path);
}

/**
 * A sheet below the root opened on its own is a project of its own for KiCad, with a project file named after it that nobody has: what is set
 * there never reaches the project's file, and a second one beside it would be another project. → the project's own file.
 */
function projectOf(slug: string, path: string): string | null {
  if (sidecarKind(path) !== "json" || known.has(keyOf(slug, path))) return null;
  const start = `${slug}\0`;
  return [...known.keys()].filter((k) => k.startsWith(start) && sidecarKind(k) === "json").map((k) => k.slice(start.length))[0] ?? null;
}

/** How often a file that changes on the server all the time is tried in one save. */
const TRIES = 5;
const noAnswer = (path: string): SaveOutcome => ({ kind: "not-committed", message: `Save failed (no answer): ${path}` });

/** KiCad has written the file: this window's change goes to iS1 PDM. Tells the page around the editor, too. */
export function saveSettings(slug: string, path: string, bytes: Uint8Array, signal?: AbortSignal): Promise<SettingsOutcome> {
  const key = keyOf(slug, path);
  const text = decode(bytes);
  const project = projectOf(slug, path);
  if (project) return Promise.resolve({ kind: "not-committed", message: `Settings not saved: ${name(path)} isn't the project's file (${name(project)})` });
  let told = false;
  const start = () => {
    if (!told) hostSaveStarted(path);
    told = true;
  };
  // Said at once, as for a board: "saved" of the save it belongs to waits for it.
  const before = known.get(key);
  if (!before || (!before.heard && !sameSettings(path, text, before.mine))) start();
  const turn = (turns.get(key) ?? Promise.resolve()).then(() => save(slug, path, text, bytes, signal, start));
  turns.set(key, turn.catch(() => undefined));
  return turn.then(
    (outcome) => {
      if (outcome.kind === "committed") owed.delete(path);
      else if (outcome.kind === "not-committed" && !signal?.aborted) owed.add(path);
      if (outcome.kind === "committed" && !signal?.aborted) {
        // KiCad may have written it again meanwhile: with something else in it, that goes too; else the server has it.
        const now = inMemory(slug, path);
        if (now === null || known.get(key)?.heard || sameSettings(path, now, text)) hostUpToDate(path);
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

async function save(slug: string, path: string, text: string, bytes: Uint8Array, signal: AbortSignal | undefined, start: () => void): Promise<SettingsOutcome> {
  const key = keyOf(slug, path);
  /** The server's file now; `text` null: it has none. Throws when it doesn't answer. */
  const read = async (): Promise<{ text: string | null; revision: number }> => {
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
  let k = known.get(key);
  let server: { text: string | null; revision: number };
  try {
    if (k && k.revision >= 0 && !k.heard) server = { text: k.server, revision: k.revision };
    else server = await read();
  } catch {
    return noAnswer(path);
  }
  // A project file this window has never had: only one that isn't there can be written. (Rules are put together.)
  const strange = () => !k && server.text !== null && sidecarKind(path) === "json" && !sameSettings(path, server.text, text);
  if (strange()) return { kind: "conflict", message: `Save conflict: ${path} - it wasn't there when this window opened the project` };
  const heard = k?.heard ?? false;
  if (k && heard) k.heard = false; // what comes from here on is for the next save
  const agreed = (now: string, revision: number, took: Uint8Array | null): SettingsOutcome => {
    known.set(key, { mine: text, server: now, revision, heard: known.get(key)?.heard ?? false });
    return { kind: "committed", took };
  };
  const failed = (o: SaveOutcome): SaveOutcome => {
    if (k && heard) k.heard = true;
    return o;
  };
  if (k && server.text !== null && sameSettings(path, text, k.mine)) return agreed(server.text, server.revision, null);

  /** What was sent last, answered or not. */
  let sent: { text: string; bytes: Uint8Array } | null = null;
  for (let n = 0; n < TRIES; n++) {
    if (signal?.aborted) return failed({ kind: "not-committed", message: `Save cancelled: ${path}` });
    let merged: Merged = { text, both: false };
    if (server.text !== null) {
      try {
        merged = mergeSettings(path, k?.mine ?? beginning(text, server.text), text, server.text);
      } catch (e) {
        return failed({ kind: "not-committed", message: `Save failed: ${path} can't be read as settings (${e instanceof Error ? e.message : String(e)})` });
      }
      if (!merged) return failed({ kind: "conflict", message: `Save conflict: ${path} - the same rules were changed in another window or on another computer` });
      if (sameSettings(path, merged.text, server.text)) return agreed(server.text, server.revision, sent?.text === server.text ? sent.bytes : null);
    }
    const send = merged.text === text ? bytes : encode(merged.text);
    sent = { text: merged.text, bytes: send };
    start();
    rememberFileBaseRevision(slug, path, server.revision);
    const outcome = await uploadFileBytes(slug, path, send, signal, { editorSave: true });
    if (outcome.kind === "committed") {
      if (merged.both) showNotice(`The same setting was changed in another window or on another computer. ${name(path)} now has the value saved here.`, "info", 20_000);
      return agreed(merged.text, baseFileRevision(slug, path) ?? server.revision + 1, send);
    }
    if (outcome.kind === "not-committed" || signal?.aborted) return failed(outcome);
    // A newer one is there, or it isn't known whether this one came: the server's file tells.
    const sentOver = server.revision;
    try {
      server = await read();
    } catch {
      return failed(noAnswer(path));
    }
    if (outcome.kind === "unknown" && server.revision === sentOver) {
      const status = statusIn(outcome.message);
      return failed(status ? { kind: "not-committed", message: `Save failed (${status}): ${path}` } : noAnswer(path));
    }
    if (strange())
      return failed({ kind: "conflict", message: `Save conflict: ${path} - it was made in another window or on another computer, too` });
  }
  return failed(noAnswer(path));
}
