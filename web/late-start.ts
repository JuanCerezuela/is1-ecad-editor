// iS1 ECAD Editor: a board opens without its shared document, which comes when it is needed (late-document.ts), or is taken
// from the window that has it. Copied to web/standalone/src/wasm/collab/is1-late-start.ts by scripts/is1-ecad/rebrand.py.
import { collabRoomId, fileToLayoutDoc, ydocHasState, type KicadDoc } from "@pcbjam/shared";
import { copySegment } from "@/lib/copy-context";
import { yjsProviderConfig } from "@/lib/config";
import { memfsFilePath } from "@/wasm/constants";
import { attachKicadCollab, connectKicadDoc, type KicadCollabHandle, type KicadDocSession, type KicadItemsModule, type KicadItemsWindow } from "./index";
import type { NoticeOf, NoticeWhy } from "@/lib/host-bridge";
import { roomFile } from "./is1-room-files";
import { channelOf } from "./is1-room-windows";
import type { HeaderModule, HeaderWindow } from "./header-sync";
import { layoutNow, MixedUpError, seedBoard } from "./is1-late-board";
import { ANSWER_MS, askAtDoor, LATE_BYTES, lateDocument, lookAtDoor, openDoor, pageTurn, takeSeat, watchSetup, type Channel, type LateDocument, type LateState, type Locks } from "./is1-late-document";
import { connectProvider } from "./provider";

type Mod = KicadItemsModule & HeaderModule & { kicadOpenFileBusy?(): boolean; kicadCollabBusy?(): boolean; kicadCollabHeaderBlocked?(): boolean; is1PcbSettingsState?(): string };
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
  /** The board is shown without what another window of it has: the user is told. */
  notShared(why: NoticeWhy, of?: NoticeOf): void;
  /** Nothing was changed on the board here that isn't saved (KiCad's own mark). */
  unchanged(): boolean;
  /** KiCad's board changed while no document says so. */
  touched(): void;
}

const every = (fn: () => void, ms: number) => {
  const t = setInterval(fn, ms);
  return () => clearInterval(t);
};
/** Nobody has changed anything in Board Setup so soon after it opened. */
const SETUP_MS = 250;
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Whether this session's board can do without a document at first; else it is attached while the board opens, as before. */
export function canBeLate(win: Win): boolean {
  const off = new URLSearchParams(win.location.search).get("collab");
  return off !== "0" && off !== "false" && yjsProviderConfig().kind === "broadcastchannel" && !!navigator.locks
    && typeof (win.Module as Mod | undefined)?.kicadCollabSnapshotItems === "function";
}

const doorOf = (room: string) => new BroadcastChannel(`${channelOf(room)}:door`) as unknown as Channel;

/** A read-only window of a board: the one that edits is told, so that a big board gets its document, and this window its changes. */
export function lookAtBoard(o: Pick<LateStart, "scopeId" | "projectId" | "targetPath">): () => void {
  if (yjsProviderConfig().kind !== "broadcastchannel") return () => undefined;
  const room = collabRoomId(o.scopeId, o.projectId, o.targetPath, copySegment());
  return lookAtDoor(doorOf(room), () => roomFile(room)?.contents() ?? Promise.resolve(null));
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
  const late = lateDocument<KicadCollabHandle>({
    busy: () => mod.kicadOpenFileBusy?.() === true || mod.kicadCollabBusy?.() === true,
    coming: () => coming,
    listen: (report) => (win.kicadCollab = { ...win.kicadCollab, onItems: report }),
    snapshot: () => mod.kicadCollabSnapshotItems(),
    async build(snapshot, stopped) {
      const t0 = performance.now();
      const seed = await seedBoard(snapshot, layoutNow(layout(), mod.kicadCollabHeaderText?.() || null), { now: () => performance.now(), turn: pageTurn, stopped }).catch((e: unknown) => {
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
      // From here to the return without a turn for the page: the connect of this provider runs through at once.
      const connected = await connectProvider(seed.doc, seed.twice ? { kind: "none" } : provider, { room });
      const handle = attachKicadCollab(mod, win, { doc: seed.doc, provider: connected }, { seedDoc: seed.layout, made: seed.view });
      // The title block or Board Setup changed while it was made: KiCad reported that to nobody.
      const header = mod.kicadCollabHeaderText?.();
      if (header) win.kicadCollab?.onHeader?.(header);
      o.log(`[collab] document made: ${handle.binding.items.size} item(s) in ${Math.round(performance.now() - t0)} ms`);
      return { handle, apply: handle.binding.report };
    },
    attached: o.attached,
    drop: (handle) => handle.destroy(),
    changed: o.changed,
    touched: o.touched,
    wait,
  });

  /** Another window's document, asked for as any file's is (room-windows.ts), becomes this one's. */
  const drop = (got: KicadDocSession) => {
    got.provider.destroy();
    got.doc.destroy();
  };
  /** It has something this board doesn't show: never without a word. */
  const lost = (got: KicadDocSession, e: unknown) => {
    try {
      drop(got);
    } catch {
      /* dropped already */
    }
    o.log(`[collab] another window's document couldn't be taken over: ${String(e)}`);
    o.notShared("apart");
  };
  const show = (got: KicadDocSession) => {
    const handle = attachKicadCollab(mod, win, got, { seedDoc: layout() });
    try {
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
  const listenOn = (got: KicadDocSession, opened: string) => {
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
        const same = (await contents()) === opened;
        while (!stopped && (mod.kicadOpenFileBusy?.() || mod.kicadCollabBusy?.())) await wait(100);
        // From here on without a turn for the page: nothing can be changed in between.
        if (stopped || late.state() !== "none" || !same || !o.unchanged()) {
          drop(got);
          if (!stopped) o.notShared("apart");
          return;
        }
        show(got);
        o.log("[collab] another window answered late: its document taken over");
      })().catch((e: unknown) => lost(got, e)).finally(() => (coming = null));
    };
    got.doc.on("update", heard);
    endListening = () => void (end() && drop(got));
  };
  if (seat.mine()) {
    // The window that made the document can be gone, and a read-only one still has it, with what was never saved.
    try {
      const opened = await contents();
      if (opened !== null) {
        const got = await connectKicadDoc({ provider, room, timeoutMs: ANSWER_MS, passive: true });
        if (!ydocHasState(got.doc)) listenOn(got, opened);
        else {
          try {
            show(got);
          } catch (e) {
            lost(got, e);
          }
        }
      }
    } catch (e) {
      o.log(`[collab] another window's document couldn't be taken over: ${String(e)}`);
    }
  } else {
    o.onStatus("Open in another window too: getting its changes…");
    try {
      const file = await contents();
      if (file === null) throw new Error("this window can't tell which version it opened");
      if (await askAtDoor(door(), seat, file, every)) {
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
      await late.need();
      if (alone) throw new Error(alone);
    } });
  });
  return {
    onDemand: bytes > LATE_BYTES,
    state: late.state,
    why: late.why,
    need: late.need,
    hear: late.hear,
    settingsReloaded: setup.reloaded,
    take: late.take,
    refuse: late.refuse,
    stop() {
      stopped = true;
      unwatch();
      endListening();
      late.stop();
      closeDoor?.();
      seat.leave();
    },
  };
}
