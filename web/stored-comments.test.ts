import assert from "node:assert/strict";
import { test } from "node:test";
import { type Answer, CommentError, createStoredComments, type Items, MARK_MS, MOVE_MS, type Op, ORPHAN_MS, POLL_MS, type StoredThread } from "./stored-comments.ts";

/** A server as ecadComments.ts is one, with a line that can break before or after it has stored something. */
class Server {
  threads: StoredThread[] = [];
  taken = new Set<string>();
  ops: Op[] = [];
  line: "up" | "down" | "answer lost" = "up";
  refuse: ((op: Op, me: string) => CommentError | null) | null = null;
  loads = 0;
  answer(me: string): Answer {
    const threads = structuredClone(this.threads);
    for (const t of threads) {
      t.can = { move: t.author === me, resolve: t.author === me };
      for (const m of t.messages) m.can = { edit: m.author === me && !m.deleted, remove: m.author === me && !m.deleted };
    }
    return { me, can: { comment: me !== "visitor" }, threads };
  }
  async load(me: string) {
    this.loads++;
    await null;
    if (this.line === "down") throw new CommentError(0, "no line");
    return this.answer(me);
  }
  find(id: string) {
    const t = this.threads.find((x) => x.id === id);
    if (!t) throw new CommentError(404, "That comment is gone.");
    return t;
  }
  async send(me: string, op: Op, whose = me) {
    await null;
    if (this.line === "down") throw new CommentError(0, "no line");
    if (whose !== me) throw new CommentError(409, "Somebody else is signed in now.", "other-user");
    const no = this.refuse?.(op, me);
    if (no) throw no;
    this.ops.push(structuredClone(op));
    const message = (id: string, body: string, createdAt: number) => ({ id, author: me, body, createdAt, editedAt: null, deleted: false, can: { edit: false, remove: false } });
    if (op.op === "create" && !this.taken.has(op.client)) this.threads.push({ id: op.client, file: op.file, number: 1, version: 1, ...op.place, author: me, createdAt: 1000, resolved: false, resolvedBy: null, can: { move: false, resolve: false }, messages: [message(op.client, op.body, 1000)] });
    if (op.op === "reply" && !this.taken.has(op.client)) this.find(op.thread).messages.push(message(op.client, op.body, 2000));
    if (op.op === "create" || op.op === "reply") this.taken.add(op.client);
    if (op.op === "edit") this.find(op.thread).messages.find((m) => m.id === op.message)!.body = op.body;
    if (op.op === "move") Object.assign(this.find(op.thread), { item: undefined, offset: undefined }, op.place);
    if (op.op === "resolve") this.find(op.thread).resolved = op.resolved;
    if (op.op === "remove") {
      const t = this.find(op.thread);
      t.messages = t.messages.filter((m) => m.id !== op.message);
      this.threads = this.threads.filter((x) => x.messages.length);
    }
    if (this.line === "answer lost") throw new CommentError(0, "no answer");
    return this.answer(me);
  }
}
class Store {
  map = new Map<string, string>();
  full = false;
  get length() { return this.map.size; }
  key(n: number) { return [...this.map.keys()][n] ?? null; }
  getItem(k: string) { return this.map.get(k) ?? null; }
  setItem(k: string, v: string) { if (this.full) throw new Error("full"); this.map.set(k, v); }
  removeItem(k: string) { this.map.delete(k); }
  /** What waits to be sent. */
  get waiting() { return [...this.map.keys()].filter((k) => k.startsWith("is1-ecad-comment:")).length; }
}
let clock = 100_000, ids = 0;
let timers: { at: number; fn: () => void }[] = [];
const settle = async () => { for (let i = 0; i < 60; i++) await null; };
async function pass(ms: number) {
  const until = clock + ms;
  for (;;) {
    await settle();
    const t = timers.filter((x) => x.at <= until).sort((a, b) => a.at - b.at)[0];
    if (!t) break;
    timers = timers.filter((x) => x !== t);
    clock = Math.max(clock, t.at);
    t.fn();
  }
  clock = until;
  await settle();
}
/** Who is signed in, when that changes while a page is open. */
const session = { user: null as string | null };
interface Pin { id: string; x: number; y: number; unread: boolean }
function open(server: Server, o: { me?: string; store?: Store | null; file?: string; items?: Items | null; visible?: () => boolean } = {}) {
  const me = o.me ?? "Ana", errors: string[] = [], pins: Pin[][] = [], heard: string[] = [];
  let available: boolean | null = null;
  const c = createStoredComments(
    {
      load: () => server.load(session.user ?? me), send: (op, whose) => server.send(session.user ?? me, op, whose), storage: (o.store === undefined ? new Store() : o.store) as never, project: "7-abc", user: me.toLowerCase(),
      words: { notSaved: "not saved", deleted: "(deleted)", retry: (w) => `trying again: ${w}`, refused: (w) => `not saved: ${w}`, offline: "no comments right now" },
      iuPerMm: 1e6, newId: () => `number-${String(++ids).padStart(4, "0")}`, now: () => clock,
      after: (fn, ms) => { const t = { at: clock + ms, fn }; timers.push(t); return () => void (timers = timers.filter((x) => x !== t)); },
      visible: o.visible ?? (() => true), tellOthers: () => heard.push("told"), setPins: (j) => pins.push(JSON.parse(j).pins), jump: () => undefined, colorOf: () => "#123456", available: (y) => (available = y),
    },
    { file: o.file ?? "a.kicad_pcb", items: o.items ?? null },
  );
  c.subscribeErrors((m) => errors.push(m));
  return { c, errors, pins, heard, available: () => available, texts: () => c.threads().map((t) => t.messages.map((m) => m.body)) };
}
const at = (x: number, y: number) => ({ pos: { x: x * 1e6, y: y * 1e6 } });
const bodies = (server: Server) => server.threads.map((t) => t.messages.map((m) => m.body));

