// Unit test of host-bridge.ts's save messages (Ctrl+S): "saved" as soon as the PDM confirms, the
// document unsaved until then. host-bridge.ts runs as it does in the editor's tree (copied with its
// neighbours under their names there, error-reporting stubbed).
//   node --test --import tsx scripts/is1-ecad/web/host-bridge-save.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(path.join(tmpdir(), "is1-host-bridge-"));
copyFileSync(path.join(here, "host-bridge.ts"), path.join(dir, "host-bridge.ts"));
copyFileSync(path.join(here, "agent-safety.ts"), path.join(dir, "agent-safety.ts"));
copyFileSync(path.join(here, "save-failure.ts"), path.join(dir, "is1-save-failure.ts"));
copyFileSync(path.join(here, "project-file-sync.ts"), path.join(dir, "is1-project-file-sync.ts")); // its name in the editor (rebrand.py)
copyFileSync(path.join(here, "demo-lock.ts"), path.join(dir, "is1-demo-lock.ts"));
copyFileSync(path.join(here, "engine-settled.ts"), path.join(dir, "is1-engine-settled.ts"));
writeFileSync(path.join(dir, "error-reporting.ts"), 'export const currentRoute = () => ({ app: "pcbnew", file: "a.kicad_pcb" });\n');

const sent: Record<string, unknown>[] = [];
const parent = { postMessage: (m: Record<string, unknown>) => sent.push(m) };
Object.assign(globalThis, { window: { parent }, location: { origin: "https://pdm.example" } });
const bridge = await import(pathToFileURL(path.join(dir, "host-bridge.ts")).href);
const types = () => sent.filter((m) => m.type !== "saving").map((m) => `${m.type}${m.type === "dirty" || m.type === "saved" ? `:${m.dirty}` : ""}`);

test("one file: unsaved while uploading, 'saved' the moment the PDM confirms (no timer)", () => {
  sent.length = 0;
  bridge.hostSaveStarted("a.kicad_pcb");
  assert.deepEqual(types(), ["dirty:true"]);
  bridge.hostSaved("a.kicad_pcb");
  assert.deepEqual(types(), ["dirty:true", "saved:false", "dirty:false"]);
  assert.deepEqual(sent.find((m) => m.type === "saved")?.files, ["a.kicad_pcb"]);
  assert.deepEqual(sent[0], { source: "is1-ecad", type: "saving", file: "a.kicad_pcb" });
});

test("a schematic's sheets: one 'saved' when the last upload is confirmed, with every file", () => {
  sent.length = 0;
  for (const f of ["a.kicad_sch", "b.kicad_sch", "a.kicad_pro"]) bridge.hostSaveStarted(f);
  bridge.hostSaved("b.kicad_sch");
  bridge.hostSaved("a.kicad_pro");
  assert.ok(!types().some((t) => t.startsWith("saved")), "not before the last one");
  bridge.hostSaved("a.kicad_sch");
  const saved = sent.filter((m) => m.type === "saved");
  assert.equal(saved.length, 1);
  assert.deepEqual(saved[0].files, ["b.kicad_sch", "a.kicad_pro", "a.kicad_sch"]);
  assert.equal(saved[0].dirty, false);
});

test("a refused file keeps the document unsaved; the next good save clears it", () => {
  sent.length = 0;
  bridge.hostSaveStarted("a.kicad_sch");
  bridge.hostSaveStarted("b.kicad_sch");
  bridge.hostSaveFailed("b.kicad_sch", { kind: "not-committed", message: "Save failed (413): b.kicad_sch" });
  bridge.hostSaved("a.kicad_sch");
  const saved = sent.filter((m) => m.type === "saved");
  assert.equal(saved.at(-1)?.dirty, true);
  assert.ok(sent.some((m) => m.type === "save-failed"));
  sent.length = 0;
  bridge.hostSaveStarted("b.kicad_sch");
  bridge.hostSaved("b.kicad_sch");
  assert.deepEqual(types(), ["saved:false", "dirty:false"]);
});

test("an upload replaced by a newer save of the same file doesn't hold the document unsaved", () => {
  sent.length = 0;
  bridge.hostSaveStarted("a.kicad_pcb");
  bridge.hostSaveAborted("a.kicad_pcb");
  bridge.hostSaveStarted("a.kicad_pcb");
  bridge.hostSaved("a.kicad_pcb");
  assert.deepEqual(types().filter((t) => t.startsWith("saved")), ["saved:false"]);
  assert.equal(types().at(-1), "dirty:false");
});

