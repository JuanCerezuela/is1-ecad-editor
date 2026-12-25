// iS1 ECAD Editor: the board's shared document (Yjs) made after the board is open, not before. Copied to
// web/standalone/src/wasm/collab/is1-late-document.ts by scripts/is1-ecad/rebrand.py. Only types are imported: what it needs of KiCad,
// Yjs and the browser is handed in (unit test: late-document.test.ts).
//
// KiCad draws, routes, undoes and saves without that document. The agent, a second window, comments and checks need it. For
// KiCad's Jetson demo board (84.8 MB) making it held the page for 26 s before the board could be touched.
//
//   - It is made from KiCad's state at that moment (its snapshot), never from the file: what was changed before is in it.
//   - The snapshot switches KiCad's reports of changes on. What it reports while the document is made waits in a queue and
//     is applied after it, in order: no change is lost, and none is written over by an older state.
//   - One window makes it. Which one: who holds the room's lock (Web Locks: given to exactly one, however the windows start,
//     and to the next when that window is gone). Every other window takes that window's state and never makes its own.
//   - It fails (no memory, a text KiCad's snapshot can't be read from): drawing and saving go on, and who asked is told why.

import type { ItemSteps } from "./is1-late-board";

/** A slice of work holds the page at most about this long. */
export const SLICE_MS = 12;
/** A board file of this many bytes gets its document only when something needs it (as ecadFrames.ts BIG_DESIGN_CHARS). */
export const LATE_BYTES = 10_000_000;

export type LateState = "none" | "building" | "ready" | "failed";

/** Runs `step` until it says it is done, giving the page a turn after each SLICE_MS. False: stopped meanwhile. */
export async function inSlices(step: () => boolean, d: { now(): number; turn(): Promise<void>; stopped(): boolean }): Promise<boolean> {
  for (;;) {
    const until = d.now() + SLICE_MS;
    do {
      if (step()) return true;
    } while (d.now() < until);
    await d.turn();
    if (d.stopped()) return false;
  }
}

/** A turn for the page that a window in the background gets, too (timers there come once a second, or once a minute). */
export function pageTurn(): Promise<void> {
  return new Promise((go) => {
    const c = new MessageChannel();
    c.port1.onmessage = () => {
      c.port1.close();
      go();
    };
    c.port2.postMessage(0);
  });
}

/** KiCad can't be read just now, or has loaded the board again meanwhile: from the start once more, a moment later. */
export class AgainError extends Error {}

export interface LateDeps<Handle> {
  /** KiCad can't be asked now: it opens a file, or applies a change. */
  busy(): boolean;
  /** KiCad has not opened the board, and shows an empty one: that is never made into a document. */
  notOpened?(): boolean;
  /** Another window's document is being taken over: until that is done, however it ends. */
  coming?(): Promise<void> | null;
  /** Where KiCad reports changes to. */
  listen(report: (json: string) => void): void;
  /** KiCad's whole board, as one text or in steps; from here on it reports every change. `whole`: in one text, whatever it costs. Throws AgainError. */
  snapshot(whole?: boolean): string | ItemSteps;
  /** The document from that, in slices, and bound to KiCad. `null`: stopped meanwhile. Throws AgainError. */
  build(snapshot: string | ItemSteps, stopped: () => boolean): Promise<{ handle: Handle; apply(json: string): void } | null>;
  /** Bound: presence, comments and what else hangs on the document. */
  attached(handle: Handle): void;
  /** The document isn't used after all: it was made, and what followed went wrong. */
  drop?(handle: Handle): void;
  changed?(state: LateState, why: string | null): void;
  /** KiCad reported a change and there is no document to say so. */
  touched?(): void;
  wait(ms: number): Promise<void>;
}

export interface LateDocument<Handle> {
  state(): LateState;
  why(): string | null;
  /** The document, made now if it isn't there. Rejects with why it can't be. `window`: another window asks; else it is needed here, and stays. */
  need(by?: "window"): Promise<Handle>;
  /** There is one, and nothing here has asked for it: only other windows. */
  onlyForOthers(): boolean;
  /** It is gone (dropped by the caller, at the same moment): as before there was one, and KiCad goes on reporting. */
  gone(): void;
  /**
   * KiCad reports its changes from here on, without a document. True: it does. Only then it writes Board Setup into the project's file with OK;
   * else at the next save of the board, and a change of the schematic's in that file would undo it unsaid.
   */
  hear(): boolean;
  /** Another window's document, taken over instead of an own one. */
  take(handle: Handle): void;
  /** There can't be one here, and why; `until`: asked after that, it is tried. */
  refuse(why: string, until?: Promise<void>): void;
  stop(): void;
}

