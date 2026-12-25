// iS1 ECAD Editor: which contents of a project file this window works on: those it opened, or those it saved last.
//
// The windows of one browser share a file's document (wasm/collab). That is right only between windows on the same contents: a colleague may
// have checked in a version between the opening of one and of the other, or a draft was thrown away. A revision's number doesn't tell
// (a draft of version 3 and version 4 can both be 4), so it is the SHA-256 of the bytes as they came from iS1 PDM, or as it took them.
// Not of the file in KiCad's memory: KiCad may write a project file again by itself, and a save counts once iS1 PDM has it.
//
// Copied to web/standalone/src/wasm/collab/is1-room-files.ts by scripts/is1-ecad/rebrand.py; used by is1-room-windows.ts.
import { parseCollabRoomId } from "@pcbjam/shared";

/** The files that have a shared document. */
const SHARED = /\.kicad_(pcb|sch|pro|dru|wks)$/;
/** The contents of a file the project doesn't have: windows that all find none agree. */
const NO_FILE = "none";

/** SHA-256 in hex; null: not known, and then nothing is shared. */
export type Contents = Promise<string | null>;
function sha256(bytes: Uint8Array): Contents {
  try {
    // `digest` has its own copy before it returns: the caller may use the bytes again at once.
    return crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>).then(
      (sum) => Array.from(new Uint8Array(sum), (b) => b.toString(16).padStart(2, "0")).join(""),
      () => null,
    );
  } catch {
    return Promise.resolve(null);
  }
}

let listed = new Set<string>();
let known = new Map<string, Contents>();
const watching = new Map<string, Set<(now: Contents) => void>>();

/** The page opens a project with these files (paths in it). */
export function openRoomFiles(paths: Iterable<string>): void {
  listed = new Set(paths);
  known = new Map();
}
/** A file came from iS1 PDM and goes into the editor's memory. */
export function roomFileOpened(path: string, bytes: Uint8Array): void {
  if (SHARED.test(path)) known.set(path, sha256(bytes));
}
/** iS1 PDM has taken these bytes as the file. */
export function roomFileSaved(path: string, bytes: Uint8Array): void {
  if (!SHARED.test(path)) return;
  const now = sha256(bytes);
  known.set(path, now);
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
  onSaved(tell: (now: Contents) => void): () => void;
  /** A window that shares the document saved these: they are this one's contents, too (not told to `onSaved`). */
  took?(now: string): void;
}
/** The file a room is of; null: the room is of no file (presence, comments). */
export function roomFile(room: string): RoomFile | null {
  const path = parseCollabRoomId(room)?.docPath;
  if (!path || path.startsWith("~")) return null;
  return {
    // In the project, but not opened here (or not to be had): not known.
    contents: () => known.get(path) ?? Promise.resolve(listed.has(path) ? null : NO_FILE),
    onSaved: (tell) => {
      const all = watching.get(path) ?? new Set();
      watching.set(path, all.add(tell));
      return () => void all.delete(tell);
    },
    took: (now) => void known.set(path, Promise.resolve(now)),
  };
}
