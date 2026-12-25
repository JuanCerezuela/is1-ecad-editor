// iS1 ECAD Editor: which items of a shared document are inside which, kept from edit to edit. Copied to
// web/standalone/src/wasm/collab/is1-kept-children.ts by scripts/is1-ecad/rebrand.py; patches/pcbjam/0023 has the calls.
//
// Before, every edit read the whole document four times (twice more in every other window) to find what is inside the one
// footprint that was moved: about a second of each edit on KiCad's Jetson demo board (376,771 items).
//
// A wrong answer here loses or brings back somebody's pad, so nothing is ever believed that can't be checked:
//   - What is kept says only who may be inside whom, never less than there is. Each answer is looked up in the document (or in
//     what KiCad last had) before it is given: something deleted or moved elsewhere since is simply not in it.
//   - So the one thing that could go wrong is an item missing from it. It hears every transaction of the document before anybody
//     else does, whoever made it (KiCad, another window, undo, the slices a document is made in), and knows the state of the
//     document it has heard up to. Is the document in another state, or a transaction not told yet, everything is read again.
import type * as Y from "yjs";
import { kicadItemsMap, yToItemUnchecked, type KicadItem, type KicadYItems } from "@pcbjam/shared";

const parentIn = (ym: Y.Map<unknown> | undefined): string | null => (ym?.get("parent") as string | null | undefined) ?? null;

export class KeptChildren {
  /** Who is or was inside whom, in the document or in KiCad. */
  private readonly kids = new Map<string, Set<string>>();
  private readonly items: KicadYItems;
  /** The state of the document everything is known of; -1: not read yet, or something was missed. */
  private known = -1;
  /** Transactions whose changes are (partly) in the document and not told yet. */
  private readonly untold = new Set<Y.Transaction>();
  /** How often the whole document was read (tests). */
  reads = 0;

  constructor(private readonly doc: Y.Doc) {
    this.items = kicadItemsMap(doc);
    if (this.state() === 0) this.known = 0;
    doc.on("beforeTransaction", (t: Y.Transaction) => {
      if (this.untold.size === 0 && this.state() !== this.known) this.known = -1;
      this.untold.add(t);
    });
    // Before any observer: they ask for children.
    doc.on("beforeObserverCalls", (t: Y.Transaction) => {
      t.changed.forEach((keys, type) => {
        if ((type as unknown) === this.items) {
          for (const uuid of keys) if (uuid !== null) this.note(uuid, parentIn(this.items.get(uuid)));
        } else if (keys.has("parent") && (type.parent as unknown) === this.items) {
          const uuid = type._item!.parentSub!;
          this.note(uuid, parentIn(this.items.get(uuid)));
        }
      });
      this.untold.delete(t);
      if (this.known !== -1 && this.untold.size === 0) this.known = this.state();
    });
  }

  /** `uuid` is inside `parent`, in the document or in KiCad. */
  note(uuid: string, parent: string | null): void {
    if (parent === null) return;
    const kids = this.kids.get(parent);
    if (kids) kids.add(uuid);
    else this.kids.set(parent, new Set([uuid]));
  }

  /** Everything the document has is known. */
  whole(): boolean {
    return this.untold.size === 0 && this.known === this.state();
  }

  /** Who is inside an item in the document as it is now. For the moment, before the document changes again. */
  inDoc(): (uuid: string) => string[] {
    if (!this.whole()) {
      this.reads++;
      this.items.forEach((ym, uuid) => this.note(uuid, parentIn(ym)));
      // Within a transaction more can follow that isn't told yet: then it is read again the next time.
      this.known = this.untold.size === 0 ? this.state() : -1;
    }
    return (parent) => this.those(parent, (uuid) => parentIn(this.items.get(uuid)) === parent);
  }

  /** Who is inside an item in `view`, whose items were all noted. */
  inView(view: Record<string, KicadItem>): (uuid: string) => string[] {
    return (parent) => this.those(parent, (uuid) => view[uuid]?.parent === parent);
  }

  private those(parent: string, is: (uuid: string) => boolean): string[] {
    const out: string[] = [];
    for (const uuid of this.kids.get(parent) ?? []) if (is(uuid)) out.push(uuid);
    return out;
  }

  /** How much was ever written into the document, by everyone: it only grows, and any new item or new parent makes it grow. */
  private state(): number {
    let sum = 0;
    this.doc.store.clients.forEach((structs) => {
      const last = structs[structs.length - 1];
      if (last) sum += last.id.clock + last.length;
    });
    return sum;
  }
}

const kept = new WeakMap<Y.Doc, KeptChildren>();

/** One for a document, from the first who asks on. Asked for while the document is empty, it never has to read it. */
export function keptChildren(doc: Y.Doc): KeptChildren {
  let it = kept.get(doc);
  if (!it) kept.set(doc, (it = new KeptChildren(doc)));
  return it;
}

/** The document's items as a plain record has them, each read when it is asked for. For the moment, too. */
export function liveItems(items: KicadYItems): Record<string, KicadItem> {
  const read = (uuid: string | symbol): KicadItem | undefined => {
    const ym = typeof uuid === "string" ? items.get(uuid) : undefined;
    if (!ym) return undefined;
    let body: KicadItem["body"] | undefined;
    return {
      type: (ym.get("type") as string) ?? "",
      parent: parentIn(ym),
      get body() {
        return (body ??= yToItemUnchecked(ym).body);
      },
    };
  };
  return new Proxy({} as Record<string, KicadItem>, {
    get: (_, uuid) => read(uuid),
    has: (_, uuid) => typeof uuid === "string" && items.has(uuid),
    // Nobody should go through all of them for one edit; who does gets them all.
    ownKeys: () => [...items.keys()],
    getOwnPropertyDescriptor: (_, uuid) => {
      const value = read(uuid);
      return value && { value, enumerable: true, configurable: true };
    },
  });
}