const BUSY_MS = 100;
/** After so many tries KiCad's items are read in one piece, as an engine without the steps gives them: it comes to an end. */
const TRIES = 60;
const NOT_OPENED = "KiCad hasn't opened the board";

export function lateDocument<Handle>(d: LateDeps<Handle>): LateDocument<Handle> {
  let state: LateState = "none";
  let why: string | null = null;
  let stopped = false;
  let running: Promise<Handle> | null = null;
  let taken: { handle: Handle } | null = null;
  /** KiCad's snapshot was taken: it switches its reports on, for good. */
  let hears = false;
  /** Something in this window asked for the document: the Agent, a check. */
  let neededHere = false;
  const snapshot = (whole = false) => {
    const s = d.snapshot(whole);
    hears = true;
    return s;
  };
  const say = (s: LateState, w: string | null = null) => {
    state = s;
    why = w;
    d.changed?.(s, w);
  };
  const make = async (): Promise<Handle> => {
    // Another window's that is just coming goes first: it can hold what was never saved.
    for (let coming: Promise<void> | null = null; (d.busy() || (coming = d.coming?.() ?? null)) && !stopped; ) await (coming ?? d.wait(BUSY_MS));
    if (stopped) throw new Error("The editor was closed");
    if (d.notOpened?.()) {
      say("failed", NOT_OPENED);
      throw new Error(NOT_OPENED);
    }
    // Another window's was taken over while this waited: never a second one beside it.
    if (taken) return taken.handle;
    say("building");
    let waiting: string[] | null = [];
    let apply: ((json: string) => void) | null = null;
    let made: Awaited<ReturnType<typeof d.build>> = null;
    try {
      for (let n = 1; ; n++) {
        try {
          // First the ear, then the snapshot: it switches the reports on.
          d.listen((json) => {
            if (waiting) waiting.push(json), d.touched?.();
            else apply?.(json);
          });
          made = await d.build(snapshot(n > TRIES), () => stopped);
          break;
        } catch (e) {
          if (!(e instanceof AgainError) || stopped) throw e;
          do await d.wait(BUSY_MS);
          while (d.busy() && !stopped);
          if (d.notOpened?.()) throw new Error(NOT_OPENED);
          waiting = []; // of the board before
        }
      }
      if (!made || stopped) throw new Error("The editor was closed");
      // No turn for the page from here to the end: nothing can be reported in between.
      apply = made.apply;
      const queued = waiting;
      waiting = null;
      d.listen(apply);
      for (const json of queued) apply(json);
      d.attached(made.handle);
      say("ready");
      return made.handle;
    } catch (e) {
      waiting = null;
      d.listen(() => d.touched?.());
      // Half made: another window would go on being given it.
      if (made) d.drop?.(made.handle);
      if (!stopped) say("failed", e instanceof Error && e.message ? e.message : String(e));
      throw e;
    }
  };
  return {
    state: () => state,
    why: () => why,
    need(by) {
      if (by !== "window") neededHere = true;
      // After a failure the next one who asks tries again: memory may be free by then.
      running ??= make().catch((e: unknown) => {
        running = null;
        throw e;
      });
      return running;
    },
    onlyForOthers: () => state === "ready" && !neededHere,
    gone() {
      if (state !== "ready") return;
      running = null;
      taken = null;
      hears = true; // it reported to the document until now
      d.listen(() => d.touched?.());
      say("none");
    },
    hear() {
      if (hears || state === "ready") return true;
      if (state === "building") return false; // it has the ear
      if (stopped || d.busy()) return false;
      d.listen(() => d.touched?.());
      try {
        snapshot();
      } catch (e) {
        if (e instanceof AgainError) return false;
        throw e;
      }
      return true;
    },
    take(handle) {
      taken = { handle };
      running = Promise.resolve(handle);
      say("ready");
    },
    refuse(w, until) {
      running = Promise.reject(new Error(w));
      running.catch(() => undefined);
      say("failed", w);
      void until?.then(() => (running = null));
    },
    stop() {
      stopped = true;
    },
  };
}

// ------------------------------------------------------------------------- one window makes it

/**
 * What windows say at the room's door, before the board's document is there (room-windows.ts has the document itself, and
 * who may share it). An answer is for one window (`to`).
 */
