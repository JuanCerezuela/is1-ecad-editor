// What the design rules check hands to its worker, and where the worker puts it (patches/pcbjam/0040), without KiCad:
//   the folder of one check (is1_drc_folder.h), built natively; is1DrcStart, the editor's side, run as the script it is.
//   node --test --import tsx scripts/is1-ecad/engine-tests/drc-folder.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { newFileFromPatch, patchedLines } from "./patch-files.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const patch = readFileSync(path.join(here, "../patches/pcbjam/0040-is1-drc-worker-has-the-other-boards.patch"), "utf8");
const compiler = ["c++", "g++", "clang++"].find((c) => spawnSync(c, ["--version"]).status === 0);

test("the check's folder: real names, gone however it ends, never somebody else's", { skip: compiler ? false : "no C++ compiler", timeout: 120_000 }, () => {
  const dir = mkdtempSync(path.join(tmpdir(), "is1-drc-folder-"));
  try {
    writeFileSync(path.join(dir, "is1_drc_folder.h"), newFileFromPatch(patch, "wasm/occ-service/is1_drc_folder.h"));
    const exe = path.join(dir, "drc-folder-test"), root = path.join(dir, "root");
    mkdirSync(root);
    execFileSync(compiler!, ["-g", "-std=c++20", "-Wall", "-Wextra", "-Werror", "-fsanitize=address,undefined", "-I", dir, "-o", exe, path.join(here, "drc_folder_test.cpp")], { stdio: "inherit" });
    const r = spawnSync(exe, [root], { encoding: "utf8", timeout: 60_000 });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /^OK \d+ checks$/m);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** is1DrcStart's script, as the patch leaves it. */
function starter() {
  const lines = patchedLines(patch, "wasm/bindings/is1_drc_worker.h");
  const a = lines.findIndex((l) => l.startsWith("EM_JS( int, is1DrcStart")), b = lines.findIndex((l, i) => i > a && l === "} );");
  assert.ok(a >= 0 && b > a, "is1DrcStart in the patch");
  return new Function("aRun", "aBoardPath", "aRequest", "FS", "UTF8ToString", "Module", lines.slice(a + 1, b).join("\n")) as (...a: unknown[]) => number;
}
class ErrnoError extends Error {}
test("the editor hands over the other boards that are there; one that isn't is left out; any other fault ends the start", () => {
  const g = globalThis as { is1DrcWorker?: unknown }, run = starter(), D = "/p/sub/";
  const files: Record<string, Uint8Array> = { "/tmp/copy": new Uint8Array([1]), [`${D}ä.kicad_pcb`]: new Uint8Array([2, 0, 3]), [`${D}ä.kicad_pro`]: new Uint8Array([4]) };
  let broken = false;
  const FS = { ErrnoError, readFile: (p: string) => { if (broken && p !== "/tmp/copy") throw new RangeError("out of memory"); if (!files[p]) throw new ErrnoError(p); return files[p]; } };
  const events: unknown[] = [], started: { board: Uint8Array; request: Record<string, unknown> }[] = [];
  const go = (ask: object) => run(7, "/tmp/copy", JSON.stringify(ask), FS, (x: string) => x, { is1PcbDrcEvent: (...e: unknown[]) => events.push(e) });
  try {
    assert.equal(go({}), 0, "no worker: the engine says so");
    g.is1DrcWorker = { start: (_: number, board: Uint8Array, request: Record<string, unknown>, tell: (e: object) => void) => { started.push({ board, request }); tell({ ok: true }); } };
    assert.equal(go({ project: "{}", paths: { board: `${D}main.kicad_pcb` }, beside: [`${D}ä.kicad_pcb`, `${D}ä.kicad_pro`, `${D}gone.kicad_pcb`, `${D}gone.kicad_pro`] }), 1);
    assert.deepEqual(started[0], { board: files["/tmp/copy"], request: { project: "{}", paths: { board: `${D}main.kicad_pcb` }, files: { [`${D}ä.kicad_pcb`]: files[`${D}ä.kicad_pcb`], [`${D}ä.kicad_pro`]: files[`${D}ä.kicad_pro`] } } });
    assert.deepEqual(events, [[7, '{"ok":true}']]);
    assert.equal(go({ project: "{}" }), 1);
    assert.deepEqual(started[1]!.request, { project: "{}", files: {} }, "a board without such chains");
    broken = true;
    assert.throws(() => go({ beside: [`${D}ä.kicad_pcb`] }), RangeError);
    assert.equal(started.length, 2);
  } finally {
    delete g.is1DrcWorker;
  }
});
