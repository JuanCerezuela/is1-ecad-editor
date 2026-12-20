// Unit test of agent-read-doc.ts (the module has no imports).
//   node --test --import tsx scripts/is1-ecad/web/agent-read-doc.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { readDocChooser, type ReadDocDeps } from "./agent-read-doc.ts";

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

test("Import non-KiCad project does not wait for a shared document (its editor has no file); every other tool does", async () => {
  const { waitsForDocument } = await import("./agent-read-doc.ts");
  assert.equal(waitsForDocument("ecad_import_project"), false);
  assert.equal(waitsForDocument("ecad_import_altium"), false);
  for (const tool of ["ecad_find_components", "ecad_drc", "ecad_move_footprint", "ecad_export", "ecad_net_report"]) assert.equal(waitsForDocument(tool), true, tool);
});
