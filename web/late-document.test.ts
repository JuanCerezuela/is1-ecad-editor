// Unit test of late-document.ts (the module has no imports). The document itself: late-board.vitest.ts, in the editor's tree.
//   node --test --import tsx scripts/is1-ecad/web/late-document.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { askAtDoor, inSlices, lateDocument, lookAtDoor, openDoor, RELOAD_LOOKS, watchSetup, SLICE_MS, takeSeat, type Channel, type LateDocument, type Locks, type RoomMessage } from "./late-document.ts";

const tick = (ms = 0) => new Promise<void>((r) => setTimeout(r, ms));

/** A browser: Web Locks and channels shared by its windows. A window can be slow: its messages come late. */
function browser() {
  const held = new Map<string, boolean>();
  const queue = new Map<string, (() => void)[]>();
  const next = (name: string) => { held.set(name, false); queue.get(name)?.shift()?.(); };
  const locks: Locks = {
    request(name, o, fn) {
      return new Promise((done, failed) => {
        const run = () => { held.set(name, true); Promise.resolve(fn({})).then(() => { next(name); done(undefined); }); };
        if (!held.get(name)) return void queueMicrotask(() => (held.get(name) ? (o.ifAvailable ? done(fn(null)) : wait()) : run()));
        if (o.ifAvailable) return done(fn(null));
        wait();
        function wait() {
          const q = queue.get(name) ?? [];
          queue.set(name, q);
          q.push(run);
          o.signal?.addEventListener("abort", () => { q.splice(q.indexOf(run), 1); failed(new Error("aborted")); });
        }
      });
    },
  };
  const channels = new Set<{ room: string; c: Channel; slow: number }>();
  const log: string[] = [];
  const channel = (room: string, slow = 0): Channel => {
    const c: Channel = {
      onmessage: null,
      postMessage(m) {
        log.push(m.t);
        for (const x of channels) if (x.room === room && x.c !== c) setTimeout(() => x.c.onmessage?.({ data: m }), x.slow);
      },
      close() { channels.delete(me); },
    };
    const me = { room, c, slow };
    channels.add(me);
    return c;
  };
  return { locks, channel, log };
}
type Browser = ReturnType<typeof browser>;

/** The document last made, as room-windows.ts hands it on. */
const documents = new Map<string, string[]>();
/** A window as late-start.ts puts it together; the document is a list of who wrote what. */
async function openWindow(b: Browser, name: string, o: { slow?: number; edits?: string[]; fail?: string; file?: string | null; hangs?: boolean } = {}) {
  const seat = await takeSeat("r", b.locks);
  let doc: string[] | null = null;
  let made = 0;
  let file = o.file === undefined ? "v3" : o.file;
  let shut: (() => void) | undefined;
  let gone = false;
  const late: LateDocument<string[]> = lateDocument<string[]>({
    busy: () => false, listen: () => undefined, wait: tick,
    snapshot: () => [`by ${name}`, ...(o.edits ?? [])].join(),
    async build(s) {
      made++;
      await tick(o.slow ?? 1);
      if (o.hangs) await new Promise(() => undefined);
      if (o.fail) throw new Error(o.fail);
      doc = s.split(",");
      documents.set("last", doc);
      return { handle: doc, apply: () => undefined };
    },
    attached: () => undefined,
  });
  let refused = "";
  const joined = (async () => {
    if (seat.mine()) return;
    try {
      const got = await askAtDoor(b.channel("r", o.slow), seat, file!, (fn, ms) => { const t = setInterval(fn, ms / 50); return () => clearInterval(t); });
      if (got) { doc = documents.get("last")!; late.take(doc); }
    } catch (e) { refused = (e as Error).message; late.refuse(refused, seat.becomesMine); }
  })();
  void seat.becomesMine.then(() => { if (!gone) shut = openDoor(b.channel("r", o.slow), { file: async () => file, need: late.need }); });
  return { late, seat, joined, doc: () => doc, made: () => made, refused: () => refused, save: (f: string) => (file = f), close: () => { gone = true; late.stop(); shut?.(); seat.leave(); } };
}

test("one window: nothing is made until something needs it, then once", async () => {
  const w = await openWindow(browser(), "A");
  await w.joined;
  await tick(30);
  assert.deepEqual([w.late.state(), w.made()], ["none", 0]);
  await Promise.all([w.late.need(), w.late.need()]);
  assert.deepEqual([w.late.state(), w.made(), w.doc()], ["ready", 1, ["by A"]]);
  w.close();
});

