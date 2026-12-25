// Unit test of agent-read-doc.ts (the module has no imports).
//   node --test --import tsx scripts/is1-ecad/web/agent-read-doc.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { BoardFile, idsOfRefs, netMembers, netPads, partName, partOf, partsOf, pinsOf, readDocChooser, unitName, type DocItems, type DocSlot, type Node, type ReadDocDeps } from "./agent-read-doc.ts";

type Doc = { items: string[]; from?: string };
const SHEET = "/home/pcbjam/projects/3-abc/APP-1.kicad_sch";
const SUB = "/home/pcbjam/projects/3-abc/sub.kicad_sch";

function world(files: Record<string, string>, shared: Doc | null, shown = SHEET, readOnly = true) {
  const reads: string[] = [];
  let builds = 0;
  const deps: ReadDocDeps<Doc> = {
    readOnly,
    shared,
    items: (d) => d.items.length,
    shownFile: () => shown,
    readFile: (p) => {
      reads.push(p);
      return p in files ? { text: files[p]!, stamp: "t1" } : null;
    },
    build: (text) => (builds++, { items: text.split(" "), from: text }),
  };
  return { deps, reads, builds: () => builds };
}

test("editing: the shared document, the file is not read, even while it is still empty", () => {
  const choose = readDocChooser<Doc>();
  const w = world({ [SHEET]: "R1 R2" }, { items: ["R1", "R2", "C1"] }, SHEET, false);
  const r = choose(w.deps);
  assert.equal(r?.from, "shared");
  assert.deepEqual(r?.doc.items, ["R1", "R2", "C1"]);
  const loading = world({ [SHEET]: "R1 R2" }, { items: [] }, SHEET, false);
  assert.equal(choose(loading.deps)?.from, "shared", "an editing session's empty document (loading, or an empty sheet) stays the one read");
  assert.equal(choose(world({ [SHEET]: "R1" }, null, SHEET, false).deps), null);
  assert.deepEqual([...w.reads, ...loading.reads], []);
});

test("read-only, with a filled shared document (a session that has one): that one", () => {
  const choose = readDocChooser<Doc>();
  const w = world({ [SHEET]: "R1" }, { items: ["R1", "R2"] });
  assert.equal(choose(w.deps)?.from, "shared");
  assert.deepEqual(w.reads, []);
});

test("read-only view: the shared document is empty, KiCad's file of the sheet on screen stands in", () => {
  const choose = readDocChooser<Doc>();
  const w = world({ [SHEET]: "R1 R2" }, { items: [] });
  const r = choose(w.deps);
  assert.equal(r?.from, "file");
  assert.equal(r?.file, SHEET);
  assert.deepEqual(r?.doc.items, ["R1", "R2"]);
});

test("the file's document is built once while the file is the same, again for another sheet or a new save", () => {
  const choose = readDocChooser<Doc>();
  const files = { [SHEET]: "R1 R2", [SUB]: "U1" };
  const w = world(files, { items: [] });
  const a = choose(w.deps), b = choose(w.deps);
  assert.equal(a?.doc, b?.doc);
  assert.equal(w.builds(), 1);
  const other = choose({ ...w.deps, shownFile: () => SUB });
  assert.deepEqual(other?.doc.items, ["U1"]);
  const saved = choose({ ...w.deps, readFile: () => ({ text: "R1 R2 R3", stamp: "t2" }) });
  assert.deepEqual(saved?.doc.items, ["R1", "R2", "R3"]);
  assert.equal(w.builds(), 3);
});

test("no file to read (none on screen, or unreadable): the empty shared document, or nothing", () => {
  const choose = readDocChooser<Doc>();
  const empty = { items: [] };
  assert.equal(choose(world({}, empty).deps)?.doc, empty, "unreadable file: the shared document as it is");
  assert.equal(choose({ ...world({}, empty).deps, shownFile: () => null })?.from, "shared");
  assert.equal(choose(world({}, null).deps), null, "no document at all");
  assert.equal(choose(world({ [SHEET]: "R1" }, null).deps)?.from, "file", "no shared document (no room): the file");
});