test("written, kept, and there for another user; places in mm, the author's own name in the editor", async () => {
  const server = new Server(), store = new Store(), a = open(server, { store });
  await settle();
  const id = a.c.create(a.c.anchorAt({ x: 12.5e6, y: 7e6 }, 1e6), "Too close");
  assert.deepEqual(a.texts(), [["Too close"]], "shown at once");
  assert.equal(store.waiting, 1, "kept in the browser until it is stored");
  await settle();
  assert.equal(store.waiting, 0);
  assert.deepEqual(server.threads.map((t) => [t.id, t.file, t.at]), [[id, "a.kicad_pcb", [12.5, 7]]]);
  assert.equal(a.c.notSaved(id), null);
  assert.equal(a.c.threads()[0]!.createdBy, "ana", "as the editor calls its own user");
  const b = open(server, { me: "Bob" });
  await settle();
  assert.deepEqual(b.texts(), [["Too close"]]);
  assert.deepEqual([b.pins.at(-1)![0]!.x, b.pins.at(-1)![0]!.unread], [12.5e6, true]);
  b.c.markSeen(id);
  assert.equal(b.pins.at(-1)![0]!.unread, false);
  assert.deepEqual([b.c.canEditMessage({ id }, id), b.c.canRemoveMessage({ id }, id), b.c.canManageThread({ id }), b.c.canMoveThread({ id })], [false, false, false, false]);
  assert.equal(b.c.edit(id, id, "Mine now"), false);
  assert.equal(b.c.remove(id, id), false);
});

test("no line: it stays, says so, survives the page, and is stored once, also when only the answer was lost", async () => {
  const server = new Server(), store = new Store(), a = open(server, { store });
  await settle();
  server.line = "answer lost";
  const id = a.c.create(at(1, 1), "One");
  await settle();
  assert.equal(server.threads.length, 1);
  assert.equal(a.c.notSaved(id), "not saved");
  assert.equal(a.errors.length, 1);
  server.line = "down";
  a.c.reply(id, "Two");
  await pass(20_000);
  assert.equal(a.errors.length, 1, "said once, not at every try");
  a.c.destroy();
  timers = [];
  // The browser opened again, still without a line, then with one. Until the server says who is there, nobody sees or writes anything.
  const b = open(server, { store });
  await settle();
  assert.deepEqual([b.texts(), b.available(), b.pins.length, b.c.create(at(1, 1), "too early")], [[], null, 0, ""]);
  server.line = "up";
  await pass(10_000);
  assert.deepEqual([b.texts(), b.available()], [[["One", "Two"]], true]);
  assert.deepEqual(bodies(server), [["One", "Two"]]);
  assert.equal(store.waiting, 0);
  assert.equal(b.c.notSaved(id), null);
});

