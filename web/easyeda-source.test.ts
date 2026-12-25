// Unit test of easyeda-source.ts (the module has no imports).
//   node --test --import tsx scripts/is1-ecad/web/easyeda-source.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { crc32, deflateRawSync } from "node:zlib";
import { holdsSchematic, NOT_READ, reportOf, zipEntries } from "./easyeda-source.ts";

const utf8 = (s: string) => new TextEncoder().encode(s);
/** A .zip as the tools write it. */
function zip(files: Record<string, Uint8Array | string>, o: { stored?: boolean; flags?: number; comment?: string } = {}): Uint8Array {
  const parts: Buffer[] = [], list: Buffer[] = [];
  let at = 0;
  for (const [name, content] of Object.entries(files)) {
    const raw = Buffer.from(typeof content === "string" ? utf8(content) : content), data = o.stored ? raw : deflateRawSync(raw), n = Buffer.from(name);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(o.flags ?? 0, 6); h.writeUInt16LE(o.stored ? 0 : 8, 8);
    h.writeUInt32LE(crc32(raw), 14); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); h.copy(c, 6, 4, 30); c.writeUInt32LE(at, 42);
    parts.push(h, n, data); list.push(c, n); at += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(list), e = Buffer.alloc(22), comment = Buffer.from(o.comment ?? "");
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(Object.keys(files).length, 8); e.writeUInt16LE(Object.keys(files).length, 10);
  e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(at, 16); e.writeUInt16LE(comment.length, 20);
  return new Uint8Array(Buffer.concat([...parts, cd, e, comment]));
}
const BOARD = JSON.stringify({ head: { docType: "3", c_para: [] }, shape: [] });
const SCHEMATIC = JSON.stringify({ docType: 5, title: "x", schematics: [{ docType: 1, title: "Sheet_1", dataStr: {} }] });

test("an EasyEDA backup: a .zip in a .zip with the board first, as EasyEDA writes it", async () => {
  const project = (files: Record<string, string>) => zip({ "x_0e83.zip": zip(files) }, { comment: "a backup" });
  assert.equal(await holdsSchematic("Backup.zip", project({ "1-PCB_x.json": BOARD, "1-Schematic_x.json": SCHEMATIC, "README.txt": "x" })), true);
  assert.equal(await holdsSchematic("Backup.zip", project({ "1-PCB_x.json": BOARD, "README.txt": "docType 5 schematics" })), false, "the board alone");
  assert.deepEqual(zipEntries(zip({ "a.json": "1", "b.txt": "22" }, { stored: true }))!.map((e) => [e.name, e.size]), [["a.json", 1], ["b.txt", 2]]);
});

test("a single .json: a sheet, a schematic with sheets, one that is cut off; a board, a symbol and a schematic without a sheet are none", async () => {
  const is = (s: string, name = "x.json") => holdsSchematic(name, utf8(s));
  assert.deepEqual(await Promise.all([SCHEMATIC, JSON.stringify({ head: { docType: "1" } }), SCHEMATIC.slice(0, -10)].map((s) => is(s))), [true, true, true]);
  assert.deepEqual(await Promise.all([BOARD, JSON.stringify({ head: { docType: "2" } }), JSON.stringify({ docType: 5, schematics: [] }), "null", ""].map((s) => is(s))), [false, false, false, false, false]);
});

test("EasyEDA Pro's sheets count; what can't be looked into is no schematic, and never an error", async () => {
  assert.equal(await holdsSchematic("p.zip", zip({ "SHEET/7c/1.esch": "x", "PCB/a.epcb": "x" })), true);
  assert.equal(await holdsSchematic("p.zip", zip({ "PCB/a.epcb": "x" })), false);
  assert.equal(await holdsSchematic("p.zip", utf8("no zip at all")), false);
  assert.equal(await holdsSchematic("p.zip", zip({ "s.json": SCHEMATIC }, { flags: 1 })), false, "encrypted");
  const broken = zip({ "s.json": SCHEMATIC });
  broken.fill(0xff, 36, 60);
  assert.equal(await holdsSchematic("p.zip", broken), false);
});

test("the report says what is true, in the place where the engine said there is none; every other report stays", () => {
  const report = "Schematic\n---------\n  No schematic in the project.\n\nBoard\n-----\n  Footprints: 3\n";
  assert.equal(reportOf(report), `Schematic\n---------\n  ${NOT_READ}\n\nBoard\n-----\n  Footprints: 3\n`);
  assert.equal(reportOf("  Sheets: 1"), "  Sheets: 1");
});