for (const [what, slow] of [["both as fast", [0, 0]], ["the first held back in the background", [120, 0]], ["the second held back", [0, 120]]] as const)
  test(`two windows at the same moment, ${what}: one makes the document, the other has the same one and makes none`, async () => {
    const b = browser();
    const [x, y] = await Promise.all([openWindow(b, "A", { slow: slow[0], edits: ["moved in A"] }), openWindow(b, "B", { slow: slow[1], edits: ["moved in B"] })]);
    assert.equal([x, y].filter((w) => w.seat.mine()).length, 1, "one seat");
    const [first, second] = x.seat.mine() ? [x, y] : [y, x];
    await Promise.all([x.joined, y.joined]);
    assert.deepEqual(second.doc(), first.doc());
    assert.equal(first.made() + second.made(), 1);
    assert.ok(first.doc()!.some((e) => e.startsWith("moved in")), "with what was changed in the first before the second came");
    x.close(); y.close();
  });

test("a window that comes much later has the first one make it, with everything changed until then", async () => {
  const b = browser();
  const a = await openWindow(b, "A", { edits: ["an hour's work"] });
  await a.joined;
  await tick(20);
  const c = await openWindow(b, "C");
  await c.joined;
  assert.deepEqual([c.doc(), c.made(), a.made()], [["by A", "an hour's work"], 0, 1]);
  // And a third one, now that there is a document.
  const d = await openWindow(b, "D");
  await d.joined;
  assert.deepEqual([d.doc(), a.made()], [["by A", "an hour's work"], 1]);
  for (const w of [a, c, d]) w.close();
});

test("the first window goes while the second waits for it: the seat is the second's, and it makes its own when needed", async () => {
  const b = browser();
  const a = await openWindow(b, "A", { slow: 1500 });
  await a.joined;
  const c = await openWindow(b, "C");
  await tick(20);
  assert.equal(c.doc(), null);
  a.close();
  await c.joined;
  assert.deepEqual([c.seat.mine(), c.late.state()], [true, "none"]);
  await c.late.need();
  assert.deepEqual(c.doc(), ["by C"]);
  c.close();
});

test("the first can't make one: the second goes on without, says why, and may make its own only once the first is gone", async () => {
  const b = browser();
  const a = await openWindow(b, "A", { fail: "out of memory" });
  await a.joined;
  const c = await openWindow(b, "C");
  await c.joined;
  assert.equal(c.refused(), "out of memory");
  assert.equal(a.late.state(), "failed");
  await assert.rejects(c.late.need(), /out of memory/);
  assert.equal(c.made(), 0, "two documents of one board");
  a.close();
  await tick(5);
  await c.late.need();
  assert.deepEqual(c.doc(), ["by C"]);
  c.close();
});

test("a third window, after the first couldn't make one and is gone: the second has the seat now and answers", async () => {
  const b = browser();
  const a = await openWindow(b, "A", { fail: "out of memory" });
  await a.joined;
  const c = await openWindow(b, "C", { edits: ["drawn alone"] });
  await c.joined;
  a.close();
  await tick(5);
  const d = await openWindow(b, "D");
  await Promise.race([d.joined, tick(2000).then(() => assert.fail("the third window waits for ever"))]);
  assert.deepEqual([d.doc(), d.made()], [["by C", "drawn alone"], 0]);
  c.close(); d.close();
});

