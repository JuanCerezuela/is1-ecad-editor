// Unit test of the host bridge's "settled" messages (host-bridge.ts with engine-settled.ts): the
// started bridge says it once after "ready", after each tool call's "result" (with the call's id,
// never before the result, and not while another call runs) and in answer to "settle".
//   node --test --import tsx scripts/is1-ecad/web/host-bridge-settled.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(path.join(tmpdir(), "is1-host-bridge-settled-"));
copyFileSync(path.join(here, "host-bridge.ts"), path.join(dir, "host-bridge.ts"));
copyFileSync(path.join(here, "agent-safety.ts"), path.join(dir, "agent-safety.ts"));
copyFileSync(path.join(here, "save-failure.ts"), path.join(dir, "is1-save-failure.ts"));
copyFileSync(path.join(here, "demo-lock.ts"), path.join(dir, "is1-demo-lock.ts"));
copyFileSync(path.join(here, "engine-settled.ts"), path.join(dir, "is1-engine-settled.ts"));
writeFileSync(path.join(dir, "is1-project-file-sync.ts"), "export const startProjectFileSync = () => undefined;\n");
writeFileSync(path.join(dir, "error-reporting.ts"), 'export const currentRoute = () => ({ app: "pcbnew", file: "a.kicad_pcb" });\n');
// The agent tools: a call ends when the test lets it (globalThis.__calls[id]()).
writeFileSync(
  path.join(dir, "agent-tools.ts"),
  `export const toolSpecs = () => [];
export const callTool = (name: string, args: { id: string }) =>
  new Promise((ok, fail) => { (globalThis as any).__calls[args.id] = (error?: string) => (error ? fail(new Error(error)) : ok({ result: { tool: name } })); });
`,
);

type Msg = { source?: string; type?: string; after?: string; id?: unknown; ms?: number; ok?: boolean; dialog?: boolean };
const sent: Msg[] = [];
const parent = { postMessage: (m: Msg) => sent.push(m) };
let onMessage: (e: { origin: string; source: unknown; data: unknown }) => void = () => undefined;
const calls: Record<string, (error?: string) => void> = {};
/** What the user does in the editor's window, by the event's name. */
const used: Record<string, () => void> = {};
// The design's shared document, as the bridge uses it: there, and telling its updates.
const doc = { listeners: [] as (() => void)[], on: (_e: string, fn: () => void) => void doc.listeners.push(fn), update: () => doc.listeners.forEach((fn) => fn()) };
const scheduler = { parked: false, dump: () => ({ waitsResolved: 1, suspendedActivations: scheduler.parked ? [{ kind: "wxWasmJobTick", waitKind: "libctx-enter" }] : [{ kind: "libctx", waitKind: "libctx" }] }) };
Object.assign(globalThis, {
  __calls: calls,
  __wxScheduler: scheduler,
  window: { parent, __pcbjamCollabDoc: null as typeof doc | null, addEventListener: (type: string, fn: typeof onMessage) => void (type === "message" ? (onMessage = fn) : (used[type] = fn as unknown as () => void)), focus() {} },
  location: { origin: "https://pdm.example", pathname: "/is1-ecad/projects/p/a.kicad_pcb" },
  document: { title: "a.kicad_pcb", head: {}, body: null, visibilityState: "visible", hasFocus: () => true, addEventListener() {} },
  MutationObserver: class { observe() {} },
});
// The bridge's timers (the stall watchdog's, the settle poll) must not keep this process alive.
const realInterval = globalThis.setInterval;
globalThis.setInterval = ((fn: () => void, ms?: number) => realInterval(fn, ms).unref()) as unknown as typeof setInterval;
// The editor is up already (its load trace's mark): "ready" goes out as the bridge starts.
const realMarks = performance.getEntriesByName.bind(performance);
performance.getEntriesByName = ((name: string, type?: string) => (name === "lt:ui:ready" ? [{ name }] : realMarks(name, type))) as typeof performance.getEntriesByName;