test("a save the editor can't send, while an older one of the file is under way: its arrival doesn't say saved", () => {
  sent.length = 0;
  bridge.hostSaveStarted("a.kicad_pcb");
  bridge.hostNotSaved("a.kicad_pcb", "an earlier save is still under way. Wait a moment and save again.", "BUSY");
  const failed = sent.find((m) => m.type === "save-failed");
  assert.deepEqual([failed?.code, failed?.why], ["BUSY", "still-saving"]);
  assert.match(String(failed?.message), /still on its way/);
  bridge.hostSaved("a.kicad_pcb");
  assert.ok(!types().some((t) => t.startsWith("saved")), "the older state's arrival is not this save");
  assert.equal(sent.filter((m) => m.type === "dirty").at(-1)?.dirty, true);
  sent.length = 0;
  bridge.hostSaveStarted("a.kicad_pcb");
  bridge.hostSaved("a.kicad_pcb");
  assert.deepEqual(types(), ["saved:false", "dirty:false"]);
});

test("a save the editor can't send, with nothing under way: unsaved until the next good one", () => {
  sent.length = 0;
  bridge.hostNotSaved("a.kicad_pcb", "the file is too large to save here (300 MB).", "TOO_LARGE");
  assert.deepEqual([sent.find((m) => m.type === "save-failed")?.code, sent.find((m) => m.type === "save-failed")?.why], ["TOO_LARGE", "too-large-here"]);
  bridge.hostSaveStarted("a.kicad_pcb");
  bridge.hostSaved("a.kicad_pcb");
  assert.equal(types().at(-1), "dirty:false");
});

test("the project file has no mark: unsaved from its upload's start to its arrival, or as long as it is refused", () => {
  sent.length = 0;
  bridge.hostSaveStarted("a.kicad_pro");
  assert.deepEqual(sent.map((m) => m.type), ["saving", "dirty"]);
  bridge.hostSaveFailed("a.kicad_pro", { kind: "not-committed", message: "Save failed (413): a.kicad_pro" });
  assert.equal(types().at(-1), "dirty:true");
  bridge.hostSaveStarted("a.kicad_pro");
  bridge.hostSaved("a.kicad_pro");
  assert.equal(types().at(-1), "dirty:false");
});

// ---- "saved" is what the server confirmed of the file as KiCad last wrote it
const files: Record<string, { mtime: number; size: number }> = {};
const doc = { title: "a.kicad_pcb" };
Object.assign((globalThis as unknown as { window: object }).window, { FS: { stat: (p: string) => files[p] ?? assert.fail("ENOENT") } });
Object.assign(globalThis, { document: doc });
bridge.setHostFileLocator((f: string) => `/p/${f}`);
const title = (t: string) => ((doc.title = t), bridge._hostTitle());
let clock = 1;
/** KiCad's save: the file, its hook (where the editor sends it), then the "*" goes. */
const kicadSaves = (sends: boolean) => {
  files["/p/a.kicad_pcb"] = { mtime: ++clock, size: 10 };
  if (sends) bridge.hostSaveStarted("a.kicad_pcb");
  title("a.kicad_pcb");
};

test("KiCad's mark goes without anything sent: still unsaved, and after a moment said; the next save clears it", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  files["/p/a.kicad_pcb"] = { mtime: clock, size: 10 };
  title("a.kicad_pcb");
  sent.length = 0;
  title("*a.kicad_pcb");
  kicadSaves(false);
  assert.deepEqual(types(), ["dirty:true"], "never clean");
  t.mock.timers.tick(6000);
  const said = sent.find((m) => m.type === "save-failed")!;
  assert.deepEqual([said.file, said.why], ["a.kicad_pcb", "not-sent"]);
  assert.equal((sent.at(-1) as { failure: { why: string } }).failure.why, "not-sent");
  sent.length = 0;
  title("*a.kicad_pcb");
  kicadSaves(true);
  bridge.hostSaved("a.kicad_pcb");
  assert.deepEqual(types(), ["saved:false", "dirty:false"]);
  t.mock.timers.tick(6000);
  assert.ok(!sent.some((m) => m.type === "save-failed"));
});

test("saved again while the first is on its way: 'saved' only of the second", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  sent.length = 0;
  title("*a.kicad_pcb");
  kicadSaves(true);
  title("*a.kicad_pcb");
  kicadSaves(false); // waits behind the first
  bridge.hostSaved("a.kicad_pcb");
  assert.ok(!types().some((x) => x.startsWith("saved")));
  bridge.hostSaveStarted("a.kicad_pcb");
  bridge.hostSaved("a.kicad_pcb");
  assert.deepEqual(types(), ["dirty:true", "saved:false", "dirty:false"]);
  t.mock.timers.tick(6000);
  assert.ok(!sent.some((m) => m.type === "save-failed"));
});