test("a read-only session changes nothing, also while its file can't be read (the shared document stands in)", async () => {
  const { changeRefusal } = await import("./agent-read-doc.ts");
  // The read falls back to the (empty) shared document: before, a change went into it.
  const { deps } = world({}, { items: [] }, SHEET, true);
  const got = readDocChooser<Doc>()(deps);
  assert.equal(got?.from, "shared");
  assert.match(String(changeRefusal(true)), /read-only view/);
  assert.equal(changeRefusal(false), null);
});

test("Import non-KiCad project does not wait for a shared document (its editor has no file); nor does the stackup when the page asks by itself; every other call does", async () => {
  const { waitsForDocument } = await import("./agent-read-doc.ts");
  assert.equal(waitsForDocument("ecad_import_project"), false);
  assert.equal(waitsForDocument("ecad_import_altium"), false);
  // The guide's own question; the Agent's must hear of another window's unsaved stackup first.
  assert.equal(waitsForDocument("ecad_board_stackup", true), false);
  assert.equal(waitsForDocument("ecad_board_stackup", false), true);
  assert.equal(waitsForDocument("ecad_board_stackup"), true);
  for (const tool of ["ecad_find_components", "ecad_drc", "ecad_net_report"]) assert.equal(waitsForDocument(tool, true), true, tool);
  for (const tool of ["ecad_find_components", "ecad_drc", "ecad_move_footprint", "ecad_export", "ecad_net_report"]) assert.equal(waitsForDocument(tool), true, tool);
});

/** KiCad's text as PCBJam keeps it: every list with a uuid an item of its own, the rest in its parent's body. */
function docOf(src: string): { items: DocItems; read: string[] } {
  const all = new Map<string, { type: string; parent: string | null; body: DocSlot[] }>(), read: string[] = [];
  const tokens = src.match(/"(?:[^"\\]|\\.)*"|[()]|[^\s()"]+/g)!;
  let i = 0;
  type Node = (string | Node)[];
  const list = (): Node => { const out: Node = []; for (i++; tokens[i] !== ")"; ) { if (tokens[i] === "(") out.push(list()); else out.push(tokens[i++]!); } i++; return out; };
  const slots = (nodes: Node, parent: string | null): DocSlot[] => nodes.map((n): DocSlot => {
    if (typeof n === "string") return { atom: n };
    const own = n.find((x): x is Node => Array.isArray(x) && x[0] === "uuid");
    if (!own) return { k: n[0] as string, v: slots(n.slice(1), parent) };
    const id = (own[1] as string).slice(1, -1);
    all.set(id, { type: n[0] as string, parent, body: [] });
    all.get(id)!.body = slots(n.slice(1), id);
    return { item: id };
  });
  slots(list(), null);
  return {
    read,
    items: {
      each: (type) => [...all].filter(([, x]) => x.type === type).map(([id]) => id),
      ids: (types) => [...all].filter(([, x]) => types.includes(x.type)).map(([id]) => id).sort(),
      type: (id) => all.get(id)?.type,
      parent: (id) => all.get(id)?.parent ?? null,
      body: (id) => (read.push(id), all.get(id)?.body ?? []),
    },
  };
}
const BOARD = `(kicad_pcb (net 0 "") (net 1 "GND") (net 2 "/USB_D+") (net 3 "Unused")
  (footprint "R:0603" (layer "B.Cu") (uuid "f1") (at 10 20 90)
    (property "Reference" "R10" (at 0 0) (uuid "f1r")) (property "Value" "10k \\"1%\\"" (at 0 0) (uuid "f1v")) (property ki_fp_filters "R_*")
    (fp_line (start 0 0) (end 1 1) (uuid "f1l"))
    (pad "1" smd rect (at 0 0) (net 1 "GND") (pinfunction "A") (uuid "p1")) (pad "2" smd rect (at 1 0) (net 2) (uuid "p2")) (pad "" np_thru_hole circle (at 2 0) (uuid "p3")))
  (footprint "R:0603" (layer "F.Cu") (uuid "f2") (at 1 2) (property "Reference" "R2" (uuid "f2r")) (pad "1" smd rect (at 0 0) (net "GND") (uuid "p4")))
  (footprint "Logo" (layer "F.Cu") (uuid "f3") (at 0 0) (property "Reference" "" (uuid "f3r")))
  (segment (start 0 0) (end 1 1) (layer "F.Cu") (net 1) (uuid "s1")))`;
