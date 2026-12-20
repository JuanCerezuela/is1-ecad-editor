// Unit test of engine-settled.ts: when the editor says "settled" to the page (after boot, after an
// agent's tool call, when asked).
//   node --test --import tsx scripts/is1-ecad/web/engine-settled.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { BOOT_QUIET_MS, createSettleWatch, GIVE_UP_MS, POLL_MS, QUIET_MS, quietNow, type SettleDump, type SettledMessage } from "./engine-settled.ts";

const libctx = { kind: "libctx", waitKind: "libctx" };
const frame = { kind: "untracked", waitKind: "frame" };
const idle: SettleDump = { waitsResolved: 10, suspendedActivations: [libctx, frame] };

test("quietNow: idle, a parked handler, a dialog, a sleeping loop, a dead or missing engine", () => {
  assert.deepEqual(quietNow(idle), { quiet: true, dialog: false });
  assert.deepEqual(quietNow({ suspendedActivations: [] }), { quiet: true, dialog: false });
  assert.deepEqual(quietNow({ suspendedActivations: [{ kind: "wxWasmJobTick", waitKind: "libctx-enter" }, libctx, frame] }), { quiet: false, dialog: false });
  assert.deepEqual(quietNow({ suspendedActivations: [{ kind: "libctx", waitKind: "modal" }, { kind: "wxWasmJobTick", waitKind: "libctx-enter" }, libctx] }), { quiet: true, dialog: true });
  assert.deepEqual(quietNow({ suspendedActivations: [{ kind: "libctx", waitKind: "nested" }, libctx] }), { quiet: true, dialog: true });
  assert.deepEqual(quietNow({ suspendedActivations: [{ kind: "wxWasmJobTick", waitKind: "libctx-enter" }, { kind: "libctx", waitKind: "sleep" }, libctx] }), { quiet: false, dialog: false });
  assert.deepEqual(quietNow({ dead: true, suspendedActivations: [libctx, frame] }), { quiet: false, dialog: false });
  assert.deepEqual(quietNow(undefined), { quiet: false, dialog: false });
});

/** A watch on a clock the test moves; `step(ms)` runs the poll as the browser would in that time. */
function rig(opts: { visible?: boolean } = {}) {
  const state = { t: 1000, dump: idle as SettleDump | undefined, busy: false, throws: false, mark: 0 };
  const posted: SettledMessage[] = [];
  let fn: (() => void) | null = null;
  let started = 0;
  let stopped = 0;
  const watch = createSettleWatch({
    dump: () => {
      if (state.throws) throw new Error("scheduler gone");
      return state.dump;
    },
    now: () => state.t,
    busy: () => state.busy,
    mark: () => state.mark,
    visible: () => opts.visible ?? true,
    post: (m) => posted.push(m),
    every: (f, ms) => {
      assert.equal(ms, POLL_MS);
      fn = f;
      started++;
      return 1;
    },
    stop: () => {
      fn = null;
      stopped++;
    },
  });
  const step = (ms: number, by = POLL_MS) => {
    for (let left = ms; left > 0 && fn; left -= by) {
      state.t += by;
      fn();
    }
  };
  return { state, posted, watch, step, polling: () => fn !== null, counts: () => ({ started, stopped }) };
}

test("after boot: said once the engine has been quiet for BOOT_QUIET_MS, then the polling stops", () => {
  const r = rig();
  r.watch.watch("boot");
  r.step(BOOT_QUIET_MS - POLL_MS);
  assert.deepEqual(r.posted, []);
  r.step(POLL_MS);
  assert.deepEqual(r.posted, [{ type: "settled", after: "boot", ms: BOOT_QUIET_MS }]);
  assert.equal(r.polling(), false);
  assert.equal(r.watch.pending(), 0);
  r.step(5000);
  assert.equal(r.posted.length, 1);
  assert.deepEqual(r.counts(), { started: 1, stopped: 1 });
});

test("a parked handler, waits still resolving, a busy host: each starts the quiet again", () => {
  const r = rig();
  r.watch.watch("call", "c7");
  // KiCad's handler parked for 2 s (a library loading).
  r.state.dump = { waitsResolved: 10, suspendedActivations: [{ kind: "wxWasmJobTick", waitKind: "libctx-enter" }, libctx, frame] };
  r.step(2000);
  assert.deepEqual(r.posted, []);
  // Unparked, but files keep arriving: a wait resolved every 300 ms.
  for (let i = 0; i < 5; i++) {
    r.state.dump = { waitsResolved: 11 + i, suspendedActivations: [libctx, frame] };
    r.step(300);
  }
  assert.deepEqual(r.posted, []);
  // A save is being uploaded.
  r.state.busy = true;
  r.step(1000);
  assert.deepEqual(r.posted, []);
  r.state.busy = false;
  r.step(QUIET_MS);
  assert.equal(r.posted.length, 1);
  const m = r.posted[0]!;
  assert.deepEqual({ ...m, ms: 0 }, { type: "settled", after: "call", id: "c7", ms: 0 });
  assert.equal(m.ms, 2000 + 5 * 300 + 1000 + QUIET_MS);
});