const { hostCheck, hostIsUnopened, hostNotOpened, hostSaved, hostSaveFailed, hostSaveStarted, initHostBridge, INPUT_MS, setHostFileLocator } = await import(pathToFileURL(path.join(dir, "host-bridge.ts")).href);
const fromPage = (data: Record<string, unknown>) => onMessage({ origin: "https://pdm.example", source: parent, data: { target: "is1-ecad", ...data } });
const settled = () => sent.filter((m) => m.type === "settled");
const until = async (what: string, ok: () => boolean, ms = 8000) => {
  for (const t0 = Date.now(); !ok(); ) {
    assert.ok(Date.now() - t0 < ms, `${what} (sent: ${JSON.stringify(sent)})`);
    await new Promise((r) => setTimeout(r, 20));
  }
};
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('"ready", then "settled" after boot, once: when the shared document of the open file is there and has stopped changing', async () => {
  initHostBridge();
  assert.deepEqual(sent.filter((m) => m.type === "ready").length, 1);
  assert.deepEqual(settled(), [], "not at once: the quiet has to last");
  // KiCad is idle, but the file's shared document isn't there yet; then it comes and is filled.
  await pause(900);
  assert.deepEqual(settled(), [], "no shared document yet: not settled");
  (window as unknown as { __pcbjamCollabDoc: typeof doc }).__pcbjamCollabDoc = doc;
  for (let i = 0; i < 4; i++) {
    await pause(250);
    doc.update();
  }
  assert.deepEqual(settled(), [], "the document is still being filled: not settled");
  await until("settled after boot", () => settled().length === 1);
  const m = settled()[0]!;
  assert.deepEqual({ source: m.source, after: m.after, id: m.id }, { source: "is1-ecad", after: "boot", id: undefined });
  assert.ok(m.ms! >= 900 + 4 * 250 + 1500 && m.ms! < 8000, `a second and a half after the last change (${m.ms} ms)`);
  assert.ok(sent.findIndex((x) => x.type === "ready") < sent.indexOf(m));
  await pause(1800);
  assert.equal(settled().length, 1, "said once");
});

test('a tool call: "result", then "settled" with its id; not while another call runs or KiCad is parked', async () => {
  sent.length = 0;
  fromPage({ type: "call", id: "c1", tool: "ecad_x", args: { id: "c1" } });
  fromPage({ type: "call", id: "c2", tool: "ecad_y", args: { id: "c2" } });
  await until("both calls started", () => !!calls.c1 && !!calls.c2);
  await pause(700);
  assert.deepEqual(settled(), [], "nothing while the calls run");
  calls.c1!();
  await until("c1's result", () => sent.some((m) => m.type === "result" && m.id === "c1"));
  await pause(700);
  assert.deepEqual(settled(), [], "c2 still runs: not settled");
  scheduler.parked = true;
  calls.c2!("it failed");
  await until("c2's result", () => sent.some((m) => m.type === "result" && m.id === "c2" && m.ok === false));
  await pause(700);
  assert.deepEqual(settled(), [], "a handler of KiCad's is parked: not settled");
  scheduler.parked = false;
  // What the call changed reaches the shared document a moment later: that counts too.
  await pause(300);
  doc.update();
  await pause(300);
  assert.deepEqual(settled(), [], "the document changed 300 ms ago: not settled");
  await until("settled after both", () => settled().length === 2);
  assert.deepEqual(settled().map((m) => [m.after, m.id]), [["call", "c1"], ["call", "c2"]]);
  for (const id of ["c1", "c2"]) assert.ok(sent.findIndex((m) => m.type === "result" && m.id === id) < sent.findIndex((m) => m.type === "settled" && m.id === id), `${id}: the result first`);
});

test('"settle" from the page is answered with "settled" after "ask"; another origin or window is not', async () => {
  sent.length = 0;
  fromPage({ type: "settle", id: 7 });
  await until("the answer", () => settled().length === 1);
  assert.deepEqual([settled()[0]!.after, settled()[0]!.id], ["ask", 7]);
  // From another origin or window: not taken.
  sent.length = 0;
  onMessage({ origin: "https://elsewhere.example", source: parent, data: { target: "is1-ecad", type: "settle" } });
  onMessage({ origin: "https://pdm.example", source: {}, data: { target: "is1-ecad", type: "settle" } });
  await pause(800);
  assert.deepEqual(sent, []);
});

