// The comparison of two runs (compare.mts), on made-up runs: node --test --import tsx scripts/is1-ecad/measure-open/compare.test.ts
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { deflateSync } from "node:zlib";
import { compareBoards, comparePictures, compareRuns, drcKey, median, readPng } from "./compare.mts";

/** A PNG of these RGB pixels, each row with another of the format's five filters. */
function png(width: number, height: number, at: (x: number, y: number) => [number, number, number]): Buffer {
  const row = width * 3, data = Buffer.alloc(row * height), raw = Buffer.alloc((row + 1) * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(at(x, y), y * row + x * 3);
  for (let y = 0; y < height; y++) {
    raw[y * (row + 1)] = y % 5;
    for (let x = 0; x < row; x++) {
      const a = x >= 3 ? data[y * row + x - 3]! : 0, b = y ? data[(y - 1) * row + x]! : 0, c = y && x >= 3 ? data[(y - 1) * row + x - 3]! : 0;
      const p = a + b - c, near = [a, b, c].reduce((best, v) => (Math.abs(p - v) < Math.abs(p - best) ? v : best), a);
      raw[y * (row + 1) + 1 + x] = data[y * row + x]! - [0, a, b, (a + b) >> 1, near][y % 5]!;
    }
  }
  const chunk = (name: string, body: Buffer) => { const size = Buffer.alloc(4); size.writeUInt32BE(body.length); return Buffer.concat([size, Buffer.from(name), body, Buffer.alloc(4)]); };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head[8] = 8; head[9] = 2;
  return Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), chunk("IHDR", head), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
const colours = (x: number, y: number): [number, number, number] => [(x * 37) & 255, (y * 91) & 255, (x * y) & 255];

test("a picture is read with every filter, and one changed pixel is found", () => {
  const p = readPng(png(20, 15, colours));
  for (let y = 0; y < 15; y++) for (let x = 0; x < 20; x++) assert.deepEqual([...p.data.subarray((y * 20 + x) * 3, (y * 20 + x) * 3 + 3)], colours(x, y));
  assert.deepEqual(comparePictures(png(20, 15, colours), png(20, 15, colours)), { differ: 0, blank: false });
  assert.equal(comparePictures(png(20, 15, colours), png(20, 15, (x, y) => (x === 3 && y === 9 ? [255, 255, 255] : colours(x, y)))).differ, 1);
  assert.equal(comparePictures(png(20, 15, colours), png(20, 16, colours)).differ, -1);
  assert.equal(comparePictures(png(20, 15, colours), png(20, 15, () => [9, 9, 9])).blank, true);
});

test("a board: the same bytes, the same items in another order, other items", () => {
  const board = (...items: string[]) => Buffer.from(`(kicad_pcb (version 20260206)\n\t${items.join("\n\t")}\n)\n`);
  const a = '(segment (start 1 2) (end 3 4) (net "A (1)") (uuid "1"))', b = '(gr_text "say \\"hi\\"" (at 1 2 90) (uuid "2"))';
  assert.equal(compareBoards(board(a, b), board(a, b)), "same");
  assert.equal(compareBoards(board(a, b), board(b.replace('"2"', '"7"'), a)), "same items");
  assert.match(compareBoards(board(a, b), board(a.replace("3 4", "4 3"), b)), /^2 items differ/);
  assert.match(compareBoards(board(a, a), board(a)), /^1 items differ/);
  assert.throws(() => compareBoards(board(a), Buffer.from("(kicad_pcb (version 1)")), /cut off/);
});

test("a DRC report counts by what it says, not by order and time", () => {
  assert.equal(drcKey({ ms: 5, v: [{ type: "a", at_ms: 1 }, { type: "b" }] }), drcKey({ v: [{ type: "b" }, { type: "a" }], ms: 9 }));
  assert.equal(drcKey({ generator: "is1.41", project: "1-a", preview: "a b", counts: 2 }), drcKey({ generator: "is1.42", project: "1-b", preview: "b a", counts: 2 }));
  assert.notEqual(drcKey({ generator: "is1.41", counts: 2 }), drcKey({ generator: "is1.42", counts: 3 }));
  assert.notEqual(drcKey({ v: [{ type: "a" }] }), drcKey({ v: [{ type: "a" }, { type: "a" }] }));
});

test("two runs: what differs, what is missing", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "is1-compare-"));
  try {
    const run = (name: string, board: string, saved: string) => {
      const d = path.join(dir, name, "boards", board);
      mkdirSync(d, { recursive: true });
      writeFileSync(path.join(d, "saved.kicad_pcb"), saved);
      writeFileSync(path.join(d, "drc.json"), '{"counts":{"error":1}}');
      for (const f of ["fit.png", "near.png"]) writeFileSync(path.join(d, f), png(4, 4, colours));
    };
    run("a", "one", '(kicad_pcb (net 1 "A"))'); run("b", "one", '(kicad_pcb (net 1 "A"))');
    assert.deepEqual(compareRuns(path.join(dir, "a"), path.join(dir, "b")), { boards: 1, differences: [] });
    run("b", "one", '(kicad_pcb (net 1 "B"))'); run("a", "two", "(kicad_pcb)");
    const { boards, differences } = compareRuns(path.join(dir, "a"), path.join(dir, "b"));
    assert.equal(boards, 2);
    assert.deepEqual(differences.map((d) => `${d.board} ${d.what}`), ["one saved.kicad_pcb", "two saved.kicad_pcb", "two drc.json", "two fit.png", "two near.png"]);
    assert.deepEqual(compareRuns(path.join(dir, "none"), path.join(dir, "none")).boards, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the median", () => {
  assert.equal(median([5, 1, 9]), 5);
  assert.equal(median([4, 1, 9, 2]), 3);
});
