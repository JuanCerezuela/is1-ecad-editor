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
copyFileSync(path.join(here, "save-failure.ts"), path.join(dir, "is1-save-failure.ts"));
copyFileSync(path.join(here, "project-file-sync.ts"), path.join(dir, "is1-project-file-sync.ts")); // its name in the editor (rebrand.py)
copyFileSync(path.join(here, "demo-lock.ts"), path.join(dir, "is1-demo-lock.ts"));
copyFileSync(path.join(here, "engine-settled.ts"), path.join(dir, "is1-engine-settled.ts"));
writeFileSync(path.join(dir, "error-reporting.ts"), 'export const currentRoute = () => ({ app: "pcbnew", file: "a.kicad_pcb" });\n');

const sent: Record<string, unknown>[] = [];
const parent = { postMessage: (m: Record<string, unknown>) => sent.push(m) };
Object.assign(globalThis, { window: { parent }, location: { origin: "https://pdm.example" } });
const bridge = await import(pathToFileURL(path.join(dir, "host-bridge.ts")).href);
const types = () => sent.map((m) => `${m.type}${m.type === "dirty" || m.type === "saved" ? `:${m.dirty}` : ""}`);

test("one file: unsaved while uploading, 'saved' the moment the PDM confirms (no timer)", () => {
  sent.length = 0;
  bridge.hostSaveStarted("a.kicad_pcb");
  assert.deepEqual(types(), ["dirty:true"]);
  bridge.hostSaved("a.kicad_pcb");
  assert.deepEqual(types(), ["dirty:true", "saved:false", "dirty:false"]);
  assert.deepEqual(sent[1].files, ["a.kicad_pcb"]);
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