export type RoomMessage =
  | { t: "query"; from: string; file: string; here?: boolean }
  /** It is being made / it is there: to be asked for as any file's / it can't be, or not for this window. */
  | { t: "making" | "made"; to: string }
  | { t: "nodoc"; to: string; why: string }
  /** Another window has the seat now: who waited for the one before asks this one. */
  | { t: "open" };
export interface Channel { postMessage(m: RoomMessage): void; onmessage: ((e: { data: RoomMessage }) => void) | null; close(): void }
export interface Locks { request(name: string, o: { signal?: AbortSignal; ifAvailable?: boolean }, held: (lock: unknown) => Promise<void> | undefined): Promise<unknown> }

export interface Seat {
  /** This window makes the document (or has the one there is). */
  mine(): boolean;
  /** Resolves when it is this window's: at once, or when the one that had it is gone. */
  becomesMine: Promise<void>;
  leave(): void;
}

/** A refused request is asked again after 80, 160, … ms, at most this many times before the board is shown (as ecadWindows.ts does). */
export const LOCK_TRIES = 5;

/**
 * The room's seat: exactly one window has it. Asked once per room and window. The browser refuses a lock at times, although nobody
 * has it (docs/is1-ecad.md): it is asked for until it comes, for without it this window's board would never have a document.
 */
export async function takeSeat(room: string, locks: Locks): Promise<Seat> {
  const name = `is1-ecad-document:${room}`;
  const gone = new AbortController();
  let leave!: () => void;
  const left = new Promise<void>((go) => (leave = go));
  const ask = async (o: { signal?: AbortSignal; ifAvailable?: boolean }, held: (lock: unknown) => Promise<void> | undefined, tries: number) => {
    for (let n = 1; ; n++) {
      try {
        return await locks.request(name, o, held);
      } catch (e) {
        if (gone.signal.aborted || n >= tries) throw e;
        await new Promise((r) => setTimeout(r, Math.min(80 * n, 5000)));
      }
    }
  };
  let mine = await new Promise<boolean>((said) => {
    ask({ ifAvailable: true }, (lock) => {
      said(!!lock);
      return lock ? left : undefined;
    }, LOCK_TRIES).catch(() => said(false));
  });
  const becomesMine = mine ? Promise.resolve() : new Promise<void>((now) => {
    ask({ signal: gone.signal }, () => {
      mine = true;
      now();
      return left;
    }, Infinity).catch(() => undefined); // left before it came
  });
  return { mine: () => mine, becomesMine, leave: () => (gone.abort(), leave()) };
}

/** What the window with the seat does for others. */
export interface Host {
  /** The contents of the file it works on (room-files.ts); null: not known. */
  file(): Promise<string | null>;
  /** The document, made if it isn't there yet. Rejects: there is none for another window, and why. */
  need(): Promise<unknown>;
  /** Somebody asked; `here`: a window that holds its lock (is1-window-stand.ts). */
  asked?(here: boolean): void;
}

/** The window with the seat, and only it, answers at the door. */
export function openDoor(channel: Channel, host: Host): () => void {
  let open = true;
  const looking = new Set<string>();
  const say = (m: RoomMessage) => {
    if (open) channel.postMessage(m);
  };
  channel.onmessage = (e) => {
    const q = e.data;
    if (q?.t !== "query") return;
    host.asked?.(q.here === true);
    const to = q.from;
    if (looking.has(to)) return say({ t: "making", to }); // it asks whether this one is still at it
    looking.add(to);
    void (async () => {
      const mine = await host.file();
      if (mine === null || mine !== q.file) return say({ t: "nodoc", to, why: "it has another version of the board" });
      say({ t: "making", to });
      await host.need();
      say({ t: "made", to });
    })()
      .catch((err: unknown) => say({ t: "nodoc", to, why: err instanceof Error ? err.message : String(err) }))
      .finally(() => looking.delete(to));
  };
  say({ t: "open" });
  return () => {
    open = false;
    channel.onmessage = null;
    channel.close();
  };
}

/** When a window without the seat asks again, less and less often, until it hears something: the other may be opening its channel just now. */
export const ASK_AGAIN_MS = 1000;
/** The other window hangs, or sits in a long step of KiCad's: nothing heard for so long, and the board is shown without its document. */
export const SILENT_MS = 25_000;
/** At most so long also for one that says it is at it. */
export const ANSWER_MS = 90_000;
/** One that is at it is asked every so many beats whether it still is. (Not told by itself: a window in the background has slow timers.) */
const STILL = 5;

