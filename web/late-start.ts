// iS1 ECAD Editor: a board opens without its shared document, which comes when it is needed (late-document.ts), or is taken
// from the window that has it. Copied to web/standalone/src/wasm/collab/is1-late-start.ts by scripts/is1-ecad/rebrand.py.
import { collabRoomId, fileToLayoutDoc, ydocHasState, type KicadDoc } from "@pcbjam/shared";
import { copySegment } from "@/lib/copy-context";
import { yjsProviderConfig } from "@/lib/config";
import { memfsFilePath } from "@/wasm/constants";
import { attachKicadCollab, connectKicadDoc, type KicadCollabHandle, type KicadDocSession, type KicadItemsModule, type KicadItemsWindow } from "./index";
import type { NoticeOf, NoticeWhy } from "@/lib/host-bridge";
import { holdContents, roomFile } from "./is1-room-files";
import { channelOf, hearLate } from "./is1-room-windows";
import type { HeaderModule, HeaderWindow } from "./header-sync";
import { layoutNow, MixedUpError, seedBoard, stepsOf } from "./is1-late-board";
import { layoutOf } from "./is1-layout-of";
import { ANSWER_MS, askAtDoor, LATE_BYTES, lateDocument, lookAtDoor, openDoor, pageTurn, takeSeat, watchSetup, type Channel, type LateDocument, type LateState, type Locks } from "./is1-late-document";
import { connectProvider } from "./provider";
import { onlyInDocument, releaseTimes, releaseWatch, watchLayout, type ReleaseTimes } from "./is1-late-release";
import { heard, isHere, othersAt, stand, wordsOf } from "./is1-window-stand";

type Mod = KicadItemsModule & HeaderModule & { kicadOpenFileBusy?(): boolean; kicadCollabBusy?(): boolean; kicadCollabHeaderBlocked?(): boolean; is1PcbSettingsState?(): string; kicadCollabTestItemBlob?(uuid: string): string; is1PcbSnapshotStart?(): string; is1PcbSnapshotNext?(ms: number, evenSo: boolean): string };
type Win = Window & KicadItemsWindow & HeaderWindow & { Module?: unknown; FS?: { readFile(p: string, o: { encoding: "utf8" }): unknown; readFile(p: string): unknown; stat(p: string): { size?: number } } };

export interface LateBoard extends LateDocument<KicadCollabHandle> {
  /** Only when something needs it: the board is a big one. */
  onDemand: boolean;
  /** Another window changed the project's settings, and KiCad reads them again. */
  settingsReloaded(): void;
}

export interface LateStart {
  win: Win;
  slug: string;
  scopeId: string;
  projectId: string;
  targetPath: string;
  log(m: string): void;
  onStatus(t: string): void;
  /** The document is there and bound: presence, comments, the agent. */
  attached(handle: KicadCollabHandle): void;
  changed(state: LateState, why: string | null): void;
  /** The document goes, for no other window is there: what `attached` hung on it lets go. */
  detached?(): void;
  /** The board is shown without what another window of it has: the user is told. */
  notShared(why: NoticeWhy, of?: NoticeOf): void;
  /** Nothing was changed on the board here that the server doesn't have: a save still on its way counts as a change. */
  unchanged(): boolean;
  /** KiCad has not opened the board: the empty one it shows is nobody's. */
  notOpened?(): boolean;
  /** KiCad's board changed while no document says so. */
  touched(): void;
  /** The question for another window's document, sent while KiCad opened the board. */
  asked?: AskedAhead | null;
  /** For tests: how long nobody else is there before the document goes. */
  releaseTimes?: ReleaseTimes;
}

const every = (fn: () => void, ms: number) => {
  const t = setInterval(fn, ms);
  return () => clearInterval(t);
};
/** Nobody has changed anything in Board Setup so soon after it opened. */
const SETUP_MS = 250;
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

const shares = (win: Pick<Window, "location">): boolean => {
  const off = new URLSearchParams(win.location.search).get("collab");
  return off !== "0" && off !== "false" && yjsProviderConfig().kind === "broadcastchannel" && !!navigator.locks;
};
/** Whether this session's board can do without a document at first; else it is attached while the board opens, as before. */
export function canBeLate(win: Win): boolean {
  return shares(win) && typeof (win.Module as Mod | undefined)?.kicadCollabSnapshotItems === "function";
}

