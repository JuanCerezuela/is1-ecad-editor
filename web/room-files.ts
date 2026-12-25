// iS1 ECAD Editor: which contents of a project file this window works on: those it opened, or those it saved last.
//
// The windows of one browser share a file's document (wasm/collab). That is right only between windows on the same contents: a colleague may
// have checked in a version between the opening of one and of the other, or a draft was thrown away. A revision's number doesn't tell
// (a draft of version 3 and version 4 can both be 4), so it is the SHA-256 of the bytes as they came from iS1 PDM, or as it took them.
// Not of the file in KiCad's memory: KiCad may write a project file again by itself, and a save counts once iS1 PDM has it.
//
// Copied to web/standalone/src/wasm/collab/is1-room-files.ts by scripts/is1-ecad/rebrand.py; used by is1-room-windows.ts.
import { parseCollabRoomId } from "@pcbjam/shared";
import { sha256Hex } from "@/lib/is1-sha256";
import { aboutFile } from "@/wasm/is1-about-file";

/** The files that have a shared document. */
const SHARED = /\.kicad_(pcb|sch|pro|dru|wks)$/;
/** The contents of a file the project doesn't have: windows that all find none agree. */
const NO_FILE = "none";

/** SHA-256 in hex; null: not known, and then nothing is shared. */
export type Contents = Promise<string | null>;
function sha256(bytes: Uint8Array): Contents {
  try {
    return sha256Hex(bytes).catch(() => null);
  } catch {
    return Promise.resolve(null);
  }
}

let listed = new Set<string>();
let known = new Map<string, Contents>();
/** `quiet`: another window saved it, and has told the others. */
type Tell = (now: Contents, quiet?: boolean) => void;
const watching = new Map<string, Set<Tell>>();
/** Files whose contents a save in another window doesn't change yet ({@link holdContents}). */
interface Hold { now: string | null; missed: boolean; onSave?: () => void }
const holds = new Map<string, Set<Hold>>();

/**
 * A board's window follows the project's sheets without ever changing one: it takes over what the schematic's window has, saved or not (Update PCB reads
 * it there; sibling-restage.ts). It listens to a sheet only while somebody shows it, so it missed a save made while another sheet was shown: from then on
 * the two had different contents, and nothing of that sheet reached the board any more. So each save of a sheet is told to the project's other windows,
 * from which contents to which, and a board that has the first has the second then. A window that edits a sheet itself never goes by that: its own
 * document is of what it opened.
 */
interface Step { path: string; from: string; to: string }
const SHEET = /\.kicad_sch$/;
let steps: Step[] = [];
let follows = false;
let saves: BroadcastChannel | null = null;
/** One after the other, or a quick second save could be told before the first. */
let told: Promise<unknown> = Promise.resolve();
const stepped = new Map<string, Set<() => void>>();
/** The page's own address: …/projects/<the KiCad project in iS1 PDM>/<the file it shows>. */
function hearSaves(at: string | undefined): void {
  saves?.close();
  saves = null;
  steps = [];
  const project = /\/projects\/([^/]+)\/.+/.exec(at ?? "");
  follows = !!project && /\.kicad_pcb$/i.test(at!);
  if (!project || typeof BroadcastChannel !== "function") return;
  saves = new BroadcastChannel(`is1-ecad-sheets-saved:${project[1]}`);
  if (follows)
    saves.onmessage = (e: MessageEvent<Partial<Step> | null>) => {
      const { path, from, to } = e.data ?? {};
      if (typeof path !== "string" || typeof from !== "string" || typeof to !== "string" || !SHEET.test(path)) return;
      steps.push({ path, from, to });
      for (const tell of stepped.get(path) ?? []) tell();
    };
}
/** `opened`, and every save told of since that began where the one before it ended. */
const followed = (path: string, opened: string | null) => steps.reduce((now, s) => (s.path === path && s.from === now ? s.to : now), opened);

