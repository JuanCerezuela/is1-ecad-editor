// iS1 ECAD Editor: which document the agent's reads use (agent-tools.ts). Copied to
// web/standalone/src/lib/agent-read-doc.ts by scripts/is1-ecad/rebrand.py. No imports: the
// document type and the file access come from the caller (unit test: agent-read-doc.test.ts).
//
// The reads go through the shared document of the board or of the sheet on screen. A writer's
// session fills it from KiCad; a read-only view (Open read-only, a reader, mode=view) leaves it
// empty, while KiCad shows the file it loaded. There the file stands in: the same items, ids and
// layout (PCBJam's fileToDoc and docToY build it), so find_components, component, nets,
// read_items, select and highlight answer in a view as they do while editing. Nothing changes in a
// read-only view, so the file is what KiCad shows; a new file (another sheet, a reload) is read again.

export interface ReadDocDeps<D> {
  /** A read-only session (window.__is1EcadReadOnly, set by WasmTool): only there the file stands in. */
  readOnly: boolean;
  /** The shared document (window.__pcbjamCollabDoc), or null. */
  shared: D | null;
  /** Items in a document. */
  items(doc: D): number;
  /** The editor file system's path of what is on screen (the board, or the sheet shown), or null. */
  shownFile(): string | null;
  /** A file's text and a stamp that changes with it (time, size), or null when it can't be read. */
  readFile(path: string): { text: string; stamp: string } | null;
  /** A document built from a file's text. */
  build(text: string): D;
}

export interface ReadDoc<D> {
  doc: D;
  /** Where the items come from: "shared" (the live document), "file" (KiCad's file of what is on screen). */
  from: "shared" | "file";
  file?: string;
}

/** A chooser with its own cache of the last file's document. */
export function readDocChooser<D>(): (deps: ReadDocDeps<D>) => ReadDoc<D> | null {
  let cache: { key: string; doc: D } | null = null;
  return (deps) => {
    const shared = deps.shared;
    // Editing: always the shared document (a sheet still loading, or an empty one, is not read-only).
    if (!deps.readOnly) return shared ? { doc: shared, from: "shared" } : null;
    if (shared && deps.items(shared) > 0) return { doc: shared, from: "shared" };
    const path = deps.shownFile();
    const f = path ? deps.readFile(path) : null;
    if (!path || !f) return shared ? { doc: shared, from: "shared" } : null;
    const key = `${path}\u0000${f.stamp}\u0000${f.text.length}`;
    if (cache?.key !== key) cache = { key, doc: deps.build(f.text) };
    return { doc: cache.doc, from: "file", file: path };
  };
}

/**
 * Why the agent may not change the design here, or null when it may: a read-only session (Open
 * read-only, a reader, mode=view, someone else's check-out) changes nothing, whichever document its
 * reads come from. Its shared document is empty there (or, while the file can't be read yet, the
 * only document there is): a change made into it would show in the editor and could never be saved.
 */
export function changeRefusal(readOnly: boolean): string | null {
  return readOnly ? "This is a read-only view: nothing can be changed here. Open the design to edit it (check it out) and ask again" : null;
}

/**
 * Whether a call waits for the shared document before it runs (agent-tools.ts editorSettled: at
 * most 30 s, for a call that comes while the editor is still loading). Import non-KiCad project
 * runs in an editor booted WITHOUT a file: it makes the design, there is no document to wait for,
 * and none ever comes there, so every import began with half a minute of nothing.
 * `own`: the page asks by itself, nobody waits for the answer. The page's guide asks for the stackup as soon as a board with a USB pair is
 * open: with the wait, the document of a large board was made for that alone, and the page stood still for 2.5 s right after "ready" (KiCad's
 * Jetson demo board). KiCad answers it from the board as this window shows it. The Agent's question waits: another window can hold a change of
 * the stackup that isn't saved, and it comes here with the document.
 */