const doorOf = (room: string) => new BroadcastChannel(`${channelOf(room)}:door`) as unknown as Channel;

/** What the other windows of a board answered. Until `shown` or `drop` nothing they save changes this window's contents (room-files.ts, holdContents). */
export interface Answer {
  got: KicadDocSession;
  /** Another window saved, and no document here has it: KiCad's board here is older than the saved one. */
  missed(): boolean;
  onMissed(tell: () => void): void;
  /** KiCad shows the document: with it this window has what was saved meanwhile. */
  shown(): void;
  /** Not used: this window has the board as it opened it. */
  drop(): void;
}
/** A question to the other windows of a board, and what comes back, until startLateBoard goes on with it. */
export interface AskedAhead {
  /** The answer, once, when the question was about these contents; null: none, ask now. */
  take(opened: string): Promise<Answer | null>;
  /** Not wanted (any more): whatever came or comes is dropped, unless it was taken. Resolves when nothing of it is left. */
  end(): Promise<void>;
}
/** The page was held at least this long at a time (KiCad reads a large board): messages can lie there unread. */
const HELD_MS = 100;
/**
 * Asks whether another window still has the document of the board, as soon as this one knows which contents it opens: while KiCad opens them, not
 * after. The answer waits here; nothing is shown and nobody's turn is taken by it. Only a question: the seat is taken once the board is open.
 */
export function askAhead(o: Pick<LateStart, "scopeId" | "projectId" | "targetPath"> & { win: Pick<Window, "location"> }): AskedAhead | null {
  if (!shares(o.win)) return null;
  const room = collabRoomId(o.scopeId, o.projectId, o.targetPath, copySegment());
  const stop = new AbortController();
  let over = false, looked = performance.now(), heldTill = -Infinity;
  const looks = setInterval(() => {
    const now = performance.now();
    if (now - looked > HELD_MS) heldTill = now;
    looked = now;
  }, 20);
  /** A little time in which the page is awake: an answer, or a save, that lies here unread is read. */
  const awake = async (got: KicadDocSession) => {
    for (let n = 0; n < 5 && !ydocHasState(got.doc) && !stop.signal.aborted; n++) await wait(20);
  };
  const asked = (async () => {
    const of = (await roomFile(room)?.contents()) ?? null;
    if (of === null || stop.signal.aborted) return null;
    const hold = holdContents(room);
    try {
      const got = await connectKicadDoc({ provider: yjsProviderConfig(), room, timeoutMs: ANSWER_MS, passive: true, signal: stop.signal });
      await awake(got);
      let dropped = false;
      const answer: Answer = {
        got,
        missed: () => hold?.missed() === true,
        onMissed: (tell) => hold?.onSave(() => void (hold.missed() && tell())),
        shown: () => hold?.end(true),
        drop: () => {
          if (dropped) return;
          dropped = true;
          try {
            got.provider.destroy();
            got.doc.destroy();
          } finally {
            hold?.end(false); // after the connection: it can hear nothing more
          }
        },
      };
      return { of, answer };
    } catch {
      hold?.end(false);
      return null;
    }
  })().catch(() => null);
  const end = async () => {
    if (over) return;
    over = true;
    clearInterval(looks);
    stop.abort();
    (await asked)?.answer.drop();
  };
  return {
    end,
    async take(opened) {
      const a = await asked;
      if (over) return null;
      if (!a || a.of !== opened) return await end(), null;
      const now = performance.now();
      if (now - looked > HELD_MS || now - heldTill < HELD_MS) await awake(a.answer.got);
      if (over) return null;
      over = true;
      clearInterval(looks);
      return a.answer;
    },
  };
}

/** A read-only window of a board: the one that edits is told, so that a big board gets its document, and this window its changes. */
export function lookAtBoard(o: Pick<LateStart, "scopeId" | "projectId" | "targetPath">): () => void {
  if (yjsProviderConfig().kind !== "broadcastchannel") return () => undefined;
  const room = collabRoomId(o.scopeId, o.projectId, o.targetPath, copySegment());
  const place = stand(room);
  const end = lookAtDoor(doorOf(room), () => place.there.then(() => roomFile(room)?.contents() ?? null), () => isHere(room));
  return () => {
    end();
    place.leave();
  };
}

