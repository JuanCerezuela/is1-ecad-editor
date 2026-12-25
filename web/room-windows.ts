// iS1 ECAD Editor: the windows of one browser that work on the same contents of a file share its document; windows on different
// contents never do. Before, a window was given whatever document another one had of a file of that name: a window still on version 1
// gave its content to one that had opened a colleague's version 2, and what that one saved passed as a change of version 2.
//
// - A window that opens a file asks for its document and says which contents it opened (is1-room-files.ts). It is answered only by a
//   window that works on just these, and takes an answer only when it is for this window and of these contents.
// - Every window has a name of its own, by chance. Windows that found each other know each other's names, and pass them on with what they say:
//   a change is taken only from a window that is known. So a window whose draft was thrown away can't speak to one that opened the file as it was
//   before that draft, although both opened the same bytes once.
// - A save makes the bytes iS1 PDM took the contents of every window that shares the document.
// - Two windows can have made a document each of the same contents (one didn't answer in time, so the other went on alone). Together they would
//   show everything twice: a window that has a document takes another one only from a window it knows already, else the two stay apart.
// - Whoever is asked says at once that it looks (`hold`): the asking window waits for the answer, not a fixed time, or it would
//   fill the document from its file while a large one is on its way.
// - Who fills an empty document from the file has the seat for it (`mayFill`, a Web Lock: given to one window at a time, and to the next when
//   that one is gone). Two that opened at the same moment both found it empty: each filled it, and a rules file had every rule twice.
// - The channel has a name of its own (`channelOf`): a window whose editor is from before this (a tab left open over an update) shares with
//   anybody who hears it and takes whatever it hears. It hears nothing of these windows, and they nothing of it.
//
// - A window at a board says so with a lock of its own, before its first word, and in each message (`here`): the document two windows shared goes
//   again once nobody else is there (is1-late-release.ts).
//
// Copied to web/standalone/src/wasm/collab/is1-room-windows.ts by scripts/is1-ecad/rebrand.py; provider.ts uses it for the rooms of files.
import * as Y from "yjs";
import { REMOTE_ORIGIN, type Transport } from "./broadcast-transport";
import type { RoomFile } from "./is1-room-files";
import { heard, isHere, stand } from "./is1-window-stand";

/** Never the room's own name: that is the channel of the editors before this. */
export const channelOf = (room: string): string => `${room}#contents`;
/** A window that looked and then never answered (it was closed, or is stuck) is waited for this long. */
const HOLD_MS = 15_000;
/** Said on the page when another window has a document of its own of the same contents (an older editor, or one that hung): neither shows the other's changes. */
export const APART = "is1-room-apart";
/** For the seat to fill a document at most this long: a schematic's first sheet waits for it before it can be used. */
const SEAT_MS = 12_000;
/** A lock the browser refused is asked for again, at most this many times in all (Chrome does that at times, docs/is1-ecad.md). */
const LOCK_TRIES = 5;

type Msg =
  | { t: "query"; from: string; known: string[]; file: string; sv: Uint8Array }
  | { t: "hold" | "no"; from: string; to: string }
  /** `sv`: what the answering window has; `u` is what the asking one lacked of it. */
  | { t: "state"; from: string; to: string; known: string[]; file: string; u: Uint8Array; sv: Uint8Array }
  | { t: "update"; known: string[]; u: Uint8Array }
  | { t: "saved"; known: string[]; file: string };

export interface RoomWindows extends Transport {
  /** Resolves when this window has the document of the others on its contents, or when there is none after `settleMs`. */
  whenAnswered(settleMs: number): Promise<void>;
  /**
   * Asked right before the document is filled from the file: resolves when no other window is about to do it, and what one just filled is here.
   * The caller fills it at once, if it is still empty: the seat goes on to the next window as soon as the page gets a turn.
   */
  mayFill(settleMs: number): Promise<void>;
}

/** An object's text, whatever order its keys were set in. */
const plain = (v: unknown): string =>
  JSON.stringify(v, (_, x: unknown) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x)) ?? "";
const text = (v: unknown): string => plain(v instanceof Y.AbstractType ? v.toJSON() : v);
/** What marks a document's making, not its contents (kdoc_meta: who filled it first). */
const MADE = "kdoc_meta";
/**
 * Whether `u`, a document made on its own, says anything else than `doc`. More there, another value, or less: something can have been deleted there
 * and never saved, or added here; nobody can tell which, so it counts. A list's order is left out: two windows list a board's items in their own.
 */
