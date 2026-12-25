// Unit test of project-file-gone.ts: what KiCad deletes in a library is deleted in the draft, or it is said why not.
//   node --test --import tsx scripts/is1-ecad/web/project-file-gone.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { goneFiles, type GoneDeps } from "./project-file-gone";

const F = "My.pretty/R.kicad_mod";
function page(answers: Awaited<ReturnType<GoneDeps["remove"]>>[], there = false) {
  const log: string[] = [], timers: (() => void)[] = [];
  const say = (w: string) => (p: string) => void log.push(`${w} ${p}`);
  const d: GoneDeps = { remove: async (p) => (log.push(`DELETE ${p}`), answers.shift() ?? "gone"), there: () => there, started: say("started"), done: say("done"), failed: (p, o) => void log.push(`failed ${p} ${o.message}`), dropped: say("dropped"), newer: say("newer"), later: (fn) => void timers.push(fn) };
  return { g: goneFiles(d), log, timers, settle: () => new Promise((r) => setTimeout(r, 0)) };
}

test("deleted over what this window has; a newer version of somebody's stays, and it is said", async () => {
  const a = page([]);
  a.g.gone(F); await a.settle();
  assert.deepEqual(a.log, [`started ${F}`, `DELETE ${F}`, `done ${F}`]);
  const b = page(["newer"]);
  b.g.gone(F); await b.settle(); b.g.again(); await b.settle();
  assert.deepEqual(b.log, [`started ${F}`, `DELETE ${F}`, `dropped ${F}`, `newer ${F}`]);
});

test("the server is busy: unsaved, tried again by itself and with the next save, once at a time", async () => {
  const busy = { kind: "not-committed", message: "Save failed (503)" };
  const a = page([busy, busy]);
  a.g.gone(F); await a.settle();
  assert.equal(a.timers.length, 1);
  a.timers.shift()!(); a.g.again(); await a.settle();
  a.g.again(); await a.settle();
  assert.deepEqual(a.log.filter((x) => !x.startsWith("started")), [`DELETE ${F}`, `failed ${F} Save failed (503)`, `DELETE ${F}`, `failed ${F} Save failed (503)`, `DELETE ${F}`, `done ${F}`]);
  for (const t of a.timers) t();
  await a.settle();
  assert.equal(a.log.filter((x) => x.startsWith("DELETE")).length, 3);
});

test("written again meanwhile: nothing is deleted", async () => {
  const a = page([], true);
  a.g.gone(F); await a.settle();
  assert.deepEqual(a.log, [`started ${F}`, `dropped ${F}`]);
});