/** Returns once the board can be shown: at once in the first window, with the document of the other one in a second. */
export async function startLateBoard(o: LateStart): Promise<LateBoard> {
  const { win } = o;
  const mod = win.Module as Mod;
  const provider = yjsProviderConfig();
  const room = collabRoomId(o.scopeId, o.projectId, o.targetPath, copySegment());
  const file = memfsFilePath(o.slug, o.targetPath);
  /** The file in the editor's memory without its items; it is the last one saved, KiCad's header comes over it. */
  const layout = (): KicadDoc => {
    const text = win.FS?.readFile(file, { encoding: "utf8" });
    if (typeof text !== "string") throw new Error(`${o.targetPath} can't be read`);
    return fileToLayoutDoc(text);
  };
  let bytes = 0;
  try {
    bytes = win.FS?.stat(file).size ?? 0;
  } catch {
    /* not known: a small one */
  }

  /** The contents this window works on (room-files.ts): what it opened, or what it or a window it shares with saved last. */
  const contents = () => roomFile(room)?.contents() ?? Promise.resolve(null);
  const door = () => doorOf(room);

  // Before this window says a word: who has the document knows by it that somebody is there.
  const place = stand(room);
  await place.there;
  const seat = await takeSeat(room, navigator.locks as unknown as Locks);
  let closeDoor: (() => void) | undefined;
  let stopped = false;
  /** Why the document is for this window alone. */
  let alone: string | null = null;
  /** `listenOn`: a late answer that is being taken over. */
  let coming: Promise<void> | null = null;
  /** `listenOn`: over, for a document is made here. */
  let endListening: () => void = () => undefined;
  let told = "";
  /** The document as it is bound here, and what of its layout came from outside. */
  let bound: { handle: KicadCollabHandle; layout: ReturnType<typeof watchLayout> } | null = null;
  const bind = (handle: KicadCollabHandle, opened?: KicadDoc) => {
    bound?.layout.stop();
    bound = { handle, layout: watchLayout(handle.doc, opened?.layout) };
  };
  /** Listens on after the document went: a word that comes then is said, never swallowed. */
  let endEar: () => void = () => undefined;
  const late = lateDocument<KicadCollabHandle>({
    busy: () => mod.kicadOpenFileBusy?.() === true || mod.kicadCollabBusy?.() === true,
    notOpened: o.notOpened,
    coming: () => coming,
    listen: (report) => (win.kicadCollab = { ...win.kicadCollab, onItems: report }),
    snapshot: (whole) => (whole ? null : stepsOf(mod)) ?? mod.kicadCollabSnapshotItems(),
    async build(snapshot, stopped) {
      const t0 = performance.now();
      const seed = await seedBoard(snapshot, layoutNow(bytes > LATE_BYTES ? await layoutOf(() => win.FS?.readFile(file), layout) : layout(), mod.kicadCollabHeaderText?.() || null), { now: () => performance.now(), turn: pageTurn, stopped, wait }).catch((e: unknown) => {
        if (e instanceof MixedUpError && told !== e.message) (told = e.message), o.notShared("mixed-up", { uuid: e.uuid, one: e.one, other: e.other });
        throw e;
      });
      if (!seed) return null;
      if (seed.twice) {
        alone = "two different items of it have the same number, so it can't be shown in two windows at once";
        o.log(`[collab] two different items by one number: ${seed.twice}`);
        o.notShared("same-number", { uuid: seed.twice });
      }
      endListening();
      endEar();
      // From here to the return without a turn for the page: the connect of this provider runs through at once.
      const connected = await connectProvider(seed.doc, seed.twice ? { kind: "none" } : provider, { room });
      const handle = attachKicadCollab(mod, win, { doc: seed.doc, provider: connected }, { seedDoc: seed.layout, made: seed.view });
      // The title block or Board Setup changed while it was made: KiCad reported that to nobody.
      const header = mod.kicadCollabHeaderText?.();
      if (header) win.kicadCollab?.onHeader?.(header);
      bind(handle);
      o.log(`[collab] document made: ${handle.binding.items.size} item(s) in ${Math.round(performance.now() - t0)} ms`);
      return { handle, apply: handle.binding.report };
    },
    attached: o.attached,
    drop: (handle) => handle.destroy(),
    changed: o.changed,
    touched: o.touched,
    wait,
  });

  const drop = (got: KicadDocSession) => {
    got.provider.destroy();
    got.doc.destroy();
  };
  /** Another window's document has something this board doesn't show: never without a word. */
  const lost = (a: Answer, e: unknown) => {
    try {
      a.drop();
    } catch {
      /* dropped already */
    }
    o.log(`[collab] another window's document couldn't be taken over: ${String(e)}`);
    o.notShared("apart");
  };
  const show = (got: KicadDocSession) => {
    if (o.notOpened?.()) throw new Error("KiCad hasn't opened the board");
    const mine = layout();
    const handle = attachKicadCollab(mod, win, got, { seedDoc: mine });
    try {
      bind(handle, mine);
      o.attached(handle);
    } catch (e) {
      handle.destroy();
      throw e;
    }
    late.take(handle);
  };
  /**
   * Nobody has answered in time, and this board goes on without a document. A window that was asleep can still answer, with changes that were
   * never saved: taken over as long as nothing was changed here, else said. Until a document is made here, which asks for itself.
   */
  const listenOn = (a: Answer, opened: string) => {
    const { got } = a;
    let over = false;
    const end = () => {
      if (over) return false;
      over = true;
      got.doc.off("update", heard);
      return true;
    };
    const heard = () => {
      if (!ydocHasState(got.doc) || !end()) return;
      coming = (async () => {
        const busy = () => !stopped && (mod.kicadOpenFileBusy?.() || mod.kicadCollabBusy?.());
        let same: boolean;
        do {
          while (busy()) await wait(100);
          // Before, too: a save can arrive while the contents are asked for. The host bridge says "saved" (hostSaved, in ToolPage's saveBytes) a few promise
          // steps before the new contents are noted (notingSaves around it): both within one turn of the page. No timer and no request may come between them.
          const clean = o.unchanged();
          same = clean && (await contents()) === opened; // after the wait: this window can have saved in it
        } while (busy());
        // From here on without a turn for the page: nothing can be changed in between.
        if (stopped || late.state() !== "none" || !same || !o.unchanged()) {
          a.drop();
          if (!stopped) o.notShared("apart");
          return;
        }
        show(got);
        a.shown();
        o.log("[collab] another window answered late: its document taken over");
      })().catch((e: unknown) => lost(a, e)).finally(() => (coming = null));
    };
    got.doc.on("update", heard);
    // One of them saved, and what it saved isn't here: this board is an old one from now on.
    a.onMissed(() => {
      if (!end()) return;
      a.drop();
      if (!stopped) o.notShared("old-state");
    });
    endListening = () => void (end() && a.drop());
  };
  if (seat.mine()) {
    // The window that made the document can be gone, and a read-only one still has it, with what was never saved.
    try {
      const opened = await contents();
      if (opened !== null) {
        const a = (await o.asked?.take(opened)) ?? (await askAhead({ win, scopeId: o.scopeId, projectId: o.projectId, targetPath: o.targetPath })?.take(opened)) ?? null;
        // From here on without a turn for the page: nothing can be heard in between.
        if (a?.missed()) {
          a.drop();
          o.notShared("old-state");
        } else if (a && !ydocHasState(a.got.doc)) listenOn(a, opened);
        else if (a) {
          try {
            show(a.got);
            a.shown();
          } catch (e) {
            lost(a, e);
          }
        }
      }
    } catch (e) {
      o.log(`[collab] another window's document couldn't be taken over: ${String(e)}`);
    }
  } else {
    await o.asked?.end(); // the contents are the opened ones, for the question at the door
    o.onStatus("Open in another window too: getting its changes…");
    try {
      const file = await contents();
      if (file === null) throw new Error("this window can't tell which version it opened");
      if (await askAtDoor(door(), seat, file, every, () => isHere(room))) {
        const got = await connectKicadDoc({ provider, room, timeoutMs: ANSWER_MS });
        if (!ydocHasState(got.doc)) {
          drop(got);
          throw new Error("it has another version of the board");
        }
        show(got);
      }
    } catch (e) {
      // The other window has none to give. This one goes on without: an own one would be a second truth.
      const why = `The board is open in another window too, and ${e instanceof Error ? e.message : String(e)}. Close one of the two`;
      late.refuse(why, seat.becomesMine);
      o.log(`[collab] ${why}`);
      o.notShared("not-shared");
    }
  }
  void o.asked?.end(); // where it wasn't used
  // Also in a window that gets no document.
  const setup = watchSetup({
    open: () => mod.kicadCollabHeaderBlocked?.() === true,
    settings: () => mod.is1PcbSettingsState?.() ?? null,
    hear: late.hear,
    unwritten: () => o.notShared("save-board"),
    failed: (e) => o.log(`[collab] KiCad's reports couldn't be switched on for Board Setup: ${String(e)}`),
  });
  let unwatch: () => void = () => undefined;
  unwatch = every(() => {
    if (late.state() === "ready" || setup.look()) unwatch();
  }, SETUP_MS);
  // The window with the seat answers the others, and only it: from the start, or once the one that had it is gone.
  void seat.becomesMine.then(() => {
    if (stopped) return;
    closeDoor = openDoor(door(), { file: contents, need: async () => {
      await late.need("window");
      if (alone) throw new Error(alone);
    }, asked: (here) => heard(room, here) });
  });
  /**
   * A large board's document goes again once no other window is there and KiCad has all that is in it (is1-late-release.ts). Not where something here
   * asked for it (the Agent): it would ask again. A board of ordinary size keeps it, as it always has one.
   */
  const times = o.releaseTimes ?? releaseTimes();
  const release = releaseWatch({
    may: () => !stopped && !alone && !!bound && seat.mine() && late.onlyForOthers() && typeof mod.kicadCollabTestItemBlob === "function",
    others: () => othersAt(room),
    words: () => (wordsOf(room).unknown || !isHere(room) ? null : wordsOf(room).n),
    busy: () => mod.kicadOpenFileBusy?.() === true || mod.kicadCollabBusy?.() === true || mod.kicadCollabHeaderBlocked?.() === true,
    keeps: (changed) => onlyInDocument(bound!.handle.doc, bound!.handle.binding.fromOutside, bound!.layout.foreign(),
      { item: (uuid) => mod.kicadCollabTestItemBlob!(uuid), header: () => mod.kicadCollabHeaderText?.() || null },
      { now: () => performance.now(), turn: pageTurn, stopped: changed }),
    drop() {
      const { handle, layout } = bound!, n = handle.binding.items.size;
      bound = null;
      layout.stop();
      o.detached?.();
      // The last word of a window that isn't there any more: without the document nothing can take it over.
      endEar = hearLate(room, () => {
        endEar();
        if (!stopped && late.state() === "none") o.notShared("apart");
      });
      handle.destroy();
      // Their functions hold the document: this alone would keep all of it in memory.
      win.kicadCollab = { ...win.kicadCollab, resolveItems: undefined, resolveHeader: undefined, onHeader: undefined };
      late.gone();
      o.log(`[collab] no other window is there and KiCad has all of it: the shared document of ${n} item(s) is dropped`);
    },
    now: () => performance.now(),
    wait,
    log: o.log,
  }, times);
  const unlook = bytes > LATE_BYTES ? every(() => void release.look(), times.look) : () => undefined;
  return {
    onDemand: bytes > LATE_BYTES,
    state: late.state,
    why: late.why,
    need: late.need,
    onlyForOthers: late.onlyForOthers,
    gone: late.gone,
    hear: late.hear,
    settingsReloaded: setup.reloaded,
    take: late.take,
    refuse: late.refuse,
    stop() {
      stopped = true;
      unwatch();
      unlook();
      endListening();
      endEar();
      bound?.layout.stop();
      late.stop();
      closeDoor?.();
      seat.leave();
      place.leave();
    },
  };
}
