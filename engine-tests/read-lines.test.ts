// The block-wise line reader of patches/kicad/0031-is1-files-read-in-blocks.patch, taken out of the patch, built
// natively and compared with KiCad's byte-wise loop: every line, its length and number, the position, the errors.
//   node --test --import tsx scripts/is1-ecad/engine-tests/read-lines.test.ts
// Needs a C++20 compiler (c++, g++ or clang++); skipped without one. READ_LINES_FILES=<file>[:<file>...] compares over
// real files too, READ_LINES_TIME=<file> prints how long both take (natively: it says nothing about the browser).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { patchedLines } from "./patch-files.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const PATCH = path.join(here, "../patches/kicad/0031-is1-files-read-in-blocks.patch");
const compiler = ["c++", "g++", "clang++"].find((c) => spawnSync(c, ["--version"]).status === 0);

/** From the line that starts with `from` up to, without, the next one that starts with `to`. */
function part(lines: string[], from: string, to: string): string {
  const a = lines.findIndex((l) => l.startsWith(from));
  const b = lines.findIndex((l, i) => i > a && l.startsWith(to));
  assert.ok(a >= 0 && b > a, `${from} … ${to} in the patch`);
  return lines.slice(a, b).join("\n") + "\n";
}

test("lines read in blocks are KiCad's lines", { skip: compiler ? false : "no C++ compiler", timeout: 300_000 }, () => {
  const patch = readFileSync(PATCH, "utf8");
  const dir = mkdtempSync(path.join(tmpdir(), "is1-read-lines-"));
  try {
    writeFileSync(path.join(dir, "by_block.inc"),
      "long int FILE_LINE_READER::CurPos()\n{\n" + part(patchedLines(patch, "common/richio.cpp"), "    return ftell( m_fp ) -", "char* FILE_LINE_READER::ReadLine()"));
    writeFileSync(path.join(dir, "members.inc"), part(patchedLines(patch, "include/richio.h"), "private:", "};"));
    const exe = path.join(dir, "read-lines-test");
    execFileSync(compiler!, ["-O2", "-g", "-std=c++20", "-Wall", "-Wextra", "-Werror", "-fsanitize=address,undefined", "-I", dir, "-o", exe,
      path.join(here, "read_lines_test.cpp")], { stdio: "inherit" });
    const run = (exeFile: string, ...args: string[]) => {
      const r = spawnSync(exeFile, args, { encoding: "utf8", timeout: 240_000 });
      if (r.stdout) console.log(r.stdout.trimEnd());
      assert.equal(r.status, 0, `${args[0]}: ${r.stderr}`);
      return r.stdout;
    };
    assert.match(run(exe, "cases"), /^OK \d{3} cases$/m);
    const files = (process.env.READ_LINES_FILES ?? "").split(":").filter(Boolean);
    if (files.length) run(exe, "compare", ...files);
    if (process.env.READ_LINES_TIME) {
      const fast = path.join(dir, "read-lines-time");
      execFileSync(compiler!, ["-O2", "-std=c++20", "-I", dir, "-o", fast, path.join(here, "read_lines_test.cpp")], { stdio: "inherit" });
      run(fast, "time", process.env.READ_LINES_TIME);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
