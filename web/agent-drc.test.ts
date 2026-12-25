// Unit tests of agent-drc.ts (the module imports nothing of the editor).
//   node --test --import tsx scripts/is1-ecad/web/agent-drc.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { comparison, DIALOG_LATER_MS, schematicProblem, withoutSchematic, abilitiesOf, BackgroundRuns, CHECK_HOLDS_MS, changeDuringCheck, drcChoice, NO_ABILITIES, resultWithin, type CheckEvent } from "./agent-drc.ts";

const after = <T>(ms: number, v: T) => new Promise<T>((r) => setTimeout(() => r(v), ms));

test("a check that ended while the page stood still gives its result, not \"still running\"", async () => {
  // As in the editor: the check blocks the thread for longer than the wait; its result is read by the next look.
  const run = (async () => {
    await after(5, 0);
    const until = Date.now() + 120;
    while (Date.now() < until);
    await after(20, 0);
    return "result";
  })();
  assert.equal(await resultWithin(run, 60, 500), "result");
});

test("a check that is quick, one that is really still running, and one that failed", async () => {
  assert.equal(await resultWithin(after(5, "r"), 200), "r");
  assert.equal(await resultWithin(after(400, "r"), 20, 20), null);
  await assert.rejects(resultWithin(Promise.reject(new Error("no board")), 20), /no board/);
});

test("which check a report uses", () => {
  assert.deepEqual(
    [["auto", true], ["auto", false], [undefined, false], ["last", true], ["last", false], ["run", true], ["skip", true]].map(([m, f]) => drcChoice(m, f as boolean)),
    ["last", "run", "run", "last", "none", "run", "none"],
  );
});

test("a change during a check is refused at once, but a lost check doesn't block for ever", () => {
  const started = "2026-12-22T20:00:00.000Z";
  const t = Date.parse(started);
  assert.equal(changeDuringCheck(null, t), null);
  assert.match(changeDuringCheck({ started }, t + 42_000)!, /^CHECK_RUNNING: .*for 42 s.*Wait and try again/);
  assert.equal(changeDuringCheck({ started }, t + CHECK_HOLDS_MS), null);
  assert.equal(changeDuringCheck({ started: "?" }, t), null);
});

/** An engine with the check in the background: each look gives the next of `says`; the last one stays. */
function engine(says: Record<string, unknown>[], o: { receipts?: Record<string, unknown>[]; cancelTakes?: number; dialog?: () => boolean; here?: boolean } = {}) {
  let clock = 1000;
  let changed = 0;
  let cancelled = -1;
  const asked: Record<string, unknown>[] = [];
  const told: CheckEvent[] = [];
  const receipts = o.receipts ?? [];
  const here: Record<string, unknown>[] = [];
  let toldAtHere = -1;
  const runs = new BackgroundRuns({
    call: (r) => {
      asked.push(r);
      if (r.op === "drc_cancel") cancelled = o.cancelTakes ?? 0;
      return r.op === "drc" ? (receipts.shift() ?? { ok: true, operation: 7, run_id: 42 }) : { ok: true };
    },
    status: () => {
      if (cancelled >= 0 && cancelled-- === 0) { cancelled = 0; return { status: "cancelled", run_id: 42 }; }
      return says.length > 1 ? says.shift()! : says[0]!;
    },
    changedAt: () => changed,
    tell: (e) => told.push(e),
    ...(o.dialog ? { dialog: o.dialog } : {}),
    ...(o.here ? { here: { declined: "OTHER_BOARDS", call: (r) => (here.push(r), (toldAtHere = told.length), { ok: true, operation: 8 }) }, finish: async (r) => ({ ...r, finished: true }) } : {}),
    now: () => clock,
    sleep: async (ms) => { clock += ms; await new Promise((r) => setImmediate(r)); },
  });
  return { runs, asked, told, here, get toldAtHere() { return toldAtHere; }, change: (at = clock) => { changed = at; }, clock: () => clock };
}
const phase = (n: number, percent?: number) => ({ status: "running", run_id: 42, phase: `Phase ${n}`, phase_index: n, phase_count: 9, ...(percent !== undefined ? { percent } : {}), copied_at: 1100 });

