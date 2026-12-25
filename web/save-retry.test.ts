// Unit test of save-retry.ts: a save without a clear answer, settled by what the server has.
//   node --test --import tsx scripts/is1-ecad/web/save-retry.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { settleAmbiguousSave } from "./save-retry.ts";
import { notSavedMessage } from "./save-failure.ts";

const enc = (s: string) => new TextEncoder().encode(s);
const MINE = enc("(kicad_pcb (version 2024) moved)");
const OLD = enc("(kicad_pcb (version 2024))");
function deps(base: number | undefined, server: { bytes: Uint8Array; revision: number | undefined } | null | "throw") {
  const adopted: number[] = [];
  return {
    adopted,
    d: {
      base,
      server: async () => {
        if (server === "throw") throw new TypeError("Failed to fetch");
        return server;
      },
      adoptBase: (r: number) => adopted.push(r),
    },
  };
}
const unknown429 = { kind: "unknown", message: "Save state unknown (429): a.kicad_pcb - reload or save a copy" };

test("clear answers pass through untouched", async () => {
  for (const o of [{ kind: "committed" }, { kind: "not-committed", message: "Save failed (413): a" }, { kind: "conflict", message: "x" }]) {
    const { d, adopted } = deps(3, { bytes: MINE, revision: 4 });
    assert.deepEqual(await settleAmbiguousSave(d, "a.kicad_pcb", MINE, Promise.resolve(o)), o);
    assert.deepEqual(adopted, []);
  }
});

test("not published (the server still at the base): not committed, so the next save may go", async () => {
  const { d, adopted } = deps(3, { bytes: OLD, revision: 3 });
  const o = await settleAmbiguousSave(d, "a.kicad_pcb", MINE, Promise.resolve(unknown429));
  assert.deepEqual(o, { kind: "not-committed", message: "Save failed (429): a.kicad_pcb" });
  assert.deepEqual(adopted, [], "the base stays: the next PUT is checked against the same revision");
  assert.match(notSavedMessage("a.kicad_pcb", o), /server is busy \(HTTP 429\).*save again/);
  const net = await settleAmbiguousSave(deps(3, { bytes: OLD, revision: 3 }).d, "a.kicad_pcb", MINE, Promise.resolve({ kind: "unknown", message: "Save state unknown: a.kicad_pcb - reload or save a copy" }));
  assert.equal(net.kind, "not-committed");
  assert.match(notSavedMessage("a.kicad_pcb", net), /isn't answering.*save again/);
});

test("published after all (the server has these bytes): committed, its revision the new base", async () => {
  const { d, adopted } = deps(3, { bytes: MINE, revision: 4 });
  assert.deepEqual(await settleAmbiguousSave(d, "a.kicad_pcb", MINE, Promise.resolve({ kind: "unknown", message: "Save state unknown (502): a" })), { kind: "committed" });
  assert.deepEqual(adopted, [4]);
});

test("a newer version from someone else: a conflict (blocked), nothing overwritten", async () => {
  const other = enc("(kicad_pcb (version 2024) theirs)");
  const o = await settleAmbiguousSave(deps(3, { bytes: other, revision: 4 }).d, "a", MINE, Promise.resolve(unknown429));
  assert.equal(o.kind, "conflict");
  assert.match(notSavedMessage("a.kicad_pcb", o), /newer version of a\.kicad_pcb is on the server.*Download/);
  assert.equal((await settleAmbiguousSave(deps(undefined, { bytes: OLD, revision: 0 }).d, "a", MINE, Promise.resolve(unknown429))).kind, "conflict");
});

test("no answer at all: not saved, can be saved again (\"the server isn't answering\")", async () => {
  for (const srv of [null, "throw"] as const) {
    const o = await settleAmbiguousSave(deps(3, srv).d, "b.kicad_pcb", MINE, Promise.resolve(unknown429));
    assert.deepEqual(o, { kind: "not-committed", message: "Save failed (no answer): b.kicad_pcb" });
    assert.match(notSavedMessage("b.kicad_pcb", o), /server isn't answering.*save again/);
  }
});

test("no answer, but it was published after all: the next save's 409 adopts that revision, then saving goes", async () => {
  const p = "c.kicad_pcb";
  await settleAmbiguousSave(deps(3, null).d, p, MINE, Promise.resolve(unknown429));
  const later = enc("(kicad_pcb (version 2024) moved more)");
  const { d, adopted } = deps(3, { bytes: MINE, revision: 4 });
  const o = await settleAmbiguousSave(d, p, later, Promise.resolve({ kind: "conflict", message: "Save conflict: c (local base 3, server 4)" }));
  assert.equal(o.kind, "not-committed");
  assert.deepEqual(adopted, [4]);
  // a 409 against someone else's bytes stays a conflict
  await settleAmbiguousSave(deps(3, null).d, p, MINE, Promise.resolve(unknown429));
  const theirs = await settleAmbiguousSave(deps(3, { bytes: enc("theirs"), revision: 4 }).d, p, later, Promise.resolve({ kind: "conflict", message: "x" }));
  assert.equal(theirs.kind, "conflict");
  // a plain conflict without an earlier unanswered save is untouched
  assert.deepEqual(await settleAmbiguousSave(deps(3, { bytes: MINE, revision: 4 }).d, "d", MINE, Promise.resolve({ kind: "conflict", message: "y" })), { kind: "conflict", message: "y" });
});
