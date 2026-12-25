// The painting held back while a board opens (patches/kicad/0030-is1-board-painted-once-when-opened.patch), taken out of the patch
// and built natively in a stand-in canvas: every way out of opening ends with one painting, none is lost, none comes too early.
//   node --test --import tsx scripts/is1-ecad/engine-tests/paint-hold.test.ts
// Needs a C++20 compiler (c++, g++ or clang++); skipped without one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { patchedLines } from "./patch-files.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const PATCH = path.join(here, "../patches/kicad/0030-is1-board-painted-once-when-opened.patch");
const compiler = ["c++", "g++", "clang++"].find((c) => spawnSync(c, ["--version"]).status === 0);

function part(lines: string[], from: string, to: string, withEnd = false): string {
  const a = lines.findIndex((l) => l.startsWith(from));
  const b = lines.findIndex((l, i) => i > a && l.startsWith(to));
  assert.ok(a >= 0 && b > a, `${from} … ${to} in the patch`);
  return lines.slice(a, b + (withEnd ? 1 : 0)).join("\n") + "\n";
}

test("the held painting comes once, on every way out", { skip: compiler ? false : "no C++ compiler", timeout: 120_000 }, () => {
  const patch = readFileSync(PATCH, "utf8");
  const dir = mkdtempSync(path.join(tmpdir(), "is1-paint-hold-"));
  try {
    const source = patchedLines(patch, "common/draw_panel_gal.cpp");
    writeFileSync(path.join(dir, "check.inc"), part(source, "    if( m_paintHolds > 0 )", "    }", true));
    writeFileSync(path.join(dir, "functions.inc"), part(source, "EDA_DRAW_PANEL_GAL::PAINT_HOLD::PAINT_HOLD(", "void EDA_DRAW_PANEL_GAL::RequestRefresh()"));
    writeFileSync(path.join(dir, "hold.inc"), part(patchedLines(patch, "include/class_draw_panel_gal.h"), "class EDA_DRAW_PANEL_GAL::PAINT_HOLD", "};", true));
    const exe = path.join(dir, "paint-hold-test");
    execFileSync(compiler!, ["-O1", "-g", "-std=c++20", "-Wall", "-Wextra", "-Werror", "-fsanitize=address,undefined", "-I", dir, "-o", exe,
      path.join(here, "paint_hold_test.cpp")], { stdio: "inherit" });
    const r = spawnSync(exe, [], { encoding: "utf8", timeout: 60_000 });
    assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
    assert.equal(r.stdout, "OK\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