test("the first window never gets done with it: the second doesn't wait for ever, and goes on without its document", async () => {
  const b = browser();
  const a = await openWindow(b, "A", { hangs: true });
  await a.joined;
  const c = await openWindow(b, "C"); // its seconds are 20 ms here
  await Promise.race([c.joined, tick(5000).then(() => assert.fail("no limit"))]);
  assert.match(c.refused(), /isn't done after 90 s/);
  await assert.rejects(c.late.need());
  assert.equal(c.made(), 0);
  a.close(); c.close();
});

for (const had of [false, true])
  test(`the second window opened a newer version than the first (${had ? "which has a document" : "without a document yet"}): neither gets the other's board`, async () => {
    const b = browser();
    const a = await openWindow(b, "A", { file: "v3", edits: ["on version 3"] });
    await a.joined;
    if (had) await a.late.need();
    const c = await openWindow(b, "C", { file: "v4" });
    await c.joined;
    assert.match(c.refused(), /another version/);
    assert.equal(c.doc(), null, "version 3 over the colleague's version 4");
    assert.equal(a.made(), had ? 1 : 0);
    a.close(); c.close();
  });

for (const order of ["the same version first", "the other version first"] as const)
  test(`three windows, ${order}: the board goes to the one that opened the same version, the refusal to the other`, async () => {
    const b = browser();
    const a = await openWindow(b, "A", { slow: 30, edits: ["unsaved"] }); // it takes a while, so both wait together
    await a.joined;
    const files = order === "the same version first" ? ["v3", "v4"] : ["v4", "v3"];
    const [x, y] = [await openWindow(b, "X", { file: files[0] }), await openWindow(b, "Y", { file: files[1] })];
    await Promise.all([x.joined, y.joined]);
    const [same, other] = files[0] === "v3" ? [x, y] : [y, x];
    assert.deepEqual([same.doc(), same.refused()], [["by A", "unsaved"], ""]);
    assert.equal(other.doc(), null, "the old board over the new version");
    assert.match(other.refused(), /another version/);
    for (const w of [a, x, y]) w.close();
  });

test("only the window with the seat refuses: one that still has the file from before a save doesn't speak", async () => {
  const b = browser();
  const a = await openWindow(b, "A");
  const c = await openWindow(b, "C");
  await Promise.all([a.joined, c.joined]);
  a.save("v3 saved"); // C's copy of the file is the old one
  const d = await openWindow(b, "D", { file: "v3 saved" });
  await d.joined;
  assert.deepEqual([d.doc(), d.refused()], [["by A"], ""]);
  for (const w of [a, c, d]) w.close();
});

test("the window that was making it goes: who waited asks the next one at once", async () => {
  const b = browser();
  const a = await openWindow(b, "A", { hangs: true });
  await a.joined;
  const c = await openWindow(b, "C", { file: "v4" });
  await c.joined;
  const d = await openWindow(b, "D", { file: "v4" });
  assert.equal(d.doc(), null);
  a.close(); // the seat is C's, which D hasn't asked yet
  await Promise.race([d.joined, tick(1000).then(() => assert.fail("still waiting for the one that is gone"))]);
  assert.deepEqual(d.doc(), ["by C"]);
  c.close(); d.close();
});

test("the first window doesn't know which version it has: nobody gets its document", async () => {
  const b = browser();
  const a = await openWindow(b, "A", { file: null });
  await a.joined;
  const c = await openWindow(b, "C");
  await c.joined;
  assert.match(c.refused(), /another version/);
  a.close(); c.close();
});

test("it fails after KiCad's snapshot: a later change is still told, so nothing checked before counts", async () => {
  let report: (j: string) => void = () => undefined;
  let touched = 0;
  const l = lateDocument<string>({ busy: () => false, wait: tick, listen: (r) => (report = r), snapshot: () => "s", build: async () => { throw new Error("no"); }, attached: () => undefined, touched: () => touched++ });
  await assert.rejects(l.need());
  report("x");
  assert.equal(touched, 1);
});

test("KiCad's reports: heard from before its snapshot, kept while the document is made, applied in order after it", async () => {
  let report: (j: string) => void = () => assert.fail("nobody listens");
  const applied: string[] = [];
  const order: string[] = [];
  let go!: () => void;
  const l = lateDocument<string>({
    busy: () => false, wait: tick,
    listen: (r) => { order.push("listen"); report = r; },
    snapshot: () => (order.push("snapshot"), "s"),
    build: async () => { await new Promise<void>((r) => (go = r)); return { handle: "h", apply: (j) => applied.push(j) }; },
    attached: () => assert.deepEqual(applied, ["1", "2"], "the document is shown with them"),
  });
  const p = l.need();
  await tick();
  assert.deepEqual(order, ["listen", "snapshot"]);
  report("1"); report("2");
  assert.deepEqual(applied, []);
  go();
  await p;
  report("3");
  assert.deepEqual(applied, ["1", "2", "3"]);
});

test("KiCad is busy (it opens the file, applies a change): it isn't asked before it is done", async () => {
  let busy = 3;
  const l = lateDocument<string>({ busy: () => busy-- > 0, wait: () => tick(), listen: () => undefined, snapshot: () => (assert.ok(busy < 0), "s"), build: async () => ({ handle: "h", apply: () => undefined }), attached: () => undefined });
  assert.equal(await l.need(), "h");
});

test("the first window's page stands still: the second is there after 25 s; one that is at it for longer is waited for, up to 90 s", async () => {
  for (const [works, min, max, why] of [[false, 24, 26, /hasn't answered for 25 s/], [true, 89, 91, /isn't done after 90 s/]] as const) {
    const b = browser();
    const door = b.channel("r");
    if (works) openDoor(door, { file: async () => "v3", need: () => new Promise(() => undefined) });
    let beat!: () => void, seconds = 0, why2 = "";
    void askAtDoor(b.channel("r"), { becomesMine: new Promise(() => undefined) }, "v3", (fn) => ((beat = fn), () => undefined)).catch((e: Error) => (why2 = e.message));
    for (; !why2 && seconds < 200; seconds++) { beat(); await tick(1); await tick(1); }
    assert.match(why2, why);
    assert.ok(seconds >= min && seconds <= max, `${seconds} s`);
  }
});

test("a board that takes 40 s to prepare is waited for", async () => {
  const b = browser();
  let made!: () => void;
  openDoor(b.channel("r"), { file: async () => "v3", need: () => new Promise<void>((r) => (made = r)) });
  let beat!: () => void, got: unknown = null;
  const p = askAtDoor(b.channel("r"), { becomesMine: new Promise(() => undefined) }, "v3", (fn) => ((beat = fn), () => undefined)).then((x) => (got = x), (e: Error) => (got = e.message));
  for (let s = 0; s < 40; s++) { beat(); await tick(1); await tick(1); }
  assert.equal(got, null);
  made();
  await p;
  assert.equal(got, true);
});

test("a window that only looks: the board's document is made for it, whether it or the one that edits comes first; another version's isn't", async () => {
  for (const first of ["looks", "edits"] as const) {
    const b = browser();
    const look = (f: string | null) => lookAtDoor(b.channel("r"), async () => f);
    const close = first === "looks" ? look("v3") : null;
    const a = await openWindow(b, "A");
    await a.joined;
    const close2 = close ?? look("v3");
    await tick(20);
    assert.deepEqual([a.late.state(), a.made()], ["ready", 1], first);
    close2(); a.close();
  }
  for (const f of ["v2", null]) {
    const b = browser();
    const a = await openWindow(b, "A"), close = lookAtDoor(b.channel("r"), async () => f);
    await tick(20);
    assert.equal(a.made(), 0);
    close(); a.close();
  }
});

for (const [times, what] of [[1, "once"], [7, "seven times"]] as const)
  test(`the browser refuses the lock ${what}: the window gets the seat all the same, and its document`, async () => {
    const b = browser();
    const real = b.locks.request;
    let n = 0;
    b.locks.request = (...x) => (n++ < times ? Promise.reject(new TypeError("The provided callback is no longer runnable.")) : real(...x));
    const a = await openWindow(b, "A");
    await Promise.race([a.joined, tick(4000)]);
    assert.equal(a.seat.mine(), true);
    await a.late.need();
    assert.deepEqual(a.doc(), ["by A"]);
    a.close();
  });

test("what hangs on the document can't be set up: the document isn't used, nor shared, and the next one who asks tries again", async () => {
  const dropped: string[] = [];
  let n = 0;
  const l = lateDocument<string>({ busy: () => false, wait: tick, listen: () => undefined, snapshot: () => "s", build: async () => ({ handle: `h${++n}`, apply: () => undefined }), attached: () => { if (n === 1) throw new Error("no presence"); }, drop: (h) => dropped.push(h) });
  await assert.rejects(l.need(), /no presence/);
  assert.deepEqual([dropped, l.state(), l.why()], [["h1"], "failed", "no presence"]);
  assert.equal(await l.need(), "h2");
  assert.deepEqual(dropped, ["h1"]);
});

test("the editor closes while the document is made: what was made is dropped", async () => {
  const dropped: string[] = [];
  const l: LateDocument<string> = lateDocument<string>({ busy: () => false, wait: tick, listen: () => undefined, snapshot: () => "s", build: async () => { l.stop(); return { handle: "h", apply: () => undefined }; }, attached: () => assert.fail("shown"), drop: (h) => dropped.push(h) });
  await assert.rejects(l.need());
  assert.deepEqual(dropped, ["h"]);
});

/** KiCad's part: its settings, written into the file with OK only once its snapshot was taken (then what it has counts as written). */
function kicad() {
  const k = { memory: "a", file: "a", hears: false, open: false, said: 0, failed: 0, busy: false, broken: false,
    ok(v: string) { k.memory = v; k.open = false; if (k.hears) k.file = v; },
    /** Another window's change: KiCad reads the file again. */
    reload(v: string) { k.file = v; k.memory = v; } };
  let touched = 0;
  const late = lateDocument<string>({ busy: () => k.busy, wait: tick, listen: () => undefined, snapshot: () => { if (k.broken) throw new Error("memory"); k.hears = true; k.file === k.memory || (k.file = k.file); return "s"; }, build: async () => ({ handle: "h", apply: () => undefined }), attached: () => undefined, touched: () => touched++ });
  const setup = watchSetup({ open: () => k.open, settings: () => k.memory, hear: late.hear, unwritten: () => k.said++, failed: () => k.failed++ });
  return { k, late, setup };
}
test("Board Setup on a big board without its document: KiCad reports from before OK, so what is set is in the file, and a change of the schematic's doesn't undo it", () => {
  const { k, late, setup } = kicad();
  assert.equal(setup.look(), false);
  assert.equal(k.hears, false, "nothing while no dialog is open: a snapshot of a big board takes a while");
  k.open = true;
  k.busy = true;
  assert.equal(setup.look(), false);
  k.busy = false;
  assert.equal(setup.look(), true, "looked at again until it is so");
  assert.ok(k.hears && k.open, "before OK");
  k.ok("b");
  assert.equal(k.file, "b");
  assert.deepEqual([late.state(), k.said], ["none", 0], "no document was made for it");
});
test("a net class assigned in another dialog: written with the board only, so it is said, once for each change; what another window changed isn't", () => {
  const { k, setup } = kicad();
  setup.look();
  k.memory = "b";
  for (let i = 0; i < 5; i++) setup.look();
  assert.equal(k.said, 1);
  setup.reloaded();
  setup.look();
  k.reload("c"); // a moment later
  for (let i = 0; i < RELOAD_LOOKS + 3; i++) setup.look();
  assert.equal(k.said, 1);
  k.memory = "d";
  setup.look();
  assert.equal(k.said, 2);
});
test("KiCad's reports can't be switched on (no memory): what is set in Board Setup is said to wait for the board's save", () => {
  const { k, setup } = kicad();
  k.broken = true;
  k.open = true;
  for (let i = 0; i < 3; i++) assert.equal(setup.look(), false);
  k.ok("b");
  setup.look();
  assert.deepEqual([k.failed, k.file, k.said], [1, "a", 1]);
});

test("another window's document is taken over while this one's waits for KiCad: it is that one, and none is made", async () => {
  let busy = true, built = 0;
  const l = lateDocument<string>({ busy: () => busy, wait: () => tick(), listen: () => undefined, snapshot: () => "s", build: async () => (built++, { handle: "own", apply: () => undefined }), attached: () => undefined });
  const asked = l.need();
  await tick();
  l.take("theirs");
  busy = false;
  assert.deepEqual([await asked, await l.need(), l.state(), built], ["theirs", "theirs", "ready", 0]);
});

test("a slice ends soon after its time, and stops when told", async () => {
  let t = 0, turns = 0, steps = 0;
  const d = { now: () => t, turn: async () => void turns++, stopped: () => turns >= 3 };
  assert.equal(await inSlices(() => { steps++; t += 10; return false; }, d), false);
  assert.deepEqual([turns, steps], [3, 3 * Math.ceil(SLICE_MS / 10)]);
  assert.equal(await inSlices(() => true, { ...d, stopped: () => false }), true);
});
void (0 as unknown as RoomMessage);

test("KiCad hasn't opened the board (Cancel in its question): the empty one is never made into a document, whoever asks, and it is said why", async () => {
  let busy = true, not = false, looked = 0;
  const said: (string | null)[] = [];
  const l = lateDocument<string>({ busy: () => busy, notOpened: () => not, wait: () => tick(), listen: () => undefined, snapshot: () => (looked++, "s"), build: async () => ({ handle: "h", apply: () => undefined }), attached: () => assert.fail("shown"), changed: (s, w) => said.push(s, w) });
  // The schematic beside it asks while KiCad's question is still open.
  const asked = assert.rejects(l.need(), /hasn't opened the board/);
  await tick(20);
  not = true;
  busy = false;
  await asked;
  await assert.rejects(l.need(), /hasn't opened the board/);
  assert.equal(looked, 0, "KiCad isn't even asked for its items");
  assert.deepEqual([l.state(), said.at(-1)], ["failed", "KiCad hasn't opened the board"]);
});
