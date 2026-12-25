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
// - The channel has a name of its own (`channelOf`): a window whose editor is from before this (a tab left open over an update) shares with
//   anybody who hears it and takes whatever it hears. It hears nothing of these windows, and they nothing of it.
//
// Copied to web/standalone/src/wasm/collab/is1-room-windows.ts by scripts/is1-ecad/rebrand.py; provider.ts uses it for the rooms of files.
import * as Y from "yjs";
import { REMOTE_ORIGIN, type Transport } from "./broadcast-transport";
import type { RoomFile } from "./is1-room-files";

/** Never the room's own name: that is the channel of the editors before this. */
export const channelOf = (room: string): string => `${room}#contents`;
/** A window that looked and then never answered (it was closed, or is stuck) is waited for this long. */
const HOLD_MS = 15_000;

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
}

export function connectRoomWindows(doc: Y.Doc, room: string, file: RoomFile): RoomWindows {
  const bc = new BroadcastChannel(channelOf(room));
  const me = crypto.randomUUID();
  /** This window and those it shares the document with. */
  const known = new Set<string>([me]);
  const isKnown = (names: string[]) => names.some((n) => known.has(n));
  const learn = (names: string[]) => names.forEach((n) => known.add(n));
  let closed = false;
  const say = (m: Msg) => {
    if (!closed) bc.postMessage(m);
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
  const endSaves = file.onSaved((saved) => {
    contents = saved;
    void saved.then((sum) => {
      if (sum && contents === saved) say({ t: "saved", known: [...known], file: sum });
    });
  });

  const onUpdate = (u: Uint8Array, origin: unknown) => {
    if (origin !== REMOTE_ORIGIN) say({ t: "update", known: [...known], u });
  };
  doc.on("update", onUpdate);

  /** What this window asked for; null: it didn't, or can't say which contents it has. */
  let asked: string | null = null;
  const looking = new Set<string>();
  /** The document here is settled: another window's was taken, or this one went on alone (what is in it from then on was filled from the file). */
  let settledDoc = false;
  let settled = () => {};

  bc.onmessage = (e: MessageEvent<Msg>) => {
    const m = e.data;
    switch (m?.t) {
      case "query": {
        say({ t: "hold", from: me, to: m.from });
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
        }
        looking.delete(m.from);
        settled();
        break;
      }
      case "update":
        if (!isKnown(m.known)) return;
        learn(m.known);
        Y.applyUpdate(doc, new Uint8Array(m.u), REMOTE_ORIGIN);
        break;
      case "saved":
        if (!isKnown(m.known)) return;
        contents = Promise.resolve(m.file);
        file.took?.(m.file);
        break;
    }
  };

  const asking = now().then((mine) => {
    if (closed || mine === null) return;
    asked = mine;
    say({ t: "query", from: me, known: [...known], file: mine, sv: Y.encodeStateVector(doc) });
  });

  return {
    whenAnswered: async (settleMs) => {
      await asking;
      if (closed || asked === null) return;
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
      settledDoc = true;
    },
    destroy: () => {
      closed = true;
      settled();
      endSaves();
      doc.off("update", onUpdate);
      bc.close();
    },
  };
}
