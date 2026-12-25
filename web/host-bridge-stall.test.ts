// Unit test of host-bridge.ts's stall watchdog rule (stuckFor): which parks of KiCad's scheduler
// are a stuck editor and which are the user's or KiCad's own work.
//   node --test --import tsx scripts/is1-ecad/web/host-bridge-stall.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(path.join(tmpdir(), "is1-host-bridge-stall-"));
copyFileSync(path.join(here, "host-bridge.ts"), path.join(dir, "host-bridge.ts"));
copyFileSync(path.join(here, "agent-safety.ts"), path.join(dir, "agent-safety.ts"));
copyFileSync(path.join(here, "save-failure.ts"), path.join(dir, "is1-save-failure.ts"));
copyFileSync(path.join(here, "project-file-sync.ts"), path.join(dir, "is1-project-file-sync.ts")); // its name in the editor (rebrand.py)
copyFileSync(path.join(here, "demo-lock.ts"), path.join(dir, "is1-demo-lock.ts"));
copyFileSync(path.join(here, "engine-settled.ts"), path.join(dir, "is1-engine-settled.ts"));
writeFileSync(path.join(dir, "error-reporting.ts"), 'export const currentRoute = () => ({ app: "eeschema", file: "a.kicad_sch" });\n');
Object.assign(globalThis, { window: { parent: { postMessage: () => undefined } }, location: { origin: "https://pdm.example" } });
const { stuckFor } = await import(pathToFileURL(path.join(dir, "host-bridge.ts")).href);

const libctx = { id: "lc2", kind: "libctx", waitKind: "libctx", suspendedMs: 900_000 };
const frame = { id: -1, kind: "untracked", waitKind: "frame", suspendedMs: 5 };

test("a handler parked on a coroutine that never yields back, nothing resolving: stuck", () => {
  const d = { suspendedActivations: [{ id: 7, kind: "wxWasmJobTick", waitKind: "libctx-enter", suspendedMs: 30_000 }, libctx, frame] };
  assert.deepEqual(stuckFor(d, 30_000), { ms: 30_000, on: "wxWasmJobTick/libctx-enter" });
  // Waits resolved 3 s ago (a library loading): not stuck for longer than that.
  assert.equal(stuckFor(d, 3000).ms, 3000);
});

test("idle, a dialog open, the paste-move loop: not stuck", () => {
  assert.equal(stuckFor({ suspendedActivations: [libctx, frame] }, 60_000), null);
  assert.equal(stuckFor(undefined, 60_000), null);
  const modal = { suspendedActivations: [{ id: "lc9", kind: "libctx", waitKind: "modal", suspendedMs: 60_000 }, { id: 8, kind: "wxWasmJobTick", waitKind: "libctx-enter", suspendedMs: 60_000 }, libctx] };
  assert.equal(stuckFor(modal, 60_000), null);
  const pasteMove = { suspendedActivations: [{ id: 9, kind: "wxWasmJobTick", waitKind: "libctx-enter", suspendedMs: 60_000 }, { id: "lc45", kind: "libctx", waitKind: "sleep", suspendedMs: 2 }, libctx] };
  assert.equal(stuckFor(pasteMove, 60_000), null);
});

test("right click: the browser's menu only in text fields", async () => {
  const { keepsBrowserMenu } = await import(pathToFileURL(path.join(dir, "host-bridge.ts")).href);
  assert.equal(keepsBrowserMenu({ tagName: "CANVAS" }), false);
  assert.equal(keepsBrowserMenu({ tagName: "DIV" }), false);
  assert.equal(keepsBrowserMenu({ tagName: "INPUT", type: "checkbox" }), false);
  assert.equal(keepsBrowserMenu({ tagName: "INPUT", type: "text" }), true);
  assert.equal(keepsBrowserMenu({ tagName: "INPUT" }), true);
  assert.equal(keepsBrowserMenu({ tagName: "TEXTAREA" }), true);
  assert.equal(keepsBrowserMenu({ tagName: "DIV", isContentEditable: true }), true);
  assert.equal(keepsBrowserMenu(null), false);
});

test("PCB Calculator: List Hotkeys (menu and Ctrl+F1) left out, the editors keep it", async () => {
  const { toolOfPath, hiddenMenuEntry, hiddenKey } = await import(pathToFileURL(path.join(dir, "host-bridge.ts")).href);
  assert.equal(toolOfPath("/is1-ecad/projects/1-abc/-/calculator"), "calculator");
  assert.equal(toolOfPath("/is1-ecad/projects/1-abc/-/symbol_editor"), "symbol_editor");
  assert.equal(toolOfPath("/is1-ecad/projects/1-abc/probe.kicad_sch"), "");
  assert.equal(hiddenMenuEntry("calculator", "   List Hotkeys..."), true);
  assert.equal(hiddenMenuEntry("calculator", "   About iS1 ECAD Editor"), false);
  assert.equal(hiddenMenuEntry("calculator", "   Help"), false);
  for (const tool of ["", "symbol_editor", "footprint_editor"]) assert.equal(hiddenMenuEntry(tool, "   List Hotkeys..."), false);
  assert.equal(hiddenKey("calculator", { key: "F1", ctrlKey: true, metaKey: false }), true);
  assert.equal(hiddenKey("calculator", { key: "F1", ctrlKey: false, metaKey: false }), false);
  assert.equal(hiddenKey("symbol_editor", { key: "F1", ctrlKey: true, metaKey: false }), false);
});
