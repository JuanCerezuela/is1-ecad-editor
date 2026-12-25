// iS1 ECAD Editor: a board's shared document from KiCad's own state, in slices (late-document.ts says when and why).
// Copied to web/standalone/src/wasm/collab/is1-late-board.ts by scripts/is1-ecad/rebrand.py.
//
// Before, the board's file was parsed and written into the document, then KiCad's text of every item was compared with it
// and written over it. Now KiCad's text is written, once. The header comes from the file in the editor's memory, with what
// KiCad has now (title block, Board Setup, format version) over it: a change not saved yet is in it.
import * as Y from "yjs";
import {
  fileToDoc,
  finishSeedInY,
  kicadItemsMap,
  parseItemsWireDelta,
  parseSexpr,
  rekeyCollidingChildren,
  seedItemsToY,
  nodeToItems,
  unwrapWireNode,
  type KicadDoc,
  type KicadItem,
  type SNode,
  type Slot,
} from "@pcbjam/shared";
import { cwarn } from "./debug";
import { PCB_HEADER_HEADS, withHeads } from "./header-sync";
import { AgainError, inSlices } from "./is1-late-document";
import { keptChildren } from "./is1-kept-children";

export interface BoardSeed {
  doc: Y.Doc;
  /** KiCad's items as the document holds them: what its next report is compared with. */
  view: Record<string, KicadItem>;
  /** The document without its items: the baseline of the header's sync. */
  layout: KicadDoc;
  /** Two different items of KiCad's have this number: the document has the last of them only, and is for this window alone. */
  twice: string | null;
}

/** Two items by one number that KiCad and the document could take for each other. Opening the board again doesn't help. */
export class MixedUpError extends Error {
  readonly lasting = true;
  constructor(readonly uuid: string, readonly one: string, readonly other: string) {
    super(`two different items of the board have the same number (${uuid}: ${one} and ${other}), so what the agent changes could hit the wrong one. Delete one of the two and draw it again`);
  }
}

/** KiCad's text of a teardrop: a zone that says so (pcb_io_kicad_sexpr.cpp leaves its uuid and its name out). */
export function isTeardrop(sexpr: string): boolean {
  if (!sexpr.includes("(teardrop")) return false;
  const lists = (n: unknown): SNode[][] => (Array.isArray(n) ? (n.filter(Array.isArray) as SNode[][]) : []);
  const is = (n: SNode[], head: string) => n[0] === head;
  const forms = lists(parseSexpr(sexpr)).flatMap((f) => (is(f, "zone") ? [f] : lists(f).filter((c) => is(c, "zone"))));
  return forms.length === 1 && lists(forms[0]).filter((c) => is(c, "attr")).some((c) => lists(c).some((x) => is(x, "teardrop")));
}

export interface SeedClock { now(): number; turn(): Promise<void>; stopped(): boolean; wait?(ms: number): Promise<void> }

/** KiCad's items a portion at a time (the engine's is1PcbSnapshotStart and is1PcbSnapshotNext; an older engine has them in one piece). */
export interface ItemSteps {
  /** The next ones; `evenSo`: also what is in the user's hand just now. */
  next(evenSo: boolean): { added: { sexpr: string; parent: string | null }[]; done: boolean; wait: boolean };
}
/** KiCad has loaded another board, or this one again, while its items were read: nothing of it can be used. */
const gone = () => new AgainError("KiCad has loaded the board again meanwhile");
/** KiCad is in the middle of something, or items are in the user's hand: so long that is waited for, then they are read as they are. What becomes of them is reported. */
const HAND_MS = 5000;
const WAIT_MS = 60;
type StepsModule = { is1PcbSnapshotStart?(): string; is1PcbSnapshotNext?(ms: number, evenSo: boolean): string };
/** About so long KiCad writes at a time: a frame is 16 ms. One item is written whole. */
const PORTION_MS = 8;
/** KiCad's snapshot in steps, begun; null: this engine can't. Throws AgainError when KiCad can't be asked now. */
export function stepsOf(mod: StepsModule): ItemSteps | null {
  if (!mod.is1PcbSnapshotStart || !mod.is1PcbSnapshotNext) return null;
  const s = JSON.parse(mod.is1PcbSnapshotStart()) as { items?: number; busy?: boolean; error?: string };
  if (s.busy) throw new AgainError("KiCad is in the middle of something");
  if (typeof s.items !== "number") throw new Error(s.error ?? "KiCad gave no answer");
  return {
    next(evenSo) {
      const n = JSON.parse(mod.is1PcbSnapshotNext!(PORTION_MS, evenSo)) as { added?: { sexpr: string; parent: string | null }[]; done?: boolean; wait?: boolean; gone?: boolean };
      if (n.gone) throw gone();
      return { added: n.added ?? [], done: n.done === true, wait: n.wait === true };
    },
  };
}

/** The heads KiCad's header text has beside those the live sync takes. */
const FROM_KICAD = new Set([...PCB_HEADER_HEADS, "version", "generator"]);