test('"query" says whether a command runs or the editor was just used: "nothing unsaved" isn\'t the last word then (Close while the zones are filled)', async () => {
  const says = () => {
    sent.length = 0;
    fromPage({ type: "query" });
    const m = sent.find((x) => x.type === "dirty") as { dirty?: boolean; working?: string };
    return [m.dirty, m.working];
  };
  assert.deepEqual(says(), [false, undefined], "at rest: Close goes on at once");
  scheduler.parked = true;
  assert.deepEqual(says(), [false, "command"], "a handler of KiCad's is parked");
  scheduler.parked = false;
  fromPage({ type: "call", id: "c3", tool: "ecad_z", args: { id: "c3" } });
  assert.deepEqual(says(), [false, "command"], "an agent's call");
  await until("the call started", () => !!calls.c3);
  calls.c3!();
  await until("its result", () => sent.some((m) => m.type === "result"));
  hostCheck({ run: "r", state: "running" });
  assert.deepEqual(says(), [false, "check"], "a check in the background");
  hostCheck({ run: "r", state: "ended" });
  assert.deepEqual(says(), [false, undefined]);
  const now = Date.now;
  try {
    for (const type of ["keydown", "pointerdown", "pointerup", "paste", "drop"]) {
      used[type]!();
      assert.deepEqual(says(), [false, "input"], type);
      const later = now() + INPUT_MS + 1;
      Date.now = () => later;
      assert.deepEqual(says(), [false, undefined], `${type}, a while ago`);
      Date.now = now;
      used[type]!();
      const next = now() + 2 * (INPUT_MS + 1);
      Date.now = () => next;
      assert.deepEqual(says(), [false, undefined]);
      Date.now = now;
    }
  } finally {
    Date.now = now;
  }
});