export function waitsForDocument(tool: string, own = false): boolean {
  return tool !== "ecad_import_project" && tool !== "ecad_import_altium" && !(own && tool === "ecad_board_stackup");
}

// ------------------------------------------------------------------------- reading a document field by field
//
// Components, pins and nets straight from the document's items, without rendering an item to KiCad's text and parsing
// it: KiCad's Jetson demo board has 376,771 items, 93 % of them inside its 1,125 footprints, and one question for the
// nets, which parsed all footprints and kept them, took the tab's last memory. Here one item is read at a time and
// nothing is kept but the answer. A field or pin with a uuid is an item of its own; without one it is in the body.

export type DocSlot = { atom: string } | { k: string; v: DocSlot[] } | { item: string };
/** A document's items, each read when it is asked for. */
export interface DocItems {
  /** The ids of these types, sorted. */
  ids(types: string[]): string[];
  /** The items of one type, children too, one after the other in the document's order. */
  each(type: string): Iterable<string>;
  type(id: string): string | undefined;
  parent(id: string): string | null;
  body(id: string): DocSlot[];
}
export interface Pin { number: string; name?: string; net?: string }
/** A symbol or footprint without its pins. */
export interface Part {
  id: string; ref: string; value: string; footprint: string; lib: string;
  fields: Record<string, string>; x: number; y: number; rotation: number;
  layer?: string; unit?: number;
}

const text = (atom: string | undefined): string => (atom === undefined ? "" : atom.length >= 2 && atom.startsWith('"') && atom.endsWith('"') ? atom.slice(1, -1) : atom);
const number = (atom: string | undefined): number => { const v = Number(atom); return Number.isFinite(v) ? v : 0; };
const atoms = (slots: DocSlot[] | undefined): string[] => (slots ?? []).flatMap((s) => ("atom" in s ? [s.atom] : []));
const fieldOf = (slots: DocSlot[], k: string): DocSlot[] | undefined => { for (const s of slots) if ("k" in s && s.k === k) return s.v; return undefined; };

/** Every child of this kind, in the body or an item of its own. */
function* childrenOf(items: DocItems, body: DocSlot[], kind: string): Generator<DocSlot[]> {
  for (const s of body) {
    if ("k" in s) { if (s.k === kind) yield s.v; }
    else if ("item" in s && items.type(s.item) === kind) yield items.body(s.item);
  }
}

export function partOf(items: DocItems, id: string): Part | null {
  const type = items.type(id);
  if (type !== "symbol" && type !== "footprint") return null;
  const body = items.body(id), fields: Record<string, string> = {};
  for (const p of childrenOf(items, body, "property")) { const a = atoms(p); fields[text(a[0])] = text(a[1]); }
  const at = atoms(fieldOf(body, "at")), own = text(atoms(body)[0]), isFp = type === "footprint";
  const unit = fieldOf(body, "unit");
  return {
    id,
    ref: fields.Reference ?? "",
    value: fields.Value ?? "",
    footprint: isFp ? own : fields.Footprint ?? "",
    lib: isFp ? own : text(atoms(fieldOf(body, "lib_id"))[0]),
    fields,
    x: number(at[0]), y: number(at[1]), rotation: number(at[2]),
    ...(isFp ? { layer: text(atoms(fieldOf(body, "layer"))[0]) } : {}),
    ...(unit ? { unit: number(atoms(unit)[0]) } : {}),
  };
}

/** The document's components, one after the other (power symbols and parts without a reference aren't any). */
export function* partsOf(items: DocItems): Generator<Part> {
  for (const id of items.ids(["symbol", "footprint"])) {
    const p = partOf(items, id);
    if (p && p.ref && !p.ref.startsWith("#")) yield p;
  }
}

