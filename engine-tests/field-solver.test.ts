// The impedance field solver of iS1 ECAD Editor (patches/kicad/0014-is1-impedance-field-solver.patch:
// common/transline_calculations/field_solver_2d.{h,cpp}) built natively from the patch and run against
// the reference table of field_solver_2d_test.cpp (exact conformal-mapping solutions, Hammerstad-Jensen,
// Wheeler, Kirschning-Jansen, Ghione, IPC-2141A, incremental-inductance losses, synthesis round trips).
//   node --test --import tsx scripts/is1-ecad/engine-tests/field-solver.test.ts
// Needs a C++20 compiler (c++, g++ or clang++); skipped without one. FIELD_SOLVER_TABLE=<file> also
// writes the table there (Markdown).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { newFileFromPatch } from "./patch-files.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const PATCH = path.join(here, "../patches/kicad/0014-is1-impedance-field-solver.patch");

const compiler = ["c++", "g++", "clang++"].find((c) => spawnSync(c, ["--version"]).status === 0);

test("the field solver against the reference table", { skip: compiler ? false : "no C++ compiler", timeout: 300_000 }, () => {
  const patch = readFileSync(PATCH, "utf8");
  const dir = mkdtempSync(path.join(tmpdir(), "is1-field-solver-"));
  try {
    mkdirSync(path.join(dir, "transline_calculations"));
    for (const f of ["field_solver_2d.h", "field_solver_2d.cpp"])
      writeFileSync(path.join(dir, "transline_calculations", f), newFileFromPatch(patch, `common/transline_calculations/${f}`));
    const exe = path.join(dir, "field-solver-test");
    execFileSync(compiler!, ["-O2", "-std=c++20", "-Wall", "-Wextra", "-Werror", "-I", dir, "-o", exe,
      path.join(here, "field_solver_2d_test.cpp"), path.join(dir, "transline_calculations", "field_solver_2d.cpp")], { stdio: "inherit" });
    const run = spawnSync(exe, [], { encoding: "utf8", timeout: 240_000 });
    const out = run.stdout ?? "";
    console.log(out);
    if (process.env.FIELD_SOLVER_TABLE) writeFileSync(process.env.FIELD_SOLVER_TABLE, out);

    const rows = out.split("\n").filter((l) => l.startsWith("| ") && !l.startsWith("| Group"));
    assert.ok(rows.length >= 60, `the table has its cases (${rows.length})`);
    const failed = rows.filter((l) => l.trim().endsWith("| FAIL |"));
    assert.deepEqual(failed, [], "every case within its tolerance");
    // Each kind of line is covered against a reference of its own.
    for (const group of ["Stripline", "Asymmetric stripline", "Edge-coupled stripline", "Microstrip", "Edge-coupled microstrip",
      "Coplanar (no ground plane)", "Coplanar with ground", "Embedded microstrip", "IPC-2141A", "Loss", "Synthesis", "Solder mask"])
      assert.ok(rows.some((l) => l.startsWith(`| ${group} |`)), `cases of ${group}`);
    // The exact (conformal mapping) cases within 0.5 %.
    for (const l of rows.filter((r) => r.includes("| exact (Cohn) |"))) {
      const dev = Number(/\| ([+-][\d.]+) % \|/.exec(l)?.[1]);
      assert.ok(Math.abs(dev) <= 0.5, `exact case within 0.5 %: ${l}`);
    }
    assert.equal(run.status, 0, "the test program passed");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