test("in the background: what it does is told as it changes, then its end; the result says from when it is", async () => {
  const e = engine([{ status: "queued" }, { status: "running", run_id: 42, phase_index: 0 }, phase(1, 10), phase(1, 10), phase(2), { status: "done", outdated: false, report: {} }]);
  const run = e.runs.start({ parity: false });
  assert.equal(e.runs.current, run);
  assert.throws(() => e.runs.start({ parity: false }), /running already/);
  const end = await run.end;
  assert.equal(end.status, "done");
  assert.deepEqual([(end as { from: number }).from, (end as { outdated: boolean }).outdated, e.runs.current, e.runs.get(run.id)?.ended], [1100, false, null, end]);
  assert.deepEqual(e.told.map((t) => [t.state, t.phase_index, t.percent]), [["running", undefined, undefined], ["running", 0, undefined], ["running", 1, 10], ["running", 2, undefined], ["ended", undefined, undefined]]);
  assert.deepEqual(e.asked, [{ op: "drc", parity: false }]);
});

test("out of date: the engine says so, or the design has changed since the copy; not by a change from before it", async () => {
  const outdated = async (said: boolean | undefined, changedAt: number | null, copied = true) => {
    const e = engine([copied ? phase(1) : { status: "running" }, { status: "done", ...(said === undefined ? {} : { outdated: said }), report: {} }]);
    const run = e.runs.start({ parity: false });
    if (changedAt !== null) e.change(changedAt);
    return ((await run.end) as { outdated: boolean }).outdated;
  };
  assert.equal(await outdated(false, null), false);
  assert.equal(await outdated(false, 1090), false, "handed over before the copy");
  assert.equal(await outdated(false, 1101), true);
  assert.equal(await outdated(true, null), true, "only the engine saw it");
  assert.equal(await outdated(undefined, 1001, false), true, "no word of the copy: since the start");
});

test("cancelled: at once where the engine can; while it still works that is told; never a result, whatever comes", async () => {
  const quick = engine([phase(1)]);
  const a = quick.runs.start({ parity: false });
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(quick.runs.cancel(a.id), true);
  assert.deepEqual(await a.end, { status: "cancelled" });
  assert.deepEqual(quick.asked.at(-1), { op: "drc_cancel", run_id: 42 });
  assert.equal(quick.runs.cancel(a.id), false, "ended already");
  // The last phase runs in one piece: it stops when that is over, here with a result that isn't one any more.
  const slow = engine([phase(8), phase(8, 50), { status: "done", report: {} }], { cancelTakes: 1000 });
  const b = slow.runs.start({ parity: false });
  await new Promise((r) => setImmediate(r));
  slow.runs.cancel(b.id);
  assert.equal(slow.told.at(-1)!.cancelling, true);
  assert.deepEqual(await b.end, { status: "cancelled" });
  assert.deepEqual(slow.told.at(-1), { run: b.id, state: "ended", started: b.started });
});

test("busy: asked again for a minute, or until cancelled; an error with its code; a lost answer isn't one", async () => {
  const busy = { ok: false, code: "BUSY", error: "The editor is opening a file" };
  const e = engine([{ status: "done", report: {} }], { receipts: [busy, busy] });
  assert.equal((await e.runs.start({ parity: false }).end).status, "done");
  const never = engine([], { receipts: Array.from({ length: 1000 }, () => busy) });
  assert.deepEqual(await never.runs.start({ parity: false }).end, { status: "failed", code: "BUSY", error: "The editor is opening a file" });
  assert.ok(never.clock() >= 61_000 && never.clock() < 63_000);
  for (const code of ["NO_MEMORY", "BUSY_EDITING"]) assert.deepEqual(await engine([{ status: "error", code, error: "x" }]).runs.start({ parity: false }).end, { status: "failed", code, error: "x" });
  assert.equal(((await engine([{ status: "expired" }]).runs.start({ parity: false }).end) as { code: string }).code, "LOST");
  const broken = engine([]);
  assert.equal(((await broken.runs.start({ parity: false }).end) as { code: string }).code, "FAILED", "an editor that is gone");
});

test("what an editor's check can do: an older one has no word for it", () => {
  assert.deepEqual(abilitiesOf({ status: "done", drc: { background: true, cancel: true, progress: true } }), { background: true, cancel: true, progress: true });
  for (const x of [null, undefined, {}, { drc: {} }, { drc: { background: "yes" } }, { drc: { background: false, cancel: true } }]) assert.deepEqual(abilitiesOf(x), NO_ABILITIES);
});