test("refused for good: the words stay with the reason, what hangs on them waits, and they go through once they may", async () => {
  const server = new Server(), store = new Store(), a = open(server, { store });
  await settle();
  server.refuse = (op) => (op.op === "create" ? new CommentError(409, "Version 2 is released") : null);
  const id = a.c.create(at(1, 1), "Late");
  a.c.reply(id, "And this");
  await pass(60_000);
  assert.equal(a.c.notSaved(id), "not saved: Version 2 is released");
  assert.equal(server.ops.length, 0, "no reply to a comment that isn't there");
  assert.deepEqual(a.texts(), [["Late", "And this"]]);
  server.refuse = null;
  assert.equal(a.c.edit(id, id, "Late, changed"), true);
  await settle();
  assert.deepEqual(bodies(server), [["Late, changed", "And this"]]);
  assert.equal(store.waiting, 0);
});

test("the thread is deleted meanwhile: a reply's words stay with their author, at its place, until they delete them", async () => {
  const server = new Server(), a = open(server), b = open(server, { me: "Bob" });
  await settle();
  const id = a.c.create(at(3, 4), "First");
  await settle();
  b.c.look();
  await settle();
  server.line = "down";
  b.c.reply(id, "Long answer");
  await settle();
  server.line = "up";
  a.c.deleteThread(id);
  await settle();
  b.c.look();
  await settle();
  assert.equal(server.threads.length, 0);
  assert.deepEqual(b.texts(), [["Long answer"]]);
  const left = b.c.threads()[0]!;
  assert.deepEqual([left.world.x, left.world.y], [3e6, 4e6]);
  assert.match(b.c.notSaved(left.messages[0]!.id)!, /That comment is gone/);
  assert.equal(b.c.remove(left.id, left.messages[0]!.id), "thread-deleted");
  assert.deepEqual(b.texts(), []);
});

test("changed and deleted before it was stored: only the last state is sent, or nothing", async () => {
  const server = new Server(), store = new Store(), a = open(server, { store });
  await settle();
  server.line = "down";
  const id = a.c.create(at(1, 1), "a"), gone = a.c.create(at(2, 2), "b");
  await settle(); // the first is being tried
  a.c.edit(gone, gone, "b2");
  a.c.edit(id, id, "a2");
  a.c.edit(id, id, "a3");
  a.c.reply(gone, "to b");
  assert.equal(a.c.remove(gone, gone), "thread-deleted");
  server.line = "up";
  a.c.look();
  await settle();
  assert.deepEqual(bodies(server), [["a3"]]);
  assert.deepEqual(server.ops.map((o) => o.op), ["create", "edit"], "the first was sent once already: its correction follows it");
  assert.equal(store.waiting, 0);
});

test("changed or deleted while it is on its way: the change follows, nothing comes back", async () => {
  const server = new Server(), a = open(server);
  await settle();
  const id = a.c.create(at(1, 1), "first words"); // being sent
  a.c.edit(id, id, "better words");
  await settle();
  assert.deepEqual(bodies(server), [["better words"]]);
  const other = a.c.create(at(2, 2), "gone at once");
  assert.equal(a.c.remove(other, other), "thread-deleted");
  assert.deepEqual(a.texts(), [["better words"]]);
  await settle();
  assert.deepEqual(bodies(server), [["better words"]]);
  assert.deepEqual(a.texts(), [["better words"]]);
});