test("a save the page asks for ends once: not with the settings' answer, but with the board's, or when KiCad is at rest with nothing to write", async () => {
  const files: Record<string, { mtime: number; size: number }> = { "/p/a.kicad_pcb": { mtime: 1, size: 1 } };
  let takes = true;
  // KiCad takes note of the action and runs it later; it says so then.
  let runs = true;
  const ran = (name = "common.Control.save") => (used["pcbjam:test-action-done"] as unknown as (e: unknown) => void)({ detail: { name } });
  Object.assign(window, { FS: { stat: (p: string) => { if (!files[p]) throw new Error("ENOENT"); return files[p]; } }, Module: { kicadTestRunAction: () => (takes && runs && queueMicrotask(ran), takes) } });
  setHostFileLocator((f: string) => `/p/${f}`);
  const words = () => sent.filter((m) => /^saved$|^save-failed$/.test(m.type ?? "")).map((m) => { const x = m as { type: string; files?: string[]; dirty?: boolean; app?: string }; return x.type === "saved" ? `${x.app}: ${x.files!.join(" ") || "nothing"}${x.dirty ? " (unsaved)" : ""}` : "refused"; });
  const settings = () => (hostSaveStarted("a.kicad_pro"), hostSaved("a.kicad_pro"));
  const save = () => ((sent.length = 0), fromPage({ type: "save" }));
  // Not run yet (KiCad is busy): neither its rest nor an earlier save's board is the end.
  runs = false;
  save(); settings();
  await pause(1500);
  assert.deepEqual(words(), [], "KiCad hasn't begun to save");
  hostSaveStarted("a.kicad_pcb"); hostSaved("a.kicad_pcb");
  assert.deepEqual(words(), [], "that board was written before");
  ran("pcbnew.InteractiveEdit.properties");
  assert.deepEqual(words(), [], "another action");
  ran();
  assert.deepEqual(words(), ["pcbnew: a.kicad_pro a.kicad_pcb"]);
  runs = true;
  // A footprint library written along isn't the board.
  save(); await pause(0); hostSaveStarted("sut.pretty/R.kicad_mod"); hostSaved("sut.pretty/R.kicad_mod");
  assert.deepEqual(words(), []);
  await until("its end", () => words().length > 0);
  assert.deepEqual(words(), ["pcbnew: sut.pretty/R.kicad_mod"]);
  // The settings first, nothing marked: no end; then the board, at once.
  save(); await pause(0); settings();
  assert.deepEqual(words(), []);
  hostSaveStarted("a.kicad_pcb");
  hostSaved("a.kicad_pcb");
  assert.deepEqual(words(), ["pcbnew: a.kicad_pro a.kicad_pcb"], "no wait for KiCad's rest");
  await pause(900);
  assert.equal(words().length, 1, "once");
  // Nothing to write: at rest.
  save();
  await until("the end of a save with nothing to write", () => words().length > 0);
  assert.deepEqual(words(), ["pcbnew: nothing"]);
  // Only settings: at rest, with them.
  save(); settings();
  await until("the settings' end", () => words().length > 0);
  assert.deepEqual(words(), ["pcbnew: a.kicad_pro"]);
  // The board refused, the settings taken: one end.
  save(); hostSaveStarted("a.kicad_pro"); hostSaveStarted("a.kicad_pcb");
  hostSaveFailed("a.kicad_pcb", { kind: "not-committed", message: "Save failed (413)" });
  hostSaved("a.kicad_pro");
  assert.deepEqual(words(), ["refused", "pcbnew: a.kicad_pro (unsaved)"]);
  await pause(900);
  assert.equal(words().length, 2);
  hostSaveStarted("a.kicad_pcb"); hostSaved("a.kicad_pcb");
  // Two in a row, KiCad parked (a dialog's work) in between: one end, after it.
  scheduler.parked = true;
  save(); fromPage({ type: "save" }); settings();
  await pause(900);
  assert.deepEqual(words(), [], "KiCad still works");
  scheduler.parked = false;
  await until("the end of both", () => words().length > 0);
  await pause(900);
  assert.deepEqual(words(), ["pcbnew: a.kicad_pro"]);
  // KiCad broke off in the save and never says it has run: after the limit the next save ends as usual.
  const realTimeout = globalThis.setTimeout;
  let limit: () => void = () => assert.fail("no limit");
  globalThis.setTimeout = ((fn: () => void, ms?: number) => (ms! > 60_000 ? ((limit = fn), 0) : realTimeout(fn, ms))) as unknown as typeof setTimeout;
  runs = false;
  save();
  globalThis.setTimeout = realTimeout;
  limit();
  assert.deepEqual(words(), [], "nothing is known of it");
  runs = true;
  save(); await pause(0); hostSaveStarted("a.kicad_pcb"); hostSaved("a.kicad_pcb");
  assert.deepEqual(words(), ["pcbnew: a.kicad_pcb"]);
  // KiCad can't save now: said, and never "saved".
  takes = false;
  save();
  await pause(900);
  assert.deepEqual([sent.some((m) => m.type === "error"), words()], [true, []]);
  takes = true;
  // Written, and never sent: not "saved".
  hostSaveStarted("a.kicad_pcb"); hostSaved("a.kicad_pcb");
  save();
  files["/p/a.kicad_pcb"] = { mtime: Date.now() + 5, size: 2 };
  await pause(1200);
  assert.deepEqual(words(), []);
  assert.equal((sent.filter((m) => m.type === "dirty").at(-1) as { dirty?: boolean } | undefined)?.dirty, true, "said as unsaved");
  hostSaveStarted("a.kicad_pcb"); hostSaved("a.kicad_pcb");
  assert.deepEqual(words(), ["pcbnew: a.kicad_pcb"]);
});

