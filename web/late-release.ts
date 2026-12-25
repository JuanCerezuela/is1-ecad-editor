// iS1 ECAD Editor: a large board's shared document goes again when no other window is there (B-208). Copied to
// web/standalone/src/wasm/collab/is1-late-release.ts by scripts/is1-ecad/rebrand.py.
//
// For KiCad's Jetson demo board the document takes a lot of memory beside the board itself. It was made for a second window, and was kept for the
// rest of the session although that window is long closed. KiCad has everything then, and makes a new one from its own state when one is needed.
//
// Unless something of the other window never reached KiCad: then the document is the only place that has it. So nothing is believed here:
//   - That a change was handed to KiCad doesn't mean that KiCad has it. It leaves out an item it can't read, with a line in the console, and what
//     the binding keeps as "KiCad's" is written before KiCad does it. Each item that ever came from outside is read back from KiCad and compared.
//   - Nobody else is there: by the windows' locks (window-stand.ts), not by silence.
//   - In doubt the document stays, as before this.
import {
  driftDocDelta,
  fileToDoc,
  isEmptyKicadDelta,
  kicadItemsMap,
  nodeToItems,
  unwrapWireNode,
  Y_KDOC_COMMENTS,
  Y_KDOC_LAYOUT,
  yToItemUnchecked,
  type KicadItem,
  type Slot,
} from "@pcbjam/shared";
import type * as Y from "yjs";
import { PCB_HEADER_HEADS } from "./header-sync";
import { inSlices } from "./is1-late-document";
import { keptChildren } from "./is1-kept-children";

/**
 * Nobody else, no message and no question for so long. A window that is loaded again is at the board only once it has the board's file: with a board
 * this large that takes a while, and the document would go and be made anew each time.
 */
export const QUIET_MS = 60_000;
/** After a document that had to stay: looked at again. */
export const AGAIN_MS = 60_000;
export const LOOK_MS = 2_000;

/** What of a document didn't come from this window's KiCad. */
export interface FromOutside {
  /** The top-level items another window's change was handed to KiCad for, deleted ones too. */
  readonly roots: ReadonlySet<string>;
  /** Something came that can't be named, or couldn't be shown: the document may be the only place that has it. */
  readonly unsure: string | null;
}

const NOT_SENT = (k: string) => !PCB_HEADER_HEADS.has(k) && !["version", "generator", "generator_version", "net"].includes(k);
const heads = (layout: readonly Slot[], which: (k: string) => boolean): string => JSON.stringify(layout.filter((s) => "k" in s && which(s.k)));

/**
 * Notes when another window changes a part of the board's file that isn't sent to KiCad while it is open (embedded files, for one).
 * `opened`: for a document that was another window's, the file's layout as it is here.
 */
export function watchLayout(doc: Y.Doc, opened?: readonly Slot[]): { foreign(): boolean; stop(): void } {
  const layout = doc.getArray<Slot>(Y_KDOC_LAYOUT);
  let foreign = !!opened && heads(opened, NOT_SENT) !== heads(layout.toArray(), NOT_SENT);
  const look = (ev: Y.YArrayEvent<Slot>, t: Y.Transaction) => {
    if (t.local || foreign) return;
    for (const x of [...ev.changes.added, ...ev.changes.deleted])
      for (const s of x.content.getContent() as Slot[]) if (s && typeof s === "object" && "k" in s && NOT_SENT(s.k)) foreign = true;
  };
  layout.observe(look);
  return { foreign: () => foreign, stop: () => layout.unobserve(look) };
}

export interface KicadReads {
  /** One item as KiCad would write it now; "": it has none of that number. */
  item(uuid: string): string;
  /** KiCad's header; null: it doesn't say. */
  header(): string | null;
}

/**
 * Why the document has to stay: something in it isn't in KiCad, as far as can be told. null: KiCad has all of it. In slices; `clock.stopped`:
 * KiCad works, or something changed: it can't be told now ("busy").
 */