test("stored, but the answer was lost: corrected words get there, a moved pin moves, and a deleted comment is gone for everybody", async () => {
  for (const kind of ["edit", "move", "remove", "reply edit", "reply remove"]) {
    const server = new Server(), store = new Store(), a = open(server, { store });
    await settle();
    const root = a.c.create(at(1, 1), "root");
    await settle();
    server.line = "answer lost";
    const id = kind.startsWith("reply") ? (a.c.reply(root, "first words"), a.c.threads()[0]!.messages[1]!.id) : a.c.create(at(2, 2), "first words");
    await settle();
    const thread = kind.startsWith("reply") ? root : id;
    if (kind.endsWith("edit")) a.c.edit(thread, id, "corrected words");
    if (kind === "move") a.c.moveThread(thread, at(7, 8));
    if (kind.endsWith("remove")) assert.ok(a.c.remove(thread, id));
    // The page may even be closed and opened in between.
    if (kind !== "move") {
      a.c.destroy();
      timers = [];
    }
    server.line = "up";
    const b = kind === "move" ? a : open(server, { store });
    b.c.look();
    await pass(10_000);
    const all = bodies(server).flat();
    assert.deepEqual(all, kind.endsWith("remove") ? ["root"] : ["root", kind.endsWith("edit") ? "corrected words" : "first words"], kind);
    if (kind === "move") assert.deepEqual(server.threads[1]!.at, [7, 8]);
    assert.equal(store.waiting, 0, kind);
    b.c.destroy();
    timers = [];
  }
});

test("somebody else signs in while the page is open: the words wait for their author and never get another name", async () => {
  const server = new Server(), store = new Store(), a = open(server, { store });
  await settle();
  server.line = "down";
  a.c.create(at(1, 1), "Ana's");
  await settle();
  server.line = "up";
  session.user = "Bob";
  a.c.look();
  await pass(3 * POLL_MS);
  assert.deepEqual([server.threads.length, store.waiting], [0, 1]);
  assert.deepEqual([a.texts(), a.available(), a.pins.at(-1)], [[], false, []], "Bob sees nothing of hers on that page");
  assert.equal(a.c.create(at(2, 2), "Bob's, on her page"), "");
  // She signs in again: hers go through, under her name.
  session.user = null;
  a.c.look();
  await pass(10_000);
  assert.deepEqual(server.threads.map((t) => [t.author, t.messages[0]!.body]), [["Ana", "Ana's"]]);
  assert.equal(a.available(), true);
  a.c.destroy();
  timers = [];
});

test("stored, the answer lost, then a refusal: the correction still follows as an action of its own", async () => {
  const server = new Server(), a = open(server);
  await settle();
  server.line = "answer lost";
  const id = a.c.create(at(1, 1), "first words");
  await settle();
  server.line = "up";
  session.user = "Bob";
  await pass(10_000);
  session.user = null;
  a.c.look();
  await pass(10_000);
  assert.ok(a.c.edit(id, id, "corrected words"));
  await pass(10_000);
  assert.deepEqual(bodies(server), [["corrected words"]]);
  a.c.destroy();
  timers = [];
});

test("another window sends an entry this one still holds: its author's correction and end are not lost here", async () => {
  for (const kind of ["edit", "remove"]) {
    const server = new Server(), store = new Store(), one = open(server, { store }), two = open(server, { store });
    await settle();
    server.line = "down";
    const id = one.c.create(at(1, 1), "first words");
    await settle();
    const held = timers;
    timers = [];
    clock += 10 * 60_000;
    server.line = "up";
    two.c.look(); // an old entry of another window: taken over
    await settle();
    two.c.look();
    await settle();
    assert.deepEqual(bodies(server), [["first words"]]);
    timers = held;
    if (kind === "edit") assert.ok(one.c.edit(id, id, "corrected words"));
    else assert.ok(one.c.remove(id, id));
    await pass(60_000);
    assert.deepEqual(bodies(server), kind === "edit" ? [["corrected words"]] : [], kind);
    assert.equal(store.waiting, 0);
    one.c.destroy();
    two.c.destroy();
    timers = [];
  }
});