const TABLE = new Map([["0", ""], ["1", "GND"], ["2", "/USB_D+"], ["3", "Unused"]]);

test("a board read field by field: parts, one part's pads with their nets, old and new nets", () => {
  const { items } = docOf(BOARD);
  assert.deepEqual([...partsOf(items)].map((p) => p.ref), ["R10", "R2"], "a logo without a reference is no component");
  const p = partOf(items, "f1")!;
  assert.deepEqual([p.value, p.footprint, p.lib, p.layer, p.x, p.y, p.rotation, p.fields.ki_fp_filters], ['10k \\"1%\\"', "R:0603", "R:0603", "B.Cu", 10, 20, 90, "R_*"]);
  assert.equal(partOf(items, "s1"), null);
  assert.equal(partOf(items, "nobody"), null);
  assert.deepEqual(pinsOf(items, "f1", TABLE), [{ number: "1", name: "A", net: "GND" }, { number: "2", net: "/USB_D+" }, { number: "" }]);
});

test("the nets: from the pads alone, no footprint is read; one net's members read only their footprints", () => {
  const all = docOf(BOARD);
  assert.deepEqual(Object.fromEntries(netPads(all.items, TABLE)), { GND: 2, "/USB_D+": 1, Unused: 0 });
  assert.deepEqual([...new Set(all.read)].sort(), ["p1", "p2", "p3", "p4"]);
  const one = docOf(BOARD);
  assert.deepEqual(netMembers(one.items, TABLE, "GND"), ["R2.1", "R10.1 (A)"]);
  assert.ok(!one.read.includes("f3") && !one.read.includes("f1l"));
});

test("references to ids: in the order asked, a symbol's units each, power symbols never", () => {
  const { items, read } = docOf(BOARD);
  assert.deepEqual(idsOfRefs(items, ["R2", "X1", "R10"]), { ids: ["f2", "f1"], missing: ["X1"] });
  assert.ok(!read.some((id) => id.startsWith("p")), "no pads");
  const sheet = docOf(`(kicad_sch (symbol (lib_id "A:B") (at 1 2 0) (unit 2) (uuid "b") (property "Reference" "U1") (property "Footprint" "Q:T") (pin "3" (uuid "b3")))
    (symbol (lib_id "A:B") (at 1 2 0) (unit 1) (uuid "a") (property "Reference" "U1") (pin "1" (uuid "a1")) (pin "2")) (symbol (lib_id "power:GND") (uuid "g") (property "Reference" "#PWR1")))`).items;
  assert.deepEqual(idsOfRefs(sheet, ["U1", "#PWR1"]), { ids: ["a", "b"], missing: ["#PWR1"] });
  // With its unit, as KiCad shows it; a unit that isn't there is missing, and a part that is called so itself goes first.
  assert.deepEqual(idsOfRefs(sheet, ["U1B", "U1A", "U1C", "U1"]), { ids: ["b", "a", "a", "b"], missing: ["U1C"] });
  const own = docOf(`(kicad_sch (symbol (lib_id "A:B") (at 1 2 0) (unit 1) (uuid "a") (property "Reference" "R1")) (symbol (lib_id "A:B") (at 1 2 0) (unit 1) (uuid "x") (property "Reference" "R1A")))`).items;
  assert.deepEqual(idsOfRefs(own, ["R1A", "R1"]), { ids: ["x", "a"], missing: [] });
  assert.deepEqual(idsOfRefs(items, ["R2A"]), { ids: ["f2"], missing: [] });
  assert.deepEqual([partOf(sheet, "b")!.unit, partOf(sheet, "b")!.lib, partOf(sheet, "b")!.footprint, "layer" in partOf(sheet, "b")!], [2, "A:B", "Q:T", false]);
  assert.deepEqual(pinsOf(sheet, "a", new Map()), [{ number: "1" }, { number: "2" }]);
});