/** The page opens a project with these files (paths in it). */
export function openRoomFiles(paths: Iterable<string>): void {
  listed = new Set(paths);
  known = new Map();
  holds.clear();
  hearSaves(globalThis.location?.pathname);
}
/** In the project, but not opened here (or not to be had): not known. */
const opened = (path: string): Contents => known.get(path) ?? Promise.resolve(listed.has(path) ? null : NO_FILE);
/** A file came from iS1 PDM and goes into the editor's memory. */
export function roomFileOpened(path: string, bytes: Uint8Array): void {
  if (!SHARED.test(path)) return;
  const found = aboutFile(bytes); // of these very bytes, while the engine loaded
  known.set(path, found ? Promise.resolve(found.sum) : sha256(bytes));
}
/** iS1 PDM has taken these bytes as the file. */
export function roomFileSaved(path: string, bytes: Uint8Array): void {
  if (!SHARED.test(path)) return;
  const now = sha256(bytes), was = opened(path);
  known.set(path, now);
  const channel = saves;
  if (channel && SHEET.test(path))
    told = told.then(async () => {
      const [from, to] = await Promise.all([was, now]);
      if (from && to && from !== to && channel === saves) channel.postMessage({ path, from, to } satisfies Step);
    });
  for (const tell of watching.get(path) ?? []) tell(now);
}

/** `took`: what iS1 PDM has now, where that isn't the file as KiCad wrote it (settings-save.ts); null: nothing was sent. */
type Saved = { kind: string; took?: Uint8Array | null };
/** The way a file goes to iS1 PDM, with a note of what it took. */
export function notingSaves<S extends ((path: string, bytes: Uint8Array, signal: AbortSignal) => Promise<Saved>) | undefined>(save: S): S {
  if (!save) return save;
  return (async (path: string, bytes: Uint8Array, signal: AbortSignal) => {
    const outcome = await save(path, bytes, signal);
    const took = outcome.took === undefined ? bytes : outcome.took;
    if (outcome.kind === "committed" && took) roomFileSaved(path, took);
    return outcome;
  }) as S;
}

export interface RoomFile {
  /** The contents this window works on now. */
  contents(): Contents;
  /** Told of each save iS1 PDM took from this window; returns the way to end it. */
  onSaved(tell: Tell): () => void;
  /** A window that shares the document saved these: they are this one's contents, too (not told to `onSaved`). `followed`:
   *  the document here has their changes. False: the contents are held, and stay what they were. */
  took?(now: string, followed?: boolean): unknown;
  /** A board that only follows this sheet: another window saved it, so `contents` may be others now. Returns the way to end it. */
  onStep?(tell: () => void): () => void;
}
/** The file a room is of; null: the room is of no file (presence, comments). */
export function roomFile(room: string): RoomFile | null {
  const path = parseCollabRoomId(room)?.docPath;
  if (!path || path.startsWith("~")) return null;
  return {
    contents: () => (follows && SHEET.test(path) ? opened(path).then((sum) => followed(path, sum)) : opened(path)),
    onSaved: (tell) => {
      const all = watching.get(path) ?? new Set();
      watching.set(path, all.add(tell));
      return () => void all.delete(tell);
    },
    took: (now, followed = true) => {
      const all = holds.get(path);
      if (!all?.size) return known.set(path, Promise.resolve(now)), true;
      for (const h of [...all]) {
        h.now = now;
        h.missed ||= !followed;
        h.onSave?.();
      }
      return false;
    },
    onStep: (tell) => {
      const all = stepped.get(path) ?? new Set();
      stepped.set(path, all.add(tell));
      return () => void all.delete(tell);
    },
  };
}

/** A window that listens to the others while its KiCad still opens the file, or shows it without a document (late-start.ts). */
export interface Held {
  /** Another window saved, and there was no document here to follow it: the file KiCad has here is an old one. */
  missed(): boolean;
  /** Told of each such save. */
  onSave(tell: () => void): void;
  /** `follows`: KiCad shows the document that followed the saves here, so the file is now the saved one. Else it stays the one that was opened. */
  end(follows: boolean): void;
}
/**
 * From now on a save heard from another window doesn't change this one's contents: KiCad has the file as it was opened, whatever the others say. Else
 * a board of the old version would pass for the saved one, be handed to the next window as that, and the saved changes would be gone.
 */
export function holdContents(room: string): Held | null {
  const path = parseCollabRoomId(room)?.docPath;
  if (!path || path.startsWith("~")) return null;
  const h: Hold = { now: null, missed: false }, all = holds.get(path) ?? new Set<Hold>();
  holds.set(path, all.add(h));
  return {
    missed: () => h.missed,
    onSave: (tell) => void (h.onSave = tell),
    end(follows) {
      if (holds.get(path) !== all || !all.delete(h)) return; // ended already, or another project is open
      if (!follows || h.now === null || h.missed) return;
      const now = Promise.resolve(h.now);
      known.set(path, now);
      for (const tell of watching.get(path) ?? []) tell(now, true);
    },
  };
}
