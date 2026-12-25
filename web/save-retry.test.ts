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

// The line drops answers, not requests: each save arrives (compared with the revision it is over), and its answer or the question after it can
// be lost. Nobody else is there, so no save may end as "a newer version is on the server", which blocks the file until the page is loaded again.
async function flaky(file: string, saves: { answer: boolean; asked: boolean }[]) {
  const server = { bytes: enc("opened"), revision: 1 };
  let base = 1;
  const ends: string[] = [];
  for (const [i, line] of saves.entries()) {
    const bytes = enc(`state ${i}`), ok = base === server.revision;
    if (ok) Object.assign(server, { bytes, revision: server.revision + 1 });
    const put = !line.answer ? { kind: "unknown", message: "Save state unknown" } : ok ? { kind: "committed" } : { kind: "conflict", message: "Save conflict" };
    if (put.kind === "committed") base = server.revision;
    const o = await settleAmbiguousSave({ base, server: async () => (line.asked ? { ...server } : null), adoptBase: (r) => void (base = r), again: async () => {
      if (base !== server.revision) return { kind: "conflict" };
      Object.assign(server, { bytes, revision: server.revision + 1 });
      base = server.revision;
      return { kind: "committed" };
    } }, file, bytes, Promise.resolve(put));
    ends.push(o.kind);
  }
  return ends;
}
test("bad line: two saves in a row without an answer, the first of which arrived: the third isn't a conflict", async () => {
  const ends = await flaky("two.kicad_pcb", [{ answer: false, asked: false }, { answer: false, asked: false }, { answer: true, asked: true }]);
  assert.deepEqual(ends, ["not-committed", "not-committed", "committed"]);
});
test("bad line: any order of lost answers, for as long as nobody else saves: never a conflict, and the first clear line saves", async () => {
  for (let n = 0; n < 4 ** 5; n++) {
    const lines = Array.from({ length: 5 }, (_, i) => ({ answer: ((n >> (2 * i)) & 1) === 1, asked: ((n >> (2 * i + 1)) & 1) === 1 }));
    const ends = await flaky(`n${n}.kicad_pcb`, [...lines, { answer: true, asked: true }]);
    assert.ok(!ends.includes("conflict") && ends.at(-1) === "committed", `${JSON.stringify(lines)}: ${ends}`);
  }
});
test("bad line, and somebody else saves in between: that is a conflict, and theirs is not written over", async () => {
  const p = "theirs.kicad_pcb", none = { kind: "unknown", message: "Save state unknown" };
  for (const mine of ["1", "2"]) await settleAmbiguousSave(deps(3, null).d, p, enc(mine), Promise.resolve(none));
  const { d, adopted } = deps(3, { bytes: enc("theirs"), revision: 5 });
  const o = await settleAmbiguousSave({ ...d, again: async () => assert.fail("sent over theirs") }, p, enc("3"), Promise.resolve({ kind: "conflict", message: "x" }));
  assert.deepEqual([o.kind, adopted], ["conflict", []]);
});
test("bad line: a save without an answer arrived, and the question after the next save's 409 gets none: that isn't a conflict", async () => {
  const ends = await flaky("one.kicad_pcb", [{ answer: false, asked: false }, { answer: true, asked: false }, { answer: true, asked: true }]);
  assert.deepEqual(ends, ["not-committed", "not-committed", "committed"]);
});
test("bad line: a save arrives only after the server was asked: the next one goes over it", async () => {
  const p = "late.kicad_pcb", none = { kind: "unknown", message: "Save state unknown" };
  assert.equal((await settleAmbiguousSave(deps(3, { bytes: OLD, revision: 3 }).d, p, MINE, Promise.resolve(none))).kind, "not-committed");
  const { d, adopted } = deps(3, { bytes: MINE, revision: 4 });
  const o = await settleAmbiguousSave({ ...d, again: async () => ({ kind: "committed" }) }, p, enc("next"), Promise.resolve({ kind: "conflict", message: "x" }));
  assert.deepEqual([o.kind, adopted], ["committed", [4]]);
});