test("the shared document still changing (the editor filling it from KiCad): each change starts the quiet again", () => {
  const r = rig();
  r.watch.watch("call", 1);
  // KiCad itself is idle, the document gets its items for 1.2 s, a batch every 300 ms.
  for (let i = 0; i < 4; i++) {
    r.step(300);
    r.state.mark++;
  }
  r.step(QUIET_MS);
  assert.deepEqual(r.posted, [], "the last change was seen one poll later: not yet");
  r.step(POLL_MS);
  assert.equal(r.posted.length, 1);
  assert.equal(r.posted[0]!.ms, 4 * 300 + QUIET_MS + POLL_MS);
});

test("after boot the quiet is longer: a start-up pass on a one-second timer (an older file's format upgrade) is waited for", () => {
  const r = rig();
  r.watch.watch("boot");
  r.watch.watch("ask", "q");
  // Idle for 1.1 s, then PCBJam's upgrade pass writes into the shared document.
  r.step(1100);
  assert.deepEqual(r.posted, [{ type: "settled", after: "ask", id: "q", ms: QUIET_MS }], "asked: half a second is enough; boot: not yet");
  r.state.mark++;
  r.step(BOOT_QUIET_MS);
  assert.equal(r.posted.length, 1, "the change was seen one poll later");
  r.step(POLL_MS);
  assert.deepEqual(r.posted[1], { type: "settled", after: "boot", ms: 1100 + BOOT_QUIET_MS + POLL_MS });
  assert.equal(r.polling(), false);
});

test("the main thread busy (KiCad computing): a late timer is not quiet; a hidden tab's slow timers are", () => {
  const r = rig();
  r.watch.watch("ask");
  r.step(400);
  // One turn of 900 ms: the timer came late, KiCad held the thread.
  r.step(900, 900);
  r.step(QUIET_MS - POLL_MS);
  assert.deepEqual(r.posted, []);
  r.step(POLL_MS);
  assert.equal(r.posted.length, 1);
  assert.equal(r.posted[0]!.ms, 400 + 900 + QUIET_MS);

  // Hidden: the browser gives the timer once a second; that is not KiCad.
  const h = rig({ visible: false });
  h.watch.watch("ask");
  h.step(1000, 1000);
  assert.equal(h.posted.length, 1);
});

test("a dialog of KiCad's open: settled, and said so", () => {
  const r = rig();
  r.state.dump = { waitsResolved: 3, suspendedActivations: [{ kind: "libctx", waitKind: "modal" }, { kind: "wxWasmJobTick", waitKind: "libctx-enter" }, libctx] };
  r.watch.watch("ask", 4);
  r.step(QUIET_MS);
  assert.deepEqual(r.posted, [{ type: "settled", after: "ask", id: 4, ms: QUIET_MS, dialog: true }]);
});

test("several owed at once: each gets its own message; a later request starts the quiet again", () => {
  const r = rig();
  r.watch.watch("ask", "first");
  r.step(300);
  r.watch.watch("call", "a");
  r.step(300);
  assert.deepEqual(r.posted, [], "the call came 300 ms ago: not yet");
  r.step(200);
  assert.deepEqual(r.posted, [
    { type: "settled", after: "ask", id: "first", ms: 800 },
    { type: "settled", after: "call", id: "a", ms: QUIET_MS },
  ]);
  assert.deepEqual(r.counts(), { started: 1, stopped: 1 });
  // And the next one polls again.
  r.watch.watch("call", "b");
  r.step(QUIET_MS);
  assert.equal(r.posted.length, 3);
  assert.deepEqual(r.counts(), { started: 2, stopped: 2 });
});

test("an engine that died, has no scheduler or never settles: nothing is said, the polling ends", () => {
  for (const broken of ["dead", "missing", "throws", "parked"] as const) {
    const r = rig();
    if (broken === "dead") r.state.dump = { dead: true, suspendedActivations: [libctx] };
    if (broken === "missing") r.state.dump = undefined;
    if (broken === "throws") r.state.throws = true;
    if (broken === "parked") r.state.dump = { waitsResolved: 1, suspendedActivations: [{ kind: "wxWasmJobTick", waitKind: "libctx-enter" }] };
    r.watch.watch("boot");
    r.step(GIVE_UP_MS - POLL_MS);
    assert.equal(r.polling(), true, broken);
    r.step(POLL_MS);
    assert.deepEqual(r.posted, [], broken);
    assert.equal(r.polling(), false, broken);
    assert.equal(r.watch.pending(), 0, broken);
  }
});