/** The file's layout with KiCad's header over it, and no net table: KiCad 10's items name their nets themselves. */
export function layoutNow(file: KicadDoc, header: string | null): KicadDoc {
  if (!header) return file;
  const kicad = fileToDoc(header);
  const now = withHeads(file, kicad, FROM_KICAD);
  // The version stands first: a parser reads what follows by it.
  const isVersion = (s: Slot) => "k" in s && s.k === "version";
  const layout = now.layout.filter((s) => !("k" in s && s.k === "net"));
  return { ...now, layout: [...layout.filter(isVersion), ...layout.filter((s) => !isVersion(s))] };
}

const AT_ONCE = 500;

/** `null`: stopped meanwhile. Throws when KiCad's snapshot can't be read. */
export async function seedBoard(snapshot: string | ItemSteps, layout: KicadDoc, clock: SeedClock): Promise<BoardSeed | null> {
  const steps = typeof snapshot === "string" ? null : snapshot;
  let entries = steps ? [] : parseItemsWireDelta(snapshot as string).added;
  snapshot = "";
  let all = !steps;
  /** Since when nothing more came. */
  let waitsFrom: number | null = null, waits = false;
  /** Waited long enough: the rest is read as it is. */
  let evenSo = false;
  const doc = new Y.Doc();
  keptChildren(doc); // from the empty document on: it learns who is inside whom slice by slice, not all at once afterwards
  const view: Record<string, KicadItem> = {};
  const roots: Slot[] = [];
  const ORIGIN = "late-seed";
  let at = 0;
  let twice: string | null = null;
  /** Each root's text: KiCad may hold an item twice, and (a damaged board) two different ones by one number. */
  const texts = new Map<string, string>();
  /** What is in a root, where that is more than itself. */
  const inside = new Map<string, string[]>();
  // A connector of 11,000 items is written in parts; one item is read whole (the largest seen, a zone's fill of 8.8 MB: 0.2 s).
  let writing: [string, KicadItem][] = [];
  const whole = await inSlices(() => {
    if (writing.length) {
      seedItemsToY(doc, writing.splice(0, AT_ONCE), ORIGIN);
      return false;
    }
    if (at >= entries.length) {
      if (all) return true;
      if (waits) return false; // the rest of this slice
      evenSo ||= waitsFrom !== null && clock.now() - waitsFrom > HAND_MS;
      const more = steps!.next(evenSo);
      [entries, at, all] = [more.added as typeof entries, 0, more.done];
      waits = more.wait;
      waitsFrom = more.wait ? (waitsFrom ?? clock.now()) : null;
      return false;
    }
    const w = entries[at]!;
    entries[at++] = undefined as never; // read once: its text can go
    let flat: { uuid: string; items: Record<string, KicadItem> };
    try {
      flat = nodeToItems(unwrapWireNode(w.sexpr), w.parent);
    } catch (err) {
      // A teardrop is no item of the document: KiCad writes it without a number, and each window's KiCad makes its own from
      // the pads and tracks, as it is with the messages between windows, which leave it out as well.
      if (isTeardrop(w.sexpr)) return false;
      // Never without it: another window would take the document as the whole board, delete the item from its own and save.
      cwarn("late seed: an item can't be read", err, w.sexpr.slice(0, 200));
      throw new Error(`an item of the board can't be read (${err instanceof Error ? err.message : String(err)}): ${w.sexpr.slice(0, 80)}`);
    }
    // KiCad finds an item by its number alone. A track and a drawing, or a track and a footprint's pad: deleting the one here could delete
    // the other there. (Pads of two footprints with one number are usual, copied footprints have them: the second gets another here.)
    for (const [id, item] of Object.entries(flat.items)) {
      const old = view[id];
      if (old && (id === flat.uuid ? old.parent !== null || old.type !== item.type : old.parent === null)) throw new MixedUpError(id, old.type, item.type);
    }
    flat = rekeyCollidingChildren(flat, view);
    if (flat.uuid in view) {
      if (texts.get(flat.uuid) === w.sexpr) return false;
      // The last one counts, as in the documents before this one: the agent can work. Never for another window (`twice`), which would
      // delete the other item from its own board and save.
      twice ??= flat.uuid;
      const old = inside.get(flat.uuid) ?? [flat.uuid];
      doc.transact(() => old.forEach((id) => kicadItemsMap(doc).delete(id)), ORIGIN);
      for (const id of old) delete view[id];
      inside.delete(flat.uuid);
    } else roots.push({ item: flat.uuid });
    texts.set(flat.uuid, w.sexpr);
    Object.assign(view, flat.items);
    const ids = Object.keys(flat.items);
    if (ids.length > 1) inside.set(flat.uuid, ids);
    writing = Object.entries(flat.items);
    return false;
  }, { ...clock, turn: async () => {
    await clock.turn();
    if (!waits) return;
    await clock.wait?.(WAIT_MS);
    waits = false;
  } });
  if (!whole) {
    doc.destroy();
    return null;
  }
  finishSeedInY(doc, { root: layout.root, items: layout.items, layout: [...layout.layout, ...roots] }, ORIGIN, crypto.randomUUID());
  return { doc, view, layout, twice };
}
