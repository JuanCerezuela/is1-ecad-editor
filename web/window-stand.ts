// iS1 ECAD Editor: which windows of this browser are at a board. Copied to web/standalone/src/wasm/collab/is1-window-stand.ts by
// scripts/is1-ecad/rebrand.py. Used to know when the document two windows shared isn't needed any more (late-release.ts).
//
// Each window holds a Web Lock of its own from before it says its first word about the board until it is gone. The browser gives the lock back when
// a window is closed, crashes or is killed, and only then: one that sleeps, or that KiCad holds for minutes, still has it. Silence says nothing.
// A window that can't have its lock, or an editor from before this, is known by its messages: they don't say `here`.
const PAGE = crypto.randomUUID();
const prefix = (room: string) => `is1-ecad-window:${room}:`;
const TRIES = 5;

interface Place { users: number; ok: boolean; there: Promise<void>; free: () => void }
const places = new Map<string, Place>();

/** This window is at the board: `there` once it holds its lock (or can't have one). Counted: gone with the last `leave`. */
export function stand(room: string): { there: Promise<void>; leave(): void } {
  let p = places.get(room);
  if (!p) {
    const gone = new AbortController();
    let left!: () => void;
    const until = new Promise<void>((r) => (left = r));
    const place: Place = { users: 0, ok: false, there: Promise.resolve(), free: () => (gone.abort(), left()) };
    const locks = globalThis.navigator?.locks;
    if (locks)
      place.there = new Promise<void>((there) => {
        void (async () => {
          for (let n = 1; !gone.signal.aborted && n <= TRIES; n++) {
            try {
              // A name of its own, new each time: the one before may not be free yet.
              await locks.request(`${prefix(room)}${PAGE}:${crypto.randomUUID()}`, { signal: gone.signal }, () => ((place.ok = true), there(), until));
              return;
            } catch {
              if (place.ok) return;
              await new Promise((r) => setTimeout(r, 80 * n)); // the browser refuses one at times (docs/is1-ecad.md)
            }
          }
        })().finally(() => ((place.ok = false), there()));
      });
    places.set(room, (p = place));
  }
  const mine = p;
  mine.users++;
  let over = false;
  return {
    there: mine.there,
    leave() {
      if (over) return;
      over = true;
      if (--mine.users) return;
      mine.free();
      if (places.get(room) === mine) places.delete(room);
    },
  };
}
/** Whether this window's messages may say that it holds its lock. */
export const isHere = (room: string): boolean => places.get(room)?.ok === true;

/** Whether another window is at the board, or on its way to it. Also true when that can't be told. */
export async function othersAt(room: string): Promise<boolean> {
  try {
    const all = await globalThis.navigator.locks.query();
    return [...(all.held ?? []), ...(all.pending ?? [])].some((l) => l.name?.startsWith(prefix(room)) && !l.name.startsWith(prefix(room) + PAGE));
  } catch {
    return true;
  }
}

/** What was heard of a board from other windows: how many messages, and whether one was from a window that has no lock. */
const words = new Map<string, { n: number; unknown: boolean }>();
export function heard(room: string, here: boolean): void {
  const w = words.get(room) ?? { n: 0, unknown: false };
  words.set(room, { n: w.n + 1, unknown: w.unknown || !here });
}
export const wordsOf = (room: string): { n: number; unknown: boolean } => words.get(room) ?? { n: 0, unknown: false };