/** Older files number their nets, `(net 3 "GND")` or `(net 3)`; KiCad 10 writes `(net "GND")`. */
function netOf(body: DocSlot[], table: Map<string, string>): string {
  const a = atoms(fieldOf(body, "net"));
  if (!a.length) return "";
  if (a.length > 1) return text(a[1]);
  return table.get(text(a[0])) ?? text(a[0]);
}
const padOf = (body: DocSlot[], table: Map<string, string>): Pin => {
  const name = text(atoms(fieldOf(body, "pinfunction"))[0]), net = netOf(body, table);
  return { number: text(atoms(body)[0]), ...(name ? { name } : {}), ...(net ? { net } : {}) };
};
/** One component's pins, on a board with their nets. */
export function pinsOf(items: DocItems, id: string, table: Map<string, string>): Pin[] {
  const body = items.body(id);
  if (items.type(id) === "footprint") return [...childrenOf(items, body, "pad")].map((p) => padOf(p, table));
  return [...childrenOf(items, body, "pin")].map((p) => ({ number: text(atoms(p)[0]) }));
}

/** The board's nets with how many pads each has. Reads the pads alone, no footprint. */
export function netPads(items: DocItems, table: Map<string, string>): Map<string, number> {
  const nets = new Map<string, number>();
  for (const id of items.each("pad")) {
    const net = netOf(items.body(id), table);
    if (net) nets.set(net, (nets.get(net) ?? 0) + 1);
  }
  for (const name of table.values()) if (name && !nets.has(name)) nets.set(name, 0);
  return nets;
}
const byName = new Intl.Collator("en", { numeric: true }).compare;
/** The pads on one net as REF.PAD (function), in order; only their footprints' references are read. */
export function netMembers(items: DocItems, table: Map<string, string>, net: string): string[] {
  const refs = new Map<string, string>(), out: string[] = [];
  for (const id of items.each("pad")) {
    const pad = padOf(items.body(id), table);
    if (pad.net !== net) continue;
    const of = items.parent(id) ?? "";
    if (!refs.has(of)) refs.set(of, refOf(items, of) || "(no reference)");
    out.push(`${refs.get(of)}.${pad.number}${pad.name ? ` (${pad.name})` : ""}`);
  }
  return out.sort(byName);
}

function refOf(items: DocItems, id: string): string {
  let ref = "";
  for (const p of childrenOf(items, items.body(id), "property")) { const a = atoms(p); if (text(a[0]) === "Reference") ref = text(a[1]); }
  return ref;
}
/** The ids of the components with these references, in the order asked (a symbol's units each), and which aren't here. */
/**
 * "U40A" is unit 1 of U40: so KiCad shows a part drawn in several units, and so its engine names it, while the files and the document say "U40"
 * and the unit beside it. Also with KiCad's other ways of writing it (".A", "-A", "_A", ".1", "-1", "_1"). Null: no such name.
 */
export function unitName(ref: string): { ref: string; unit: number } | null {
  const m = /^(.*\d)(?:[._-]?([A-Z]{1,2})|[._-](\d{1,3}))$/.exec(ref);
  if (!m) return null;
  return { ref: m[1]!, unit: m[2] ? [...m[2]].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) : Number(m[3]) };
}
/** The part's own name for one that KiCad's engine gave with this unit. `known`: names there are, for a part can be called "R1A" itself. */
export function partName(ref: string, unit: number, known: ReadonlySet<string>): string {
  const u = known.has(ref) ? null : unitName(ref);
  return u && u.unit === unit ? u.ref : ref;
}