test("the comparison with the schematic: none in the project, an empty file, a cut one; never told as compared", () => {
  for (const ok of ['(kicad_sch (version 20250114) (generator "eeschema"))\n', "  (kicad_sch\n\t(version 1)\n)\n", "EESchema Schematic File Version 4\nEELAYER 30 0\n"]) assert.equal(schematicProblem(ok), null);
  assert.equal(schematicProblem(null)!.code, "NO_SCHEMATIC");
  for (const bad of ["", " \n", "(kicad_sch (version 1) (symbol", "(kicad_pcb (version 1))", "<html></html>", "(kicad_schematic)"]) assert.equal(schematicProblem(bad)!.code, "SCHEMATIC_UNREADABLE", bad);
  const r = withoutSchematic({ parity_checked: true, counts: {} }, schematicProblem(null));
  assert.deepEqual([r.parity_checked, r.parity_code], [false, "NO_SCHEMATIC"]);
  assert.match(String(r.parity_problem), /not compared/);
  const whole = { parity_checked: true };
  assert.equal(withoutSchematic(whole, null), whole);
});

test("KiCad waits in a window of its own: said when the check stands still, not at once, and gone with it", async () => {
  const before = { status: "running", run_id: 42, phase: "Loading the board", phase_index: 0, phase_count: 9 };
  const states = (e: ReturnType<typeof engine>) => e.told.map((t) => t.dialog === true);
  // Before the copy: after 3 s. The user answers: it goes on.
  const e = engine([...Array.from({ length: 20 }, () => before), phase(1), phase(1), { status: "done", report: {} }], { dialog: () => true });
  assert.equal((await e.runs.start({ parity: true }).end).status, "done");
  assert.deepEqual(states(e), [false, false, true, false, false]);
  // Not even begun: said too.
  const q = engine([...Array.from({ length: 20 }, () => ({ status: "queued" })), { status: "done", report: {} }], { dialog: () => true });
  await q.runs.start({ parity: false }).end;
  assert.deepEqual(states(q), [false, true, false]);
  // The user's own window beside a working check: a step may take a while.
  const slow = engine([...Array.from({ length: 40 }, () => phase(3)), { status: "done", report: {} }], { dialog: () => true });
  await slow.runs.start({ parity: false }).end;
  assert.ok(!states(slow).includes(true));
  assert.ok(40 * 250 < DIALOG_LATER_MS);
  const none = engine([...Array.from({ length: 200 }, () => before), { status: "done", report: {} }], { dialog: () => false });
  await none.runs.start({ parity: false }).end;
  assert.ok(!states(none).includes(true));
});

test("compared with the schematic only when the answer says so", () => {
  assert.deepEqual(comparison({ parity_checked: true }), { compared: true, text: "with the schematic comparison" });
  const no = comparison({ parity_checked: false, parity_problem: "Expecting 'x' in a.kicad_sch" });
  assert.equal(no.compared, false);
  assert.match(no.text, /^NOT compared with the schematic \(Expecting/);
  assert.match(comparison({ parity_checked: false }).text, /^without/);
  assert.equal(comparison({}).compared, false);
});

test("the worker declines a board whose signal chain goes on to another one: the check runs on the page, said before it begins, and is a result like any", async () => {
  const e = engine([{ status: "queued" }, { status: "error", code: "FAILED", error: "OTHER_BOARDS: a signal chain" }, { status: "queued" }, { status: "done", outdated: false, summary: { errors: 0 } }], { here: true });
  const run = e.runs.start({ parity: false });
  const end = await run.end;
  assert.deepEqual([end.status, (end as { r: { finished?: boolean } }).r.finished, e.here], ["done", true, [{ op: "drc", parity: false }]]);
  const said = e.told.findIndex((x) => x.on_page === true);
  assert.ok(said > 0 && e.toldAtHere === e.told.slice(0, said + 1).length, "told before it is asked for, while the page can still draw");
  assert.equal(e.told.at(-1)!.state, "ended");
  assert.ok((end as { from: number }).from > run.started, "it is of the board as it was when the check on the page began");
});
test("declined, and cancelled before the page's own check begins: none runs; without a page to do it, it failed; asked once only", async () => {
  const says = () => [{ status: "error", code: "FAILED", error: "OTHER_BOARDS" }];
  const e = engine(says(), { here: true });
  const run = e.runs.start({ parity: false });
  while (!e.told.some((x) => x.on_page)) await new Promise((r) => setImmediate(r));
  e.runs.cancel(run.id);
  assert.deepEqual([(await run.end).status, e.here], ["cancelled", []]);
  assert.equal((await engine(says()).runs.start({ parity: false }).end).status, "failed");
  const twice = engine(says(), { here: true });
  assert.deepEqual([(await twice.runs.start({ parity: false }).end).status, twice.here.length], ["failed", 1]);
});
