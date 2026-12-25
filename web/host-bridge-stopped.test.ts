// Unit test of host-bridge.ts when the engine stops: the page around the editor is told once, why and with what still on its way, and
// PCBJam's own watch leaves the rest to it. On its own (no page around it) everything stays as it was.
//   node --test --import tsx scripts/is1-ecad/web/host-bridge-stopped.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const sent: Record<string, unknown>[] = [];
const parent = { postMessage: (m: Record<string, unknown>) => sent.push(m) };
Object.assign(globalThis, { window: { parent }, location: { origin: "https://pdm.example" }, Module: { HEAPU8: { buffer: { byteLength: 4090 * 1048576 } } } });
/** The module as each load of the editor has it: from the start. */
async function load() {
  const dir = mkdtempSync(path.join(tmpdir(), "is1-host-bridge-"));
  for (const [from, to] of [["host-bridge", "host-bridge"], ["agent-safety", "agent-safety"], ["save-failure", "is1-save-failure"], ["project-file-sync", "is1-project-file-sync"], ["demo-lock", "is1-demo-lock"], ["engine-settled", "is1-engine-settled"]]) copyFileSync(path.join(here, `${from}.ts`), path.join(dir, `${to}.ts`));
  writeFileSync(path.join(dir, "error-reporting.ts"), 'export const currentRoute = () => ({ app: "pcbnew", file: "a.kicad_pcb" });\n');
  sent.length = 0;
  return import(pathToFileURL(path.join(dir, "host-bridge.ts")).href);
}
const errors = () => sent.filter((m) => m.type === "error");

test("an abort: told once, the trap that follows it isn't another one", async () => {
  const b = await load();
  assert.equal(b.hostStopped("onabort", ""), true);
  b.hostError("RuntimeError: unreachable");
  assert.equal(b.hostStopped("error", "Aborted()"), true);
  assert.deepEqual(errors(), [{ source: "is1-ecad", type: "error", message: "Aborted()", dead: true, memory: false, megabytes: 4090, uploading: false }]);
});

test("memory: the engine said it before, in a line of its own; a save on its way is told", async () => {
  const b = await load();
  b.hostEngineSaid("some other line");
  b.hostEngineSaid("Cannot enlarge memory, requested 4294967296 bytes, but the limit is 4294901760 bytes!");
  b.hostSaveStarted("a.kicad_pcb");
  b.hostStopped("onabort", "");
  assert.deepEqual(errors().map((m) => [m.memory, m.uploading]), [[true, true]]);
  b.hostSaved("a.kicad_pcb");
});

test("what KiCad had written still arrives: said once nothing is on its way any more, also when another file of the save is refused", async () => {
  await new Promise((r) => setTimeout(r, 400)); // the editors of the tests before say theirs first
  const b = await load();
  const over = () => sent.filter((m) => m.type === "nothing-on-its-way").length;
  b.hostSaveStarted("a.kicad_pcb");
  b.hostSaveStarted("a.kicad_pro");
  b.hostStopped("onabort", "");
  b.hostSaveFailed("a.kicad_pro", { kind: "conflict" });
  await new Promise((r) => setTimeout(r, 700));
  assert.equal(over(), 0, "the board is still going up");
  b.hostSaved("a.kicad_pcb");
  await new Promise((r) => setTimeout(r, 700));
  assert.equal(over(), 1);
});

test("a script's own error isn't the engine's end: nothing is loaded again for it", async () => {
  const b = await load();
  assert.equal(b.hostStopped("error", "RangeError: Invalid time value"), true);
  assert.deepEqual(errors(), []);
});

test("a trap: the engine's end only when the engine says so; else told as before, and the editor isn't loaded again", async () => {
  const g = globalThis as { __wxScheduler?: { terminal: boolean } };
  g.__wxScheduler = { terminal: false };
  const b = await load();
  b.hostError("RuntimeError: unreachable");
  await new Promise((r) => setTimeout(r, 600));
  assert.deepEqual(errors(), [{ source: "is1-ecad", type: "error", message: "RuntimeError: unreachable" }]);
  g.__wxScheduler.terminal = true;
  b.hostError("RuntimeError: memory access out of bounds");
  assert.deepEqual(errors().map((m) => m.dead), [undefined, true]);
  delete g.__wxScheduler;
});

test("on its own the editor answers by itself, as before", async () => {
  const b = await load();
  const w = window as unknown as { parent: unknown };
  w.parent = window;
  assert.equal(b.hostStopped("onabort", ""), false);
  w.parent = parent;
});