test("two windows hold the same entry: what one has changed or finished is not undone by the other's copy", async () => {
  const server = new Server(), store = new Store(), one = open(server, { store });
  await settle();
  const id = one.c.create(at(1, 1), "a");
  await settle();
  server.line = "down";
  one.c.edit(id, id, "b");
  await settle();
  const two = open(server, { store }); // takes the entry over at its start
  await settle();
  one.c.edit(id, id, "c");
  await settle();
  server.line = "up";
  one.c.look();
  await settle();
  assert.deepEqual(bodies(server), [["c"]]);
  two.c.look();
  await settle();
  assert.deepEqual([bodies(server), two.texts()], [[["c"]], [["c"]]]);
  one.c.destroy();
  two.c.destroy();
  timers = [];
});

test("an answer that is dropped because a newer question was answered with an older state: asked again at once", async () => {
  const server = new Server(), a = open(server);
  await settle();
  let free!: () => void;
  const real = server.send.bind(server);
  server.send = async (me, op, whose) => {
    const answer = await real(me, op, whose);
    await new Promise<void>((r) => (free = r));
    return answer;
  };
  const old = server.answer("Ana"), load = server.load.bind(server);
  a.c.create(at(1, 1), "mine");
  await settle();
  server.load = async () => old;
  a.c.look();
  await settle();
  server.load = load;
  free();
  await settle();
  assert.deepEqual(a.texts(), [["mine"]]);
  a.c.destroy();
  timers = [];
});

test("a pin is dragged: stored once, when it lies still; with an item it follows it, and stays where it was once the item is gone", async () => {
  const where = new Map([["item-1", { x: 10, y: 10 }]]);
  const items: Items = { posOf: (u) => where.get(u) ?? null, nearest: (p, max) => (Math.hypot(p.x - 10, p.y - 10) <= max ? { uuid: "item-1", x: 10, y: 10, side: "back" } : null) };
  const server = new Server(), a = open(server, { items });
  await settle();
  const id = a.c.create(at(1, 1), "x");
  await settle();
  for (let i = 0; i < 30; i++) {
    a.c.moveThread(id, at(1 + i, 1));
    await pass(60);
  }
  a.c.moveThread(id, a.c.anchorAt({ x: 11e6, y: 10.5e6 }, 2e6));
  assert.equal(a.c.threads()[0]!.world.x, 11e6);
  await pass(2 * MOVE_MS + 100);
  assert.deepEqual(server.ops.slice(1), [{ op: "move", thread: id, place: { at: [11, 10.5], item: "item-1", offset: [1, 0.5], side: "back" } }]);
  where.set("item-1", { x: 20, y: 30 });
  a.c.itemsMoved();
  assert.deepEqual(a.c.threads()[0]!.world, { x: 21e6, y: 30.5e6 });
  where.clear();
  a.c.itemsMoved();
  assert.deepEqual([a.c.threads()[0]!.world, a.c.threads()[0]!.detached], [{ x: 11e6, y: 10.5e6 }, false]);
});

test("each sheet shows its own; one without a place is listed and has no pin", async () => {
  const server = new Server(), a = open(server, { file: "a.kicad_sch" });
  await settle();
  a.c.create(at(1, 1), "on a");
  a.c.show("b.kicad_sch", null);
  a.c.create(at(2, 2), "on b");
  await settle();
  assert.deepEqual(server.threads.map((t) => t.file), ["a.kicad_sch", "b.kicad_sch"]);
  assert.deepEqual(a.texts(), [["on b"]]);
  server.threads.push({ ...server.threads[1]!, id: "r7", at: null, messages: [{ ...server.threads[1]!.messages[0]!, id: "r7", body: "from Review" }] });
  a.c.look();
  await settle();
  assert.deepEqual(a.texts(), [["on b"], ["from Review"]]);
  assert.equal(a.pins.at(-1)!.length, 1);
  a.c.jumpTo("r7");
});