test('"revision": each change of the open design is told at once, a burst once more at its end, never more often than every 250 ms', async () => {
  await pause(400);
  type Rev = { type?: string; revision?: number; at?: number };
  const told = () => (sent as Rev[]).filter((m) => m.type === "revision");
  const n = told().length;
  const from = Date.now();
  doc.update();
  assert.equal(told().length, n + 1, "at once: a check that holds the thread may come next");
  for (let i = 0; i < 20; i++) doc.update();
  assert.equal(told().length, n + 1);
  await pause(400);
  assert.equal(told().length, n + 2);
  const [first, last] = told().slice(-2);
  assert.equal(last!.revision! - first!.revision!, 20);
  assert.ok(first!.at! >= from && last!.at! >= first!.at!);
  await pause(400);
  assert.equal(told().length, n + 2, "nothing changed: nothing told");
});

test("a setting changed in Board Setup is a change of the design, where the engine tells; the first word of it isn't", async () => {
  type Rev = { type?: string; revision?: number };
  const told = () => (sent as Rev[]).filter((m) => m.type === "revision").length;
  await pause(400);
  const n = told();
  const w = window as unknown as { Module?: { is1PcbSettingsState: () => string } };
  let state = "a";
  w.Module = { is1PcbSettingsState: () => state };
  await pause(1300);
  assert.equal(told(), n);
  state = "b";
  await until("told", () => told() === n + 1, 3000);
});

test("KiCad hasn't opened the file (last here: it stays so until the editor loads again): told, and nothing of the empty one is saved, handed out or worked on", async () => {
  const actions: string[] = [];
  Object.assign(window, { Module: { kicadTestRunAction: (a: string) => (actions.push(a), true) } });
  assert.equal(hostIsUnopened(), false);
  sent.length = 0;
  hostNotOpened("a.kicad_pcb");
  hostNotOpened("a.kicad_pcb");
  const told = { source: "is1-ecad", type: "not-opened", app: "pcbnew", file: "a.kicad_pcb" };
  assert.deepEqual([hostIsUnopened(), sent], [true, [told]], "told once");
  sent.length = 0;
  fromPage({ type: "save" });
  assert.deepEqual([actions, sent], [[], [told]], "KiCad isn't asked to save: it would ask for a file's name");
  sent.length = 0;
  fromPage({ type: "download" });
  await until("no download", () => sent.some((m) => m.type === "downloaded"));
  assert.deepEqual([actions, (sent[0] as { files?: string[] }).files], [[], []]);
  sent.length = 0;
  fromPage({ type: "call", id: "n1", tool: "ecad_z", args: { id: "n1" } });
  await until("the call's answer", () => sent.some((m) => m.type === "result"));
  const r = sent.find((m) => m.type === "result") as { ok?: boolean; error?: string };
  assert.deepEqual([r.ok, /hasn't opened this file/.test(r.error ?? ""), !!calls.n1], [false, true, false]);
});

test("the document is there for another window only: who uses it here counts as needing it, or it could go in the middle of the Agent's work (B-208)", async () => {
  const { documentNeeded, hostDocument } = (await import(pathToFileURL(path.join(dir, "host-bridge.ts")).href)) as { documentNeeded(ms: number): Promise<void>; hostDocument(d: unknown): void };
  let asked = 0;
  hostDocument({ state: () => "ready", why: () => null, onDemand: true, need: async () => void asked++ });
  await documentNeeded(1000);
  assert.equal(asked, 1);
  hostDocument(null);
  await documentNeeded(1000);
  assert.equal(asked, 1);
});

test("the document is gone while the board stays open: the bridge doesn't hold it", async () => {
  const { setFlagsFromString } = await import("node:v8"), { runInNewContext } = await import("node:vm");
  setFlagsFromString("--expose-gc");
  const gc = runInNewContext("gc") as () => void, w = window as unknown as { __pcbjamCollabDoc: unknown };
  let on = 0;
  const ref = (() => { const d = { all: new Array(1000).fill(0), on: () => void on++ }; w.__pcbjamCollabDoc = d; return new WeakRef(d); })();
  await until("the bridge has seen the document", () => on > 0);
  w.__pcbjamCollabDoc = null;
  await until("it can be collected", () => (gc(), ref.deref() === undefined));
});