/**
 * A window without the seat has the one with it make the document, and waits as long as that window lives and works: true, it
 * is there. False: the seat became this window's. Rejects: it can't be had, or not in time. `file`: the contents it opened.
 */
export function askAtDoor(channel: Channel, seat: Pick<Seat, "becomesMine">, file: string, every: (fn: () => void, ms: number) => () => void, here?: () => boolean): Promise<boolean> {
  return new Promise((done, failed) => {
    const me = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
    /** The other one is at it. */
    let working = false;
    let beats = 0;
    let heard = 0;
    let over = false;
    let stop: () => void = () => undefined;
    const end = (fn: () => void) => {
      if (over) return;
      over = true;
      stop();
      channel.onmessage = null;
      channel.close();
      fn();
    };
    const ask = () => {
      if (!over) channel.postMessage({ t: "query", from: me, file, ...(here?.() ? { here: true } : {}) });
    };
    channel.onmessage = (e) => {
      const m = e.data;
      if (m?.t === "open") {
        working = false;
        heard = beats;
        return ask();
      }
      if (!m || !("to" in m) || m.to !== me) return;
      heard = beats;
      if (m.t === "making") working = true;
      else if (m.t === "nodoc") end(() => failed(new Error(m.why)));
      else if (m.t === "made") end(() => done(true));
    };
    void seat.becomesMine.then(() => end(() => done(false)));
    // After 1, 2, 4, 8, … s, until something is heard: messages can wait behind a busy page.
    stop = every(() => {
      beats++;
      if ((beats - heard) * ASK_AGAIN_MS >= SILENT_MS) return end(() => failed(new Error(`it hasn't answered for ${SILENT_MS / 1000} s`)));
      if (beats * ASK_AGAIN_MS >= ANSWER_MS) return end(() => failed(new Error(`it isn't done after ${ANSWER_MS / 1000} s`)));
      if (working ? beats % STILL === 0 : (beats & (beats - 1)) === 0) ask();
    }, ASK_AGAIN_MS);
    ask();
  });
}

/**
 * A window that only looks has no seat and waits for nothing. It says that it is there, now and whenever a window that edits opens
 * its door: that one makes the document, and this one is given it as any file's (room-windows.ts). `file`: the contents it shows.
 */
export function lookAtDoor(channel: Channel, file: () => Promise<string | null>, here?: () => boolean): () => void {
  const me = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
  let open = true;
  const ask = async () => {
    const shows = await file();
    if (open && shows !== null) channel.postMessage({ t: "query", from: me, file: shows, ...(here?.() ? { here: true } : {}) });
  };
  channel.onmessage = (e) => {
    if (e.data?.t === "open") void ask();
  };
  void ask();
  return () => {
    open = false;
    channel.onmessage = null;
    channel.close();
  };
}

/** What KiCad says of the project's settings, and whom to tell. */
export interface SetupDeps {
  /** Board Setup is open. */
  open(): boolean;
  /** Another text whenever a setting changes, saved or not; null: this engine has none. */
  settings(): string | null;
  /** `LateDocument.hear` */
  hear(): boolean;
  /** A setting was changed, and KiCad writes it with the board only: a change of the same file in another window would undo it. */
  unwritten(): void;
  failed(e: unknown): void;
}
/**
 * Looked at a few times a second while KiCad doesn't report (a big board without its document). `look`: true once it reports, and this is over.
 * Board Setup: reports are on from the moment it is open, long before OK. Another dialog that changes a setting (a net class assigned): said.
 * `reloaded`: KiCad has just read the settings again, for another window changed them: that is no change made here.
 */
export function watchSetup(d: SetupDeps): { look(): boolean; reloaded(): void } {
  let seen = d.settings();
  let reading = 0;
  let told = false;
  return {
    look() {
      if (d.open()) {
        try {
          if (d.hear()) return true;
        } catch (e) {
          if (!told) d.failed(e);
          told = true;
        }
      }
      const now = d.settings();
      if (now !== seen && reading === 0) d.unwritten();
      seen = now;
      if (reading > 0) reading--;
      return false;
    },
    reloaded: () => void (reading = RELOAD_LOOKS),
  };
}
/** KiCad reads the file a moment after it is told to. */
export const RELOAD_LOOKS = 8;