/** The items of these references, in their order: every unit of "U40", the one unit of "U40A"; on a board its footprint for both. */
export function idsOfRefs(items: DocItems, refs: string[]): { ids: string[]; missing: string[] } {
  const wanted = new Set(refs.filter((r) => r && !r.startsWith("#"))), known = new Map<string, string[]>();
  const units = new Map<string, string[]>(); // the names with a unit that could be meant, by their part
  for (const r of wanted) { const u = unitName(r); if (u) units.set(u.ref, [...(units.get(u.ref) ?? []), r]); }
  const one = new Map<string, string[]>();
  if (wanted.size) for (const id of items.ids(["symbol", "footprint"])) {
    const ref = refOf(items, id);
    if (wanted.has(ref)) known.set(ref, [...(known.get(ref) ?? []), id]);
    for (const r of units.get(ref) ?? []) if (items.type(id) === "footprint" || unitName(r)!.unit === (partOf(items, id)?.unit ?? 1)) one.set(r, [...(one.get(r) ?? []), id]);
  }
  for (const [r, ids] of one) if (!known.has(r)) known.set(r, ids); // a part that is called so itself goes first
  return { ids: refs.flatMap((r) => known.get(r) ?? []), missing: refs.filter((r) => !known.has(r)) };
}

// ------------------------------------------------------------------------- a big board's file, read in pieces
//
// A read-only view has no shared document: the file stands in, and building a document from KiCad's Jetson demo board
// (85 MB) needs more memory than the tab has. Here the file stays where it is, in the editor's memory file system: one
// pass finds where each item begins, and an item's text is read and parsed when it is asked for.

export type Node = string | Node[];
/** A file read by position; the bytes are the caller's own copy. */
export interface FilePieces { size: number; read(at: number, length: number): Uint8Array }

const PIECE = 1 << 20;
/** Fields of the file kept: the nets and the copper layers. The rest of its head is KiCad's to answer. */
const HEADS = new Set(["net", "layers"]);

export class BoardFile implements DocItems {
  /** The file's own fields that the reads need. */
  readonly layout: DocSlot[] = [];
  private forms = new Map<string, { type: string; at: number; length: number }>();
  /** The form read last, with what is inside it: a footprint and its pads are asked for one after the other. */
  private open: { id: string; node: Node[]; items: Map<string, { type: string; parent: string | null; body: DocSlot[]; node: Node[] }> } | null = null;
  /** Which form a child is in, for those once looked for. */
  private inside = new Map<string, string | null>();

  /** `parse`: KiCad's text to nested lists (one form). */
  constructor(private file: FilePieces, private parse: (text: string) => Node[]) {
    this.index();
  }
  /** Top-level items. */
  get size() { return this.forms.size; }