export async function onlyInDocument(doc: Y.Doc, outside: FromOutside, foreignLayout: boolean, kicad: KicadReads, clock: { now(): number; turn(): Promise<void>; stopped(): boolean }): Promise<string | null> {
  if (outside.unsure) return outside.unsure;
  // Changes that arrived and wait for an earlier one that didn't: in no item yet, so nobody noted them.
  const { pendingStructs, pendingDs } = doc.store as { pendingStructs: unknown; pendingDs: unknown };
  if (pendingStructs || pendingDs) return "a change of another window's waits for one that hasn't come";
  if (foreignLayout) return "another window changed a part of the file that KiCad isn't told of";
  // Comments have a document of their own; those of an old file can still be in this one.
  if ([...doc.getMap(Y_KDOC_COMMENTS).keys()].some((k) => !k.startsWith("~"))) return "it has comments";
  const header = kicad.header(), live = (k: string) => PCB_HEADER_HEADS.has(k);
  if (!header || heads(fileToDoc(header).layout, live) !== heads(doc.getArray<Slot>(Y_KDOC_LAYOUT).toArray(), live)) return "its title block or settings aren't KiCad's";
  const items = kicadItemsMap(doc), inside = keptChildren(doc).inDoc();
  const parentOf = (id: string) => (items.get(id)?.get("parent") as string | null | undefined) ?? null;
  const ids = [...outside.roots];
  const done = new Set<string>();
  let why: string | null = null, at = 0;
  await inSlices(() => {
    if (why || at >= ids.length) return true;
    if (clock.stopped()) return true; // before KiCad is asked anything
    let id = ids[at]!;
    // Put into another one meanwhile: that one is looked at.
    for (let up = parentOf(id), n = 0; up !== null && n < 50; up = parentOf(id), n++) id = up;
    at++;
    if (done.has(id)) return false;
    done.add(id);
    const text = kicad.item(id);
    if (!items.has(id)) {
      if (text) why = `${id} was deleted in another window, and KiCad still has it`;
      return false;
    }
    if (!text) return (why = `KiCad doesn't have ${id}`), true;
    const ours: Record<string, KicadItem> = {};
    for (const stack = [id]; stack.length; ) {
      const x = stack.pop()!, ym = items.get(x);
      if (!ym || x in ours) continue;
      ours[x] = yToItemUnchecked(ym);
      stack.push(...inside(x));
    }
    const theirs = nodeToItems(unwrapWireNode(text));
    if (theirs.uuid !== id || !isEmptyKicadDelta(driftDocDelta({ items: ours }, { items: theirs.items }))) why = `KiCad has ${id} otherwise`;
    return false;
  }, clock);
  return why ?? (at >= ids.length && !clock.stopped() ? null : "busy");
}

export interface ReleaseDeps {
  /** There is a document that may go: this window has the seat, and nothing here needs it. */
  may(): boolean;
  others(): Promise<boolean>;
  /** Counts messages, questions and changes from outside; null: a window is there whose going nobody would notice. */
  words(): number | null;
  busy(): boolean;
  /** `onlyInDocument` */
  keeps(changed: () => boolean): Promise<string | null>;
  /** The document goes. Nothing awaited: called without a turn for the page since the last look. */
  drop(): void;
  now(): number;
  wait(ms: number): Promise<void>;
  log(m: string): void;
}

export interface ReleaseTimes { quiet: number; again: number; look: number }
export const TIMES: ReleaseTimes = { quiet: QUIET_MS, again: AGAIN_MS, look: LOOK_MS };
/** Shorter in the browser tests (localStorage "is1-ecad-release-ms"), which don't wait a minute. */
export function releaseTimes(): ReleaseTimes {
  try {
    const quiet = Number(globalThis.localStorage?.getItem("is1-ecad-release-ms"));
    if (quiet >= 1000) return { ...TIMES, quiet, look: Math.min(LOOK_MS, quiet / 3) };
  } catch {
    /* a browser that keeps nothing */
  }
  return TIMES;
}

/** Looked at every `look` ms. */
export function releaseWatch(d: ReleaseDeps, times: ReleaseTimes = TIMES): { look(): Promise<void> } {
  let since: number | null = null, words: number | null = null;
  let notBefore = 0, looking = false, said = "";
  let last: number | null = null;
  const over = () => void (since = null);
  const look = async () => {
    // KiCad held the page, or it was in the background: messages can lie here unread. They come first.
    if (last !== null && d.now() - last > 3 * times.look) await d.wait(Math.min(1000, times.quiet / 2));
    last = d.now();
    const from = d.words();
    if (!d.may() || from === null || d.now() < notBefore) return over();
    if (await d.others()) return over();
    if (since === null || words !== from) {
      since = d.now();
      words = from;
      return;
    }
    if (d.now() - since < times.quiet || d.busy()) return;
    const changed = () => d.words() !== from || !d.may();
    const why = await d.keeps(() => changed() || d.busy());
    if (why === "busy") return;
    if (why) {
      notBefore = d.now() + times.again;
      over();
      if (why !== said) d.log(`[collab] no other window is there, and the shared document stays: ${(said = why)}`);
      return;
    }
    if (await d.others()) return over();
    // From here without a turn for the page. A window that comes now holds its lock already, or asks at the door afterwards: it gets a new document.
    if (changed()) return over();
    if (d.busy()) return;
    since = null;
    d.drop();
  };
  return {
    async look() {
      if (looking) return;
      looking = true;
      try {
        await look();
      } catch (e) {
        over();
        notBefore = d.now() + times.again;
        d.log(`[collab] whether the shared document can go couldn't be told: ${String(e)}`);
      } finally {
        looking = false;
      }
    },
  };
}