test("others' comments come by themselves while the window is looked at; an older answer never hides a newer one", async () => {
  const server = new Server();
  let looked = true;
  const a = open(server, { visible: () => looked }), b = open(server, { me: "Bob" });
  await settle();
  b.c.create(at(1, 1), "hello");
  await settle();
  assert.deepEqual([b.heard.length, a.texts().length], [1, 0]);
  await pass(POLL_MS + 10);
  assert.deepEqual(a.texts(), [["hello"]]);
  b.c.destroy();
  timers = [];
  const c = open(server, { visible: () => looked });
  await settle();
  looked = false;
  const before = server.loads;
  await pass(10 * POLL_MS);
  assert.equal(server.loads, before, "nobody looks: nobody asks");
  c.c.destroy();
  // The answer to a question asked before the comment was sent comes after it.
  const slow = new Server(), s = open(slow);
  await settle();
  let free!: () => void;
  slow.load = async (me) => {
    const old = slow.answer(me);
    await new Promise<void>((r) => (free = r));
    return old;
  };
  s.c.look();
  await settle();
  s.c.create(at(1, 1), "new");
  await settle();
  free();
  await settle();
  assert.deepEqual(s.texts(), [["new"]]);
  timers = [];
});

test("nobody's words are sent under another's name, and a dead window's are taken over", async () => {
  const server = new Server(), store = new Store(), a = open(server, { store });
  await settle();
  server.line = "down";
  a.c.create(at(1, 1), "Ana's");
  await settle();
  a.c.destroy();
  timers = [];
  // "ANA" is somebody else whom the editor calls the same, on the same browser.
  server.line = "up";
  const other = open(server, { me: "ANA", store });
  await pass(ORPHAN_MS + POLL_MS);
  assert.deepEqual([server.threads.length, other.texts()], [0, []]);
  other.c.destroy();
  const b = open(server, { store });
  await settle();
  assert.deepEqual(server.threads.map((t) => [t.author, t.messages[0]!.body]), [["Ana", "Ana's"]]);
  b.c.destroy();
  timers = [];
  const two = new Store(), w1 = open(server, { store: two }), w2 = open(server, { store: two });
  await settle();
  server.line = "down";
  w1.c.create(at(5, 5), "left behind");
  await settle();
  w1.c.destroy();
  server.line = "up";
  await pass(ORPHAN_MS + 2 * POLL_MS);
  assert.ok(server.threads.some((t) => t.messages[0]!.body === "left behind"));
  assert.ok(w2.texts().flat().includes("left behind"));
  timers = [];
});

test("a browser that keeps nothing: the page knows that words would be lost with it", async () => {
  const server = new Server(), full = new Store();
  full.full = true;
  for (const store of [full, null]) {
    const w = open(server, { store });
    await settle();
    server.line = "down";
    assert.equal(w.c.unkept(), false);
    w.c.create(at(1, 1), "only here");
    assert.equal(w.c.unkept(), true);
    server.line = "up";
    await pass(10_000);
    assert.equal(w.c.unkept(), false);
    w.c.destroy();
    timers = [];
  }
});

test("a demo visitor has no comments; the mark comes only when it takes long; a tick that is refused goes back", async () => {
  const server = new Server(), kept = new Store(), v = open(server, { me: "visitor", store: kept });
  assert.equal(v.c.create(at(1, 1), "before the first answer"), "");
  await settle();
  assert.equal(v.c.create(at(1, 1), "after it"), "");
  await pass(5 * POLL_MS);
  assert.deepEqual([v.available(), kept.map.size, server.loads, v.pins.length], [false, 0, 1, 0], "nothing left behind, nothing asked again");
  const a = open(server);
  await settle();
  assert.equal(a.available(), true);
  let free!: () => void;
  const real = server.send.bind(server);
  server.send = async (me, op, whose) => {
    await new Promise<void>((r) => (free = r));
    return real(me, op, whose);
  };
  const id = a.c.create(at(1, 1), "slow");
  assert.equal(a.c.notSaved(id), null);
  await pass(MARK_MS + 100);
  assert.equal(a.c.notSaved(id), "not saved");
  free();
  await settle();
  assert.equal(a.c.notSaved(id), null);
  server.send = real;
  server.refuse = (op) => (op.op === "resolve" ? new CommentError(403, "Only its author") : null);
  a.c.setResolved(id, true);
  assert.equal(a.c.threads()[0]!.resolved, true);
  await settle();
  assert.deepEqual([a.c.threads()[0]!.resolved, a.errors.at(-1)], [false, "Only its author"]);
  timers = [];
});
