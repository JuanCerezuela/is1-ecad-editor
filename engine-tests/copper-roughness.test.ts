// The copper roughness models of iS1 ECAD Editor's conductor loss (patches/kicad/0018-is1-copper-roughness.patch:
// common/transline_calculations/copper_roughness.{h,cpp}) built natively from the patch and run against the
// published values of copper_roughness_test.cpp (Hammerstad-Jensen, the Isola/Simberian profilometer foils,
// Simonovich's cannonball Huray model and its worked example, Bracken's general Huray form).
//   node --test --import tsx scripts/is1-ecad/engine-tests/copper-roughness.test.ts
// Needs a C++20 compiler (c++, g++ or clang++); skipped without one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { newFileFromPatch } from "./patch-files.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const PATCH = path.join(here, "../patches/kicad/0018-is1-copper-roughness.patch");
const compiler = ["c++", "g++", "clang++"].find((c) => spawnSync(c, ["--version"]).status === 0);

test("the copper roughness models against published values", { skip: compiler ? false : "no C++ compiler", timeout: 120_000 }, () => {
  const patch = readFileSync(PATCH, "utf8");
  const dir = mkdtempSync(path.join(tmpdir(), "is1-roughness-"));
  try {
    mkdirSync(path.join(dir, "transline_calculations"));
    for (const f of ["copper_roughness.h", "copper_roughness.cpp"])
      writeFileSync(path.join(dir, "transline_calculations", f), newFileFromPatch(patch, `common/transline_calculations/${f}`));
    const exe = path.join(dir, "copper-roughness-test");
    execFileSync(compiler!, ["-O2", "-std=c++20", "-Wall", "-Wextra", "-Werror", "-I", dir, "-o", exe,
      path.join(here, "copper_roughness_test.cpp"), path.join(dir, "transline_calculations", "copper_roughness.cpp")], { stdio: "inherit" });
    const run = spawnSync(exe, [], { encoding: "utf8", timeout: 60_000 });
    const out = run.stdout ?? "";
    console.log(out);
    const rows = out.split("\n").filter((l) => /\| (ok|FAIL) \|$/.test(l.trim()));
    assert.ok(rows.length >= 25, `the table has its cases (${rows.length})`);
    assert.deepEqual(rows.filter((l) => l.trim().endsWith("| FAIL |")), [], "every case within its tolerance");
    for (const group of ["Skin depth", "Hammerstad-Jensen", "Huray cannonball", "Presets"])
      assert.ok(rows.some((l) => l.startsWith(`| ${group} |`)), `cases of ${group}`);
    assert.equal(run.status, 0, "the test program passed");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