  private index() {
    const fields: { at: number; length: number }[] = [];
    let depth = 0, quoted = false, escaped = false;
    let start = 0, type = "", typing = false, id: string | null = null;
    // The beginning of a child of a form, as far as it can be "uuid …"; null: it isn't.
    let probe: string | null = null;
    for (let at = 0; at < this.file.size; ) {
      const bytes = this.file.read(at, PIECE);
      if (!bytes.length) break;
      for (let i = 0; i < bytes.length; i++) {
        const c = bytes[i]!;
        if (probe !== null && c !== 40 && c !== 41) {
          probe += String.fromCharCode(c);
          if (probe.length > 80 || !"uuid".startsWith(probe.slice(0, 4))) probe = null;
        }
        if (quoted) {
          if (escaped) escaped = false;
          else if (c === 92) escaped = true;
          else if (c === 34) quoted = false;
          continue;
        }
        if (c === 34) { quoted = true; typing = false; }
        else if (c === 40) {
          depth++;
          typing = false;
          probe = depth === 3 ? "" : null;
          if (depth === 2) { start = at + i; type = ""; typing = true; id = null; }
        } else if (c === 41) {
          if (depth === 3 && probe !== null && id === null) id = /^uuid\s+"?([^"\s]+)/.exec(probe)?.[1] ?? null;
          probe = null;
          typing = false;
          if (depth === 2) {
            const form = { at: start, length: at + i + 1 - start };
            // A uuid used twice: the first is the item, as in a document.
            if (id !== null && !this.forms.has(id)) this.forms.set(id, { type, ...form });
            else if (id === null && HEADS.has(type)) fields.push(form);
          }
          depth--;
        } else if (typing) {
          if (c <= 32) typing = type === "";
          else type += String.fromCharCode(c);
        }
      }
      at += bytes.length;
    }
    if (depth !== 0 || quoted) throw new Error("The board's file isn't complete: it can't be read");
    for (const f of fields) this.layout.push(...slotsOf([this.formAt(f)], null, new Map()));
  }

  private formAt(f: { at: number; length: number }): Node[] {
    return this.parse(new TextDecoder().decode(this.file.read(f.at, f.length)));
  }
  /** The form an item is in, read and taken apart; the one before is let go. */
  private form(id: string) {
    if (this.open?.items.has(id)) return this.open;
    const of = this.forms.has(id) ? id : this.formOf(id);
    const f = of === null ? undefined : this.forms.get(of);
    if (of === null || !f) return null;
    const node = this.formAt(f), items = new Map<string, { type: string; parent: string | null; body: DocSlot[]; node: Node[] }>();
    slotsOf([node], null, items);
    return (this.open = { id: of, node, items });
  }
  /** A pad or a text by its id: the file is searched for it, once. */
  private formOf(id: string): string | null {
    const known = this.inside.get(id);
    if (known !== undefined) return known;
    const found = /^[\w-]{8,64}$/.test(id) ? this.search(`(uuid "${id}")`) ?? this.search(`(uuid ${id})`) : null;
    let form: string | null = null;
    if (found !== null) for (const [key, f] of this.forms) if (found >= f.at && found < f.at + f.length) { form = key; break; }
    this.inside.set(id, form);
    return form;
  }
  private search(text: string): number | null {
    const latin = new TextDecoder("latin1");
    for (let at = 0; at < this.file.size; at += PIECE) {
      // A little of the next piece, for one that lies across the end.
      const i = latin.decode(this.file.read(at, PIECE + text.length)).indexOf(text);
      if (i >= 0) return at + i;
    }
    return null;
  }

  ids(types: string[]) { return [...this.forms].filter(([, f]) => types.includes(f.type)).map(([id]) => id).sort(); }
  /** The top-level items of these types (none given: all), sorted by id. */
  top(types: string[]) { return [...this.forms].filter(([, f]) => !types.length || types.includes(f.type)).map(([id, f]) => ({ id, type: f.type })).sort((x, y) => (x.id < y.id ? -1 : 1)); }
  *each(type: string) {
    for (const [id, f] of this.forms) {
      if (f.type === type) yield id;
      // Pads and fields are in footprints only.
      if (f.type !== "footprint") continue;
      const form = this.form(id)!;
      for (const [child, x] of form.items) if (child !== id && x.type === type) yield child;
    }
  }
  type(id: string) { return this.forms.get(id)?.type ?? this.form(id)?.items.get(id)?.type; }
  parent(id: string) { return this.forms.has(id) ? null : this.form(id)?.items.get(id)?.parent ?? null; }
  body(id: string) { return this.form(id)?.items.get(id)?.body ?? []; }
  /** An item as nested lists, its children inside. */
  node(id: string): Node[] | null { return this.form(id)?.items.get(id)?.node ?? null; }
}

/** Nested lists as a document keeps them: a list with a uuid of its own is an item, the rest stays in the body. */
function slotsOf(nodes: Node[], parent: string | null, items: Map<string, { type: string; parent: string | null; body: DocSlot[]; node: Node[] }>): DocSlot[] {
  return nodes.map((n): DocSlot => {
    if (typeof n === "string") return { atom: n };
    const own = n.find((x): x is Node[] => Array.isArray(x) && x[0] === "uuid"), id = own ? text(own[1] as string | undefined) : "";
    if (!id || items.has(id)) return { k: String(n[0]), v: slotsOf(n.slice(1), parent, items) };
    const item = { type: String(n[0]), parent, body: [] as DocSlot[], node: n };
    items.set(id, item);
    item.body = slotsOf(n.slice(1), id, items);
    return { item: id };
  });
}