test("the mark goes without a file written (undone, another file opened): nothing to say", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  sent.length = 0;
  title("*a.kicad_pcb");
  title("a.kicad_pcb");
  t.mock.timers.tick(6000);
  assert.deepEqual(types(), ["dirty:true", "dirty:false"]);
});

test("an upload that was given up with nothing after it isn't saved", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  sent.length = 0;
  title("*a.kicad_pcb");
  kicadSaves(true);
  bridge.hostSaveAborted("a.kicad_pcb");
  assert.deepEqual(types(), ["dirty:true"]);
  t.mock.timers.tick(6000);
  assert.equal(sent.find((m) => m.type === "save-failed")?.why, "not-sent");
});

test("after a conflict or an unconfirmed save the next Ctrl+S, which is never sent, keeps the reason and the download", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const kind of ["conflict", "unknown"]) {
    sent.length = 0;
    title("*a.kicad_pcb");
    kicadSaves(true);
    bridge.hostSaveFailed("a.kicad_pcb", { kind, message: "x" });
    const why = sent.find((m) => m.type === "save-failed")!.why;
    title("*a.kicad_pcb");
    kicadSaves(false);
    t.mock.timers.tick(6000);
    bridge.hostNotSaved("a.kicad_pcb", "an earlier save is still under way.", "BUSY");
    assert.deepEqual(sent.filter((m) => m.type === "save-failed").map((m) => m.why), [why], kind);
    const last = sent.filter((m) => m.type === "dirty").at(-1) as { dirty: boolean; blocked: string[]; failure: { why: string } };
    assert.deepEqual([last.dirty, last.blocked, last.failure.why], [true, ["a.kicad_pcb"], why]);
    bridge.hostSaveStarted("a.kicad_pcb");
    bridge.hostSaved("a.kicad_pcb");
    assert.equal(types().at(-1), "dirty:false");
  }
});

test("the open document is what the server has: not while its save is on its way, waits or was refused; other files don't count", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  title("a.kicad_pcb");
  assert.equal(bridge.hostUnchanged(), true, "opened");
  bridge.hostSaveStarted("a.kicad_pro");
  assert.equal(bridge.hostUnchanged(), true, "the project's settings are another file");
  bridge.hostSaved("a.kicad_pro");
  title("*a.kicad_pcb");
  assert.equal(bridge.hostUnchanged(), false, "edited");
  files["/p/a.kicad_pcb"] = { mtime: ++clock, size: 10 };
  title("a.kicad_pcb");
  assert.equal(bridge.hostUnchanged(), false, "written, not on its way yet: the title says nothing any more");
  bridge.hostSaveStarted("a.kicad_pcb");
  sent.length = 0;
  assert.equal(bridge.hostUnchanged(), false, "on its way");
  assert.deepEqual(sent, [], "a look tells nobody");
  bridge.hostSaveFailed("a.kicad_pcb", { kind: "not-committed", message: "x" });
  assert.equal(bridge.hostUnchanged(), false, "refused");
  bridge.hostSaveStarted("a.kicad_pcb");
  bridge.hostSaved("a.kicad_pcb");
  assert.equal(bridge.hostUnchanged(), true, "the server has it");
});

test("KiCad's window closes: does anything it has written still wait?", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  title("*a.kicad_pcb");
  assert.equal(bridge.hostStillWaits(), false, "edited, and thrown away in KiCad's question");
  files["/p/a.kicad_pcb"] = { mtime: ++clock, size: 10 };
  assert.equal(bridge.hostStillWaits(), true, "written this moment: neither the title nor the upload has followed yet");
  title("a.kicad_pcb");
  assert.equal(bridge.hostStillWaits(), true, "not on its way yet");
  bridge.hostSaveStarted("a.kicad_pcb");
  assert.equal(bridge.hostStillWaits(), true, "on its way");
  bridge.hostSaveFailed("a.kicad_pcb", { kind: "not-committed", message: "x" });
  assert.equal(bridge.hostStillWaits(), true, "refused");
  bridge.hostSaveStarted("a.kicad_pcb");
  bridge.hostSaved("a.kicad_pcb");
  assert.equal(bridge.hostStillWaits(), false);
});
