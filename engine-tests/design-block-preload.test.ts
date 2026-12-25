// The preload of the design block libraries (patches/kicad/0038, B-183), taken out of the patch and built natively: one that is asked for while
// another runs is made, for the project that is open then.
//   node --test --import tsx scripts/is1-ecad/engine-tests/design-block-preload.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { patchedLines } from "./patch-files.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const compiler = ["c++", "g++", "clang++"].find((c) => spawnSync(c, ["--version"]).status === 0);

test("design block libraries asked for during a preload are loaded", { skip: compiler ? false : "no C++ compiler", timeout: 120_000 }, () => {
  const lines = patchedLines(readFileSync(path.join(here, "../patches/kicad/0038-is1-design-blocks-of-the-project.patch"), "utf8"), "common/pgm_base.cpp");
  const a = lines.findIndex((l) => l.startsWith("static std::mutex s_designBlockPreloadMutex")), b = lines.findIndex((l, i) => i > a && l === "}");
  assert.ok(a >= 0 && b > a, "the whole function is in the patch");
  const dir = mkdtempSync(path.join(tmpdir(), "is1-preload-"));
  try {
    writeFileSync(path.join(dir, "preload.inc"), lines.slice(a, b + 1).join("\n") + "\n");
    const exe = path.join(dir, "preload-test");
    execFileSync(compiler!, ["-g", "-std=c++20", "-Wall", "-Wextra", "-Werror", "-I", dir, "-o", exe, path.join(here, "design_block_preload_test.cpp"), "-lpthread"], { stdio: "inherit" });
    const r = spawnSync(exe, [], { encoding: "utf8", timeout: 60_000 });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /^OK$/m);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
