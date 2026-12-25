// Unit tests of agent-doc-state.ts, with Yjs itself: from the editor's build tree, as this repository doesn't have it.
//   node --test --import tsx scripts/is1-ecad/web/agent-doc-state.test.ts      YJS=<folder of the package yjs>
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, globSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { docFingerprints, routesRefused, withProjectFiles } from "./agent-doc-state.ts";

const dir = process.env.YJS ?? globSync(`${homedir()}/.cache/is1-ecad-build/src/web/node_modules/.pnpm/yjs@*/node_modules/yjs`)[0] ?? "";
const skip = existsSync(dir) ? false : "needs Yjs: YJS=<folder>, or the editor's build tree";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const Y: any = skip ? null : createRequire(import.meta.url)(dir);

function board() {
  const doc = new Y.Doc();
  const tracks = doc.getMap("tracks");
  doc.transact(() => { for (const id of ["a", "b"]) tracks.set(id, new Y.Map([["net", id]])); });
  const undo = new Y.UndoManager(tracks, { captureTimeout: 0 });
  return { doc, tracks, undo, print: docFingerprints(Y) };
}

test("added, deleted, undone, moved: each time another fingerprint; asked again, the same", { skip }, () => {
  const { doc, tracks, undo, print } = board();
  const seen = [print(doc)];
  const next = (what: string) => {
    const f = print(doc);
    assert.ok(!seen.includes(f), what);
    assert.equal(print(doc), f, `${what}: asked again`);
    seen.push(f);
  };
  tracks.set("c", new Y.Map());
  next("a track added");
  undo.undo();
  next("and undone");
  tracks.delete("a");
  next("one deleted");
  undo.undo();
  next("the deletion undone");
  tracks.get("b").set("net", "x");
  next("one changed");
  // What it was made from before: blind to a deletion.
  const vector = () => Buffer.from(Y.encodeStateVector(doc)).toString("hex");
  const before = vector();
  tracks.delete("b");
  assert.equal(vector(), before);
  next("a deletion the state vector doesn't have");
});

test("the document is read once for each change, not at each question; another document has its own", { skip }, () => {
  const { doc, tracks } = board();
  let reads = 0;
  const print = docFingerprints({ snapshot: (d: never) => (reads++, Y.snapshot(d)), encodeSnapshot: Y.encodeSnapshot });
  for (let i = 0; i < 5; i++) print(doc);
  assert.equal(reads, 1);
  tracks.delete("a");
  for (let i = 0; i < 5; i++) print(doc);
  assert.equal(reads, 2);
  const other = board().doc;
  assert.notEqual(print(other), print(doc));
  assert.equal(print(null), null);
});

test("a track deleted between the export and the import of routes: refused, unless forced", { skip }, () => {
  const { doc, tracks, print } = board();
  const exported = print(doc)!;
  assert.equal(routesRefused(exported, print(doc), false), null);
  tracks.delete("a");
  assert.match(routesRefused(exported, print(doc), false)!, /changed since export_dsn/);
  assert.equal(routesRefused(exported, print(doc), true), null);
  assert.equal(routesRefused(undefined, print(doc), false), null);
  // No document, then or now: nobody can tell, so it isn't done unasked.
  for (const given of [exported, undefined]) {
    assert.match(routesRefused(given, null, false)!, /can't be told/);
    assert.equal(routesRefused(given, null, true), null);
  }
});

test("the project's settings and its design rules belong to it: changed, added or gone", () => {
  const all = [["{a}", null], ["{b}", null], ["{a}", ""], ["{a}", "(rule x)"], [null, "{a}"], [null, null]].map((f) => withProjectFiles("d", f));
  assert.equal(new Set(all).size, all.length);
  assert.equal(withProjectFiles("d", ["{a}", null]), all[0]);
  assert.equal(withProjectFiles(null, ["{a}"]), null);
});