export function differs(doc: Y.Doc, u: Uint8Array): boolean {
  const other = new Y.Doc();
  try {
    Y.applyUpdate(other, u);
    if (other.store.pendingStructs) return true; // only a part of it
    for (const name of new Set([...doc.share.keys(), ...other.share.keys()])) {
      if (name === MADE) continue;
      const type = doc.share.get(name);
      if (type instanceof Y.Map) {
        const theirs = other.getMap(name);
        if (theirs.size !== type.size) return true;
        for (const [k, v] of type) if (!theirs.has(k) || text(theirs.get(k)) !== text(v)) return true;
      } else if (type instanceof Y.Text) {
        if (other.getText(name).toString() !== type.toString()) return true;
      } else if (type instanceof Y.Array) {
        const all = (a: Y.Array<unknown>) => a.toArray().map(text).sort().join("\n");
        if (all(type) !== all(other.getArray(name))) return true;
      } else return true; // never looked at here: not known what it is
    }
    return false;
  } catch {
    return true;
  } finally {
    other.destroy();
  }
}

/** The page's next turn; a timer would come late in a window in the background. */
const pageTurn = () =>
  new Promise<void>((go) => {
    const c = new MessageChannel();
    c.port1.onmessage = () => {
      c.port1.close();
      go();
    };
    c.port2.postMessage(0);
  });

const ears = new Map<string, { hear(): void; bc?: BroadcastChannel }>();
/**
 * The document goes, and its channel stays as an ear: `hear` when a window it was shared with says something after all. Its own channel, for a message
 * reaches only those that were open when it was sent. Called before the document's connection ends; returns the way to end it.
 */
export function hearLate(room: string, hear: () => void): () => void {
  const ear: { hear(): void; bc?: BroadcastChannel } = { hear };
  ears.set(room, ear);
  return () => {
    if (ears.get(room) === ear) ears.delete(room);
    ear.bc?.close();
  };
}

/** (Out here: made inside the connection, it would hold the document.) */
const lateWord = (known: ReadonlySet<string>, hear: () => void) => (e: MessageEvent<Msg>) => {
  if (e.data?.t === "update" && e.data.known.some((n) => known.has(n)) && new Uint8Array(e.data.u).length > 2) hear();
};

