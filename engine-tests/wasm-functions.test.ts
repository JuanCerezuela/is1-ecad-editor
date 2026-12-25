// wasm-functions.py: finds a function over the limit in a small program made here.
//   node --test --import tsx scripts/is1-ecad/engine-tests/wasm-functions.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const leb = (n: number): number[] => (n < 128 ? [n] : [(n & 127) | 128, ...leb(n >>> 7)]);
const section = (id: number, body: number[]) => [id, ...leb(body.length), ...body];
const vec = (all: number[][]) => [...leb(all.length), ...all.flat()];
/** Functions of so many bytes, one import before them; the last uses the text at 1024. */
function program(sizes: number[]): Uint8Array {
  const name = (s: string) => [s.length, ...Buffer.from(s)];
  const body = (n: number, last: boolean) => {
    const say = last ? [0x41, ...leb(1024), 0x1a] : [];
    const code = [0, ...say, ...Array(n - 2 - say.length).fill(1), 0x0b];
    return [...leb(code.length), ...code];
  };
  return new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0,
    ...section(1, vec([[0x60, 0, 0]])), ...section(2, vec([[...name("e"), ...name("f"), 0, 0]])), ...section(3, vec(sizes.map(() => [0]))), ...section(5, [1, 0, 1]),
    ...section(10, vec(sizes.map((n, i) => body(n, i === sizes.length - 1)))), ...section(11, vec([[0, 0x41, ...leb(1024), 0x0b, ...name("Capacitance model\0")]]))]);
}
test("the largest first, each with a text it uses; one over the limit fails", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "wasm-functions-")), file = path.join(dir, "a.wasm");
  try {
    const wasm = program([20, 300, 5000]);
    assert.ok(WebAssembly.validate(wasm), "the test's own program");
    writeFileSync(file, wasm);
    const run = (limit: number) => spawnSync("python3", ["-I", path.join(import.meta.dirname, "../wasm-functions.py"), file, "--limit", String(limit)], { encoding: "utf8" });
    const good = run(5000), bad = run(4999);
    assert.equal(good.status, 0, good.stderr);
    assert.match(good.stdout, /5,000 +no\. 3 +Capacitance model\n +300 +no\. 2/);
    assert.equal(bad.status, 1);
    assert.match(bad.stdout, /no\. 3 +TOO LARGE/);
    assert.match(bad.stderr, /too large/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