function parseForm(src: string): Node[] {
  const tokens = src.match(/"(?:[^"\\]|\\.)*"|[()]|[^\s()"]+/g)!;
  let i = 0;
  const list = (): Node[] => { const out: Node[] = []; for (i++; tokens[i] !== ")"; ) { if (tokens[i] === "(") out.push(list()); else out.push(tokens[i++]!); } i++; return out; };
  return list();
}
function fileOf(text: string, piece = 1 << 20) {
  const bytes = new TextEncoder().encode(text);
  let most = 0;
  return { most: () => most, file: { size: bytes.length, read: (at: number, n: number) => { most = Math.max(most, n); return bytes.slice(at, at + Math.min(n, piece)); } } };
}
// Ids as KiCad writes them, so that a pad can be looked for.
const LONG = BOARD.replace(/\(uuid "(\w+)"\)/g, (_, id) => `(uuid "0000-000-${id}")`);
const L = (id: string) => `0000-000-${id}`;

test("a board file read in pieces: the same answers as from a document", () => {
  // Pieces of a few bytes: whatever lies across the end of one is still found.
  const { file } = fileOf(LONG), doc = docOf(LONG).items;
  for (const piece of [1, 7, 1 << 20]) {
    let whole = true;
    // The index reads what it is given, however little; a form is read whole.
    const b = new BoardFile({ size: file.size, read: (at, n) => file.read(at, whole && n === 1 << 20 ? piece : n) }, parseForm);
    whole = false;
    assert.deepEqual([...partsOf(b)], [...partsOf(doc)]);
    assert.deepEqual(netPads(b, TABLE), netPads(doc, TABLE));
    assert.deepEqual(netMembers(b, TABLE, "GND"), netMembers(doc, TABLE, "GND"));
    assert.deepEqual(idsOfRefs(b, ["R2", "X", "R10"]), { ids: [L("f2"), L("f1")], missing: ["X"] });
    assert.deepEqual(pinsOf(b, L("f1"), TABLE), pinsOf(doc, L("f1"), TABLE));
    assert.deepEqual(b.layout.map((s) => ("k" in s ? s.k : "?")), ["net", "net", "net", "net"]);
    assert.deepEqual(b.top([]).map((x) => x.type), ["footprint", "footprint", "footprint", "segment"]);
    assert.equal(b.size, 4);
    // A pad of a form that isn't open, by its id alone; and one that isn't there.
    assert.equal(b.body(L("s1")).length, 5);
    assert.deepEqual([b.type(L("p2")), b.parent(L("p2")), b.node(L("p2"))![1]], ["pad", L("f1"), '"2"']);
    assert.deepEqual([b.type("0000-000-none"), b.node("0000-000-none"), b.parent(L("f1"))], [undefined, null, null]);
  }
});

test("a board file: brackets, quotes and a uuid inside a text change nothing; a uuid twice, a cut file", () => {
  const text = `(kicad_pcb (version 1) (layers (0 "F.Cu" signal) (31 "B.Cu" signal)) (net 1 "A) (uuid \\"x\\"") (gr_text "(uuid \\"no\\") ) ü" (uuid "0000-000-t"))
    (gr_line (uuid 0000-000-t) (layer "F.Cu")) (gr_text "none (uuid)") (gr_line (layer "x") (uuid 0000-000-l)))`;
  const b = new BoardFile(fileOf(text).file, parseForm);
  assert.deepEqual(b.top([]), [{ id: "0000-000-l", type: "gr_line" }, { id: "0000-000-t", type: "gr_text" }]);
  assert.equal(b.node("0000-000-t")![1], '"(uuid \\"no\\") ) ü"');
  assert.equal(b.layout.length, 2);
  assert.throws(() => new BoardFile(fileOf(text.slice(0, -40)).file, parseForm), /isn't complete/);
});

test("a part's name with its unit, as KiCad writes it in each of its ways", () => {
  assert.deepEqual(["U40A", "U40.B", "U40-C", "U40_AA", "U40.12", "U40-1"].map(unitName), [["U40", 1], ["U40", 2], ["U40", 3], ["U40", 27], ["U40", 12], ["U40", 1]].map(([ref, unit]) => ({ ref, unit })));
  assert.deepEqual(["U40", "U", "TP", "USB", "U?", "J1a", "", "R1ABC"].map(unitName), Array(8).fill(null));
  // Only what the engine added: the unit fits, and there is no part of that name.
  assert.equal(partName("U40A", 1, new Set(["U40"])), "U40");
  assert.equal(partName("U40A", 2, new Set(["U40"])), "U40A");
  assert.equal(partName("R1A", 1, new Set(["R1A", "R1"])), "R1A");
  assert.equal(partName("U40", 1, new Set()), "U40");
});