export function connectRoomWindows(doc: Y.Doc, room: string, file: RoomFile): RoomWindows {
  const bc = new BroadcastChannel(channelOf(room));
  let me: string = crypto.randomUUID();
  /** This window and those it shares the document with. */
  const known = new Set<string>([me]);
  const isKnown = (names: string[]) => names.some((n) => known.has(n));
  const learn = (names: string[]) => names.forEach((n) => known.add(n));
  let closed = false;
  /** A board's: this window is there. */
  const place = /\.kicad_pcb$/.test(room) ? stand(room) : null;
  const say = (m: Msg) => {
    if (!closed) bc.postMessage(place && isHere(room) ? { ...m, here: true } : m);
  };

  let contents = file.contents();
  /** The contents once nothing newer is on its way. */
  const now = async (): Promise<string | null> => {
    for (;;) {
      const of = contents;
      const sum = await of;
      if (of === contents) return sum;
    }
  };
  const endSaves = file.onSaved((saved, quiet) => {
    contents = saved;
    if (quiet) return;
    void saved.then((sum) => {
      if (sum && contents === saved) say({ t: "saved", known: [...known], file: sum });
    });
  });

  // Saved elsewhere while this window only waits for the sheet's document: asked again, with the contents it follows now. One that has a document
  // keeps it: it is of the window it came from.
  const endSteps = file.onStep?.(() => {
    if (doc.store.clients.size) return;
    contents = file.contents();
    void ask(); // (nobody may answer: not `again`, or it would never be asked once more)
  });

  const onUpdate = (u: Uint8Array, origin: unknown) => {
    if (origin !== REMOTE_ORIGIN) say({ t: "update", known: [...known], u });
  };
  doc.on("update", onUpdate);

  /** What this window asked for; null: it didn't, or can't say which contents it has. */
  let asked: string | null = null;
  const looking = new Set<string>();
  /** The document here is settled: another window's was taken, or this one went on alone (what is in it from then on was filled from the file). */
  let settledDoc = doc.store.clients.size > 0; // (or it was made before it is shared: a board's, is1-late-start.ts)
  let settled = () => {};
  /** Asked once more, and no answer yet. */
  let again = false;

  /** A window that only looks never fills its document: opened before the one that edits, it asks once there is something to have. */
  const askAgain = () => {
    if (doc.store.clients.size || again) return;
    again = true;
    void ask();
  };

  bc.onmessage = (e: MessageEvent<Msg>) => {
    const m = e.data;
    if (place && m?.t) heard(room, (m as { here?: unknown }).here === true);
    switch (m?.t) {
      case "query": {
        say({ t: "hold", from: me, to: m.from });
        // It has a document made before it was shared (is1-late-start.ts), and here there is none: a window that only looks asks for it.
        if (m.sv.length > 1) askAgain();
        void now().then((mine) => {
          if (closed) return;
          if (mine === null || mine !== m.file) return say({ t: "no", from: me, to: m.from });
          // Whether it takes this is its own choice; its changes are taken here once it says so (`state`, below).
          say({ t: "state", from: me, to: m.from, known: [...known], file: mine, u: Y.encodeStateAsUpdate(doc, new Uint8Array(m.sv)), sv: Y.encodeStateVector(doc) });
        });
        break;
      }
      case "hold":
        if (m.to === me) looking.add(m.from);
        break;
      case "no":
        if (m.to === me) again = false;
        if (m.to === me && looking.delete(m.from)) settled();
        break;
      case "state": {
        if (m.to !== me || asked === null || m.file !== asked) return;
        if (!settledDoc || !doc.store.clients.size || isKnown(m.known)) {
          learn(m.known);
          Y.applyUpdate(doc, new Uint8Array(m.u), REMOTE_ORIGIN);
          if (doc.store.clients.size) settledDoc = true;
          // Tells the other that this window shares with it now, and what was written here before: nobody heard that.
          say({ t: "update", known: [...known], u: Y.encodeStateAsUpdate(doc, new Uint8Array(m.sv)) });
        } else if (m.sv.length > 1 && differs(doc, new Uint8Array(m.u))) globalThis.dispatchEvent?.(new Event(APART)); // two documents of one file: the user is told (host-bridge.ts)
        again = false;
        looking.delete(m.from);
        settled();
        break;
      }
      case "update":
        if (!isKnown(m.known)) return askAgain();
        learn(m.known);
        Y.applyUpdate(doc, new Uint8Array(m.u), REMOTE_ORIGIN);
        break;
      case "saved":
        if (!isKnown(m.known)) return;
        // Held (late-start.ts): KiCad here still has the file from before. Until that is settled this window vouches for neither of the two.
        contents = Promise.resolve(file.took?.(m.file, !!doc.store.clients.size) === false ? null : m.file);
        break;
    }
  };

  const ask = () =>
    (place ? place.there.then(now) : now()).then((mine) => {
      if (closed || mine === null) return;
      asked = mine;
      say({ t: "query", from: me, known: [...known], file: mine, sv: Y.encodeStateVector(doc) });
    });
  const asking = ask();
  const answers = async (settleMs: number) => {
    await new Promise((r) => setTimeout(r, settleMs));
    if (!closed && looking.size)
      await new Promise<void>((r) => {
        const end = setTimeout(r, HOLD_MS);
        settled = () => {
          if (looking.size && !closed) return;
          clearTimeout(end);
          r();
        };
      });
  };

  const empty = () => !doc.store.clients.size;
  const gone = new AbortController();
  let filling: Promise<void> | null = null;
  const seat = async (settleMs: number) => {
    await asking;
    const locks = globalThis.navigator?.locks; // none without https: as before the seat, then
    if (closed || asked === null || !empty() || !locks) return;
    const name = `${channelOf(room)}:fill:${await now()}`;
    await new Promise<void>((there) => {
      let over = false;
      const go = () => {
        over = true;
        clearTimeout(late);
        there();
      };
      // The one that has the seat hangs, or KiCad holds its page: this window goes on alone, for good, under a name none of them knows.
      const alone = () => {
        if (over) return;
        if (!closed && empty()) {
          known.clear();
          known.add((me = crypto.randomUUID()));
          settledDoc = true;
        }
        go();
      };
      const late = setTimeout(alone, SEAT_MS);
      const mine = async (waited: boolean) => {
        if (over) return;
        // One before this may have filled it, and that is still on its way.
        if (!closed && empty() && (waited || known.size > 1)) {
          looking.clear(); // who didn't answer the first time isn't waited for again
          await ask();
          await answers(settleMs);
        }
        go();
        await pageTurn();
      };
      const request = async <T>(o: LockOptions, held: (lock: Lock | null) => Promise<T>): Promise<T> => {
        for (let n = 1; ; n++) {
          try {
            return await locks.request(name, o, held);
          } catch (e) {
            if (closed || over || n >= LOCK_TRIES) throw e;
            await new Promise((r) => setTimeout(r, 80 * n));
          }
        }
      };
      void request({ ifAvailable: true }, async (lock) => (lock ? (await mine(false), true) : false))
        .then(async (had) => {
          if (!had) await request({ signal: gone.signal }, () => mine(true));
        })
        .catch(alone); // closed meanwhile, or no lock to be had: two would fill one document
    });
  };

  return {
    whenAnswered: async (settleMs) => {
      await asking;
      if (closed || asked === null) return;
      await answers(settleMs);
      settledDoc = true;
    },
    mayFill: (settleMs) => (filling ??= seat(settleMs).finally(() => (filling = null))),
    destroy: () => {
      closed = true;
      gone.abort();
      settled();
      endSaves();
      endSteps?.();
      doc.off("update", onUpdate);
      const ear = ears.get(room);
      if (ear && !ear.bc) {
        ear.bc = bc;
        bc.onmessage = lateWord(new Set(known), ear.hear);
      } else bc.close();
      place?.leave();
    },
  };
}
